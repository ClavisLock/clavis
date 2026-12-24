import { zstdDecompressSync } from 'node:zlib'
import { fromBase64, hashCode, parseLoaderAccount, PROGRAM_DATA_HEADER, UPGRADEABLE_LOADER } from '@clavis/core'
import { loaderActions, type NodeTransaction } from './chain/loader-tx.ts'
import { programOf } from './chain/lists.ts'
import type { SolanaNode } from './chain/node.ts'
import { type Db, now } from './db.ts'
import { findHolder, hasPrivateKey } from './holders.ts'
import type { Jobs } from './jobs.ts'
import { buildEvidence, type Explanation, explainByRules } from './explain/evidence.ts'
import { type Level, levelOf } from './explain/levels.ts'
import { log } from './log.ts'
import { findName, nameMap, saveName } from './names.ts'
import type { Comparison } from './program/compare.ts'
import type { Findings, IdlSummary } from './program/findings.ts'
import type { Lab } from './program/lab.ts'
import type { ReplayResult } from './program/replay.ts'
import { readInterface, readVerification, savedInterface } from './sources.ts'
import type { CodeStore } from './store.ts'
import { Trials } from './trials.ts'
import { samplesOf } from './usage.ts'
import type { EventRow } from './watch.ts'

interface Signature {
  signature: string
  slot: number
  err: unknown
  blockTime: number | null
}
type RawAccount = { data: [string, string]; owner: string; executable: boolean; lamports: number; space?: number } | null

const HISTORY_DEPTH = 12
/** Uploads with more pieces than this are only rebuilt for apps people use a lot. */
const LONG_UPLOAD = 2600
const MATCH_AT = 0.5
const REPLAYS = 10

export interface PipelineHooks {
  onReady?: (event: EventRow) => void
  onUpload?: (event: EventRow) => void
  /** An upload was read twice and is whole. `program` is the app it was matched with. */
  onCode?: (address: string, program: string | null) => void
  /** The deploy transaction of a new app, or the one that moved a key, was found. */
  onDetails?: (event: EventRow) => void
}

/** Early warnings one app can have in a day. */
export const UPLOADS_A_DAY = 3

/** Everything that happens after the watcher noticed something: saving, naming, comparing, testing. */
export class Pipeline {
  constructor(
    private readonly db: Db,
    private readonly node: SolanaNode,
    private readonly store: CodeStore,
    private readonly jobs: Jobs,
    private readonly lab: Lab,
    private readonly hooks: PipelineHooks = {},
    private readonly explain: (event: EventRow, final: boolean) => Promise<void> = async () => {},
  ) {
    this.trials = new Trials(db, node, store, lab, this)
  }
  readonly trials: Trials
  /** Apps that holders voted to the top. They are read before everything else. */
  first = new Set<string>()

  start() {
    void this.jobs.work('save', async p => void (await this.save(p)), { pauseMs: 150 })
    void this.jobs.work('event', id => this.eventDetails(Number(id)))
    void this.jobs.work('history', p => this.history(p))
    void this.jobs.work('rebuild', k => this.rebuild(k), { tries: 3 })
    void this.jobs.work('compare', id => this.compare(Number(id)))
    void this.jobs.work('replay', id => this.replay(Number(id)), { tries: 2 })
    void this.jobs.work('holder', a => this.holder(a))
    void this.jobs.work('sources', p => this.sources(p), { pauseMs: 1200 })
    void this.jobs.work('upload', a => this.upload(a))
    void this.jobs.work('keymove', id => this.keyMove(Number(id)), { tries: 2 })
    void this.jobs.work('explain', id => this.runExplain(Number(id)), { tries: 3 })
  }

  event(id: number): EventRow | undefined {
    return this.db.prepare('select * from events where id = ?').get(id) as EventRow | undefined
  }

  private app(program: string) {
    return this.db.prepare('select * from programs where program = ?').get(program) as
      | { program: string; pda: string; slot: number; authority: string | null; closed: number; used: number; asked_at: number | null; history_at: number | null; deployed_slot: number | null; name: string | null }
      | undefined
  }

  async readAccount(address: string, priority: number): Promise<{ owner: string; data: Uint8Array } | null> {
    const r = await this.node.call<{ value: RawAccount }>('getAccountInfo', [address, { encoding: 'base64+zstd', commitment: 'confirmed' }], priority)
    if (!r.value) return null
    const packed = fromBase64(r.value.data[0])
    return { owner: r.value.owner, data: new Uint8Array(zstdDecompressSync(packed, { maxOutputLength: 12 * 1024 * 1024 })) }
  }

  /** Saves the code that is live now. */
  async save(program: string, priority = 2): Promise<string | null> {
    const app = this.app(program)
    if (!app || app.closed || (this.store.tight && !app.used && !app.asked_at)) return null
    const have = this.db.prepare('select hash from versions where program = ? and slot = ?').get(program, app.slot) as { hash: string } | undefined
    if (have && this.store.has(have.hash)) {
      await this.read(have.hash)
      this.afterSave(program, app.slot)
      return have.hash
    }
    const a = await this.readAccount(app.pda, priority)
    const head = a && a.owner === UPGRADEABLE_LOADER ? parseLoaderAccount(a.data.subarray(0, PROGRAM_DATA_HEADER)) : null
    if (head?.kind !== 'programData') return null
    const hash = this.store.addVersion(program, head.slot, a!.data.subarray(PROGRAM_DATA_HEADER), 'chain')
    await this.read(hash)
    const f = this.findings(hash)
    const idl = await readInterface(this.db, this.node, program, head.slot, priority).catch(() => null)
    const name = findName(program, f?.security ?? null, idl?.name)
    if (name) saveName(this.db, program, name)
    for (const m of f?.mentions ?? []) if (m !== program) this.db.prepare('insert into relies (parent, child, written) values (?, ?, 1) on conflict (parent, child) do update set written = 1').run(program, m)
    this.afterSave(program, head.slot)
    return hash
  }

  private afterSave(program: string, slot: number) {
    const e = this.db.prepare("select id, from_slot from events where program = ? and slot = ? and kind = 'change'").get(program, slot) as { id: number; from_slot: number | null } | undefined
    if (!e) return
    const app = this.app(program)!
    if (e.from_slot && !this.db.prepare('select 1 from versions where program = ? and slot = ?').get(program, e.from_slot)) {
      if (app.used > 0 || app.asked_at) this.jobs.add('history', program, 3)
    } else if (e.from_slot) this.jobs.add('compare', String(e.id), 1)
  }

  /** Reads a saved file once and keeps what was found. */
  private async read(hash: string) {
    const row = this.db.prepare('select findings, failed from codes where hash = ?').get(hash) as { findings: string | null; failed: string | null } | undefined
    if (row?.findings || row?.failed) return
    try {
      this.db.prepare('update codes set findings = ? where hash = ?').run(JSON.stringify(await this.lab.analyse(this.store.path(hash))), hash)
    } catch (e) {
      this.db.prepare('update codes set failed = ? where hash = ?').run((e as Error).message, hash)
    }
  }

  findings(hash: string): Findings | null {
    const r = this.db.prepare('select findings from codes where hash = ?').get(hash) as { findings: string | null } | undefined
    return r?.findings ? (JSON.parse(r.findings) as Findings) : null
  }

  tx(signature: string, priority = 2) {
    return this.node.call<NodeTransaction | null>('getTransaction', [signature, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }], priority)
  }
  signatures(address: string, options: { limit?: number; before?: string; until?: string } = {}, priority = 2) {
    return this.node.call<Signature[]>('getSignaturesForAddress', [address, { limit: 1000, commitment: 'confirmed', ...options }], priority)
  }

  /** Finds the deploy transaction of a live event, and when its code was first uploaded. */
  async eventDetails(id: number) {
    const e = this.event(id)
    if (!e || e.signature) return
    const app = this.app(e.program)
    if (!app) return
    const list = await this.signatures(app.pda, { limit: 25 }, 1)
    const hit = list.filter(s => !s.err && s.slot === e.slot)
    for (const s of hit) {
      const tx = await this.tx(s.signature, 1)
      if (!tx) continue
      if (this.applyDeploy(id, app.pda, s.signature, tx)) {
        await this.uploadTimes(id)
        this.hooks.onDetails?.(this.event(id)!)
        if (e.to_key && !this.db.prepare('select 1 from holders where authority = ?').get(e.to_key)) await findHolder(this.db, this.node, e.to_key, tx).catch(() => {})
        return
      }
    }
    if (hit.length === 0 && now() - e.seen < 600) throw new Error('deploy transaction not listed yet')
  }

  private applyDeploy(id: number, pda: string, signature: string, tx: NodeTransaction): boolean {
    for (const a of loaderActions(tx)) {
      if ((a.kind === 'upgrade' || a.kind === 'deploy') && a.pda === pda) {
        this.db.prepare('update events set signature = ?, upload = ?, time = coalesce(?, time), time_exact = ?, proven = (to_key = ?) where id = ?').run(signature, a.upload, tx.blockTime, tx.blockTime ? 1 : 0, a.authority, id)
        return true
      }
      if (a.kind === 'extend' && a.pda === pda) {
        this.db.prepare('update events set signature = ?, time = coalesce(?, time), time_exact = ? where id = ?').run(signature, tx.blockTime, tx.blockTime ? 1 : 0, id)
        return true
      }
    }
    return false
  }

  /** Finds the transaction that moved a key, and whether the new key signed for it. Anybody can hand an app to a key they do not hold. */
  async keyMove(id: number) {
    const e = this.event(id)
    const app = e && this.app(e.program)
    if (!e || !app || e.proven !== null || (e.kind !== 'key' && e.kind !== 'new')) return
    if (e.kind === 'new') {
      if (!e.signature) return this.eventDetails(id)
      const tx = await this.tx(e.signature)
      if (tx && this.applyDeploy(id, app.pda, e.signature, tx)) this.hooks.onDetails?.(this.event(id)!)
      return
    }
    // an event from before this was asked has its transaction already
    const list = e.signature ? [{ signature: e.signature, blockTime: e.time || null }] : (await this.signatures(app.pda, { limit: 10 })).filter(x => !x.err)
    for (const s of list) {
      const tx = await this.tx(s.signature)
      const move = tx && loaderActions(tx).find(a => a.kind === 'authority' && a.account === app.pda && a.to === e.to_key)
      if (move?.kind !== 'authority') continue
      this.db.prepare('update events set signature = ?, proven = ?, time = coalesce(?, time), time_exact = ? where id = ?').run(s.signature, move.agreed ? 1 : 0, s.blockTime, s.blockTime ? 1 : 0, id)
      this.hooks.onDetails?.(this.event(id)!)
      return
    }
  }

  /** When the new code first showed up on chain, and when it was handed to the app's key. */
  private async uploadTimes(id: number) {
    const e = this.event(id)
    if (!e?.upload) return
    const all = (await this.allSignatures(e.upload, 4)).filter(s => !s.err && s.slot <= e.slot)
    const first = all.at(-1)
    if (!first?.blockTime) return
    let handed: number | null = null
    if (e.to_key) {
      const seen = this.db.prepare('select handed_at from uploads where address = ?').get(e.upload) as { handed_at: number | null } | undefined
      handed = seen?.handed_at ?? null
      if (!handed)
        for (const s of all.filter(x => x.signature !== e.signature).slice(0, 2)) {
          const t = await this.tx(s.signature)
          if (t && loaderActions(t).some(a => a.kind === 'authority' && a.account === e.upload && a.to === (e.from_key ?? e.to_key))) {
            handed = s.blockTime
            break
          }
        }
    }
    this.db.prepare('update events set upload_from = ?, handed_at = ? where id = ?').run(first.blockTime, handed, id)
    this.db.prepare('update uploads set used_by = ? where address = ?').run(id, e.upload)
  }

  private async allSignatures(address: string, pages: number): Promise<Signature[]> {
    const out: Signature[] = []
    let before: string | undefined
    for (let i = 0; i < pages; i++) {
      const page = await this.signatures(address, before ? { before } : {})
      out.push(...page)
      if (page.length < 1000) break
      before = page.at(-1)!.signature
    }
    return out
  }

  /** Reads the past deploys and key moves of an app from its public transactions. */
  async history(program: string) {
    const app = this.app(program)
    if (!app) return
    const list = (await this.signatures(app.pda, { limit: 200 })).filter(s => !s.err)
    const found: { action: 'deploy' | 'upgrade' | 'extend'; slot: number; time: number | null; signature: string; upload: string | null; authority: string }[] = []
    const moves: { slot: number; time: number | null; signature: string; from: string; to: string | null; agreed: boolean }[] = []
    let read = 0
    for (const s of list) {
      if (read >= HISTORY_DEPTH) break
      const known = this.db.prepare("select id from events where program = ? and signature = ? limit 1").get(program, s.signature)
      const tx = await this.tx(s.signature)
      read++
      if (!tx || (known && !loaderActions(tx).length)) continue
      for (const a of loaderActions(tx)) {
        if ((a.kind === 'upgrade' || a.kind === 'deploy') && a.pda === app.pda) found.push({ action: a.kind, slot: s.slot, time: s.blockTime, signature: s.signature, upload: a.upload, authority: a.authority })
        if (a.kind === 'extend' && a.pda === app.pda) found.push({ action: 'extend', slot: s.slot, time: s.blockTime, signature: s.signature, upload: null, authority: '' })
        if (a.kind === 'authority' && a.account === app.pda) moves.push({ slot: s.slot, time: s.blockTime, signature: s.signature, from: a.from, to: a.to, agreed: a.agreed })
      }
    }
    const put = this.db.prepare(
      `insert into events (kind, program, slot, time, time_exact, seen, live, from_slot, from_key, to_key, signature, upload, proven) values (@kind, @program, @slot, @time, 1, @seen, 0, @from_slot, @from_key, @to_key, @signature, @upload, @proven)
       on conflict (kind, program, slot) do update set signature = coalesce(signature, excluded.signature), upload = coalesce(upload, excluded.upload), from_slot = coalesce(from_slot, excluded.from_slot), time = excluded.time, time_exact = 1, proven = coalesce(proven, excluded.proven)`,
    )
    this.db.transaction(() => {
      found.forEach((f, i) => {
        const older = found[i + 1]
        if (f.action !== 'deploy' && !older && list.length > read) return // the version before lies outside what was read
        put.run({
          kind: f.action === 'deploy' ? 'new' : 'change', program, slot: f.slot, time: f.time ?? 0, seen: now(), from_slot: f.action === 'deploy' ? null : (older?.slot ?? null),
          from_key: f.authority || null, to_key: f.authority || null, signature: f.signature, upload: f.upload, proven: 1,
        })
      })
      for (const m of moves) put.run({ kind: m.to === null ? 'frozen' : 'key', program, slot: m.slot, time: m.time ?? 0, seen: now(), from_slot: null, from_key: m.from, to_key: m.to, signature: m.signature, upload: null, proven: m.agreed ? 1 : 0 })
      this.db.prepare('update programs set history_at = ? where program = ?').run(now(), program)
    })()
    if (app.deployed_slot !== app.slot) await this.deployTime(program, app.slot)
    const last = this.db.prepare("select id, slot, from_slot, upload from events where program = ? and kind = 'change' order by slot desc limit 1").get(program) as { id: number; slot: number; from_slot: number | null; upload: string | null } | undefined
    if (last) {
      await this.uploadTimes(last.id)
      if (last.from_slot) {
        if (!this.db.prepare('select 1 from versions where program = ? and slot = ?').get(program, last.from_slot)) this.jobs.add('rebuild', `${program}:${last.from_slot}`, app.used > 200 ? 2 : 5)
        else this.jobs.add('compare', String(last.id), 3)
      }
    }
  }

  /** Puts an old version together again from its public upload transactions. */
  async rebuild(key: string) {
    const [program, slotText] = key.split(':') as [string, string]
    const slot = Number(slotText)
    if (this.db.prepare('select 1 from versions where program = ? and slot = ?').get(program, slot)) return this.compareWaiting(program, slot)
    const e = this.db.prepare("select * from events where program = ? and slot = ? and kind in ('change', 'new')").get(program, slot) as EventRow | undefined
    const app = this.app(program)
    if (!e || !app) return
    if (!e.upload) {
      // Only room was added at that slot, so the code is the one of the version before.
      if (!e.from_slot) return
      await this.rebuild(`${program}:${e.from_slot}`)
      const same = this.db.prepare('select hash, size from versions where program = ? and slot = ?').get(program, e.from_slot) as { hash: string; size: number } | undefined
      if (!same) return
      this.db.prepare("insert or ignore into versions (program, slot, hash, size, source, saved_at) values (?, ?, ?, ?, 'rebuilt', ?)").run(program, slot, same.hash, same.size, now())
      return this.compareWaiting(program, slot)
    }
    const all = (await this.allSignatures(e.upload, 12)).filter(s => !s.err && s.slot <= slot)
    if (all.length > LONG_UPLOAD && app.used < 200 && !app.asked_at) {
      log('info', 'rebuild skipped, very long upload', { program, pieces: all.length })
      return
    }
    const pieces: { offset: number; bytes: Uint8Array }[] = []
    const parts = this.db.prepare('select v from meta where k = ?').get(`rebuild:${key}`) as { v: string } | undefined
    const done = new Map<string, [number, string][]>(parts ? JSON.parse(parts.v) : [])
    const keep = () => this.db.prepare('insert or replace into meta (k, v) values (?, ?)').run(`rebuild:${key}`, JSON.stringify([...done]))
    let n = 0
    // newest first, until the transaction that opened this upload
    for (const s of all) {
      let mine = done.get(s.signature)
      if (!mine) {
        const tx = await this.tx(s.signature)
        if (!tx) throw new Error('an upload transaction is missing')
        const acts = loaderActions(tx)
        mine = acts.flatMap(a => (a.kind === 'write' && a.upload === e.upload ? [[a.offset, Buffer.from(a.bytes).toString('base64')] as [number, string]] : []))
        if (acts.some(a => a.kind === 'start' && a.upload === e.upload)) mine.push([-1, ''])
        done.set(s.signature, mine)
        if (++n % 100 === 0) keep()
      }
      pieces.unshift(...mine.filter(([o]) => o >= 0).map(([offset, b]) => ({ offset, bytes: new Uint8Array(Buffer.from(b, 'base64')) })))
      if (mine.some(([o]) => o === -1)) break
    }
    this.db.prepare('delete from meta where k = ?').run(`rebuild:${key}`)
    const code = joinPieces(pieces)
    if (!code) {
      log('info', 'rebuild not complete', { program, slot })
      return
    }
    const hash = this.store.addVersion(program, slot, code, 'rebuilt')
    await this.read(hash)
    await this.compareWaiting(program, slot)
  }

  private async compareWaiting(program: string, slot: number) {
    for (const r of this.db.prepare("select id from events where program = ? and from_slot = ? and kind = 'change'").all(program, slot) as { id: number }[]) this.jobs.add('compare', String(r.id), 1)
  }

  /** Slot of the version whose code was live at a slot. Adding room makes a new slot but no new code. */
  hashAt(program: string, slot: number): string | null {
    return (this.db.prepare('select hash from versions where program = ? and slot = ?').get(program, slot) as { hash: string } | undefined)?.hash ?? null
  }

  async compare(id: number) {
    const e = this.event(id)
    if (!e || e.kind !== 'change' || !e.from_slot) return
    const from = this.hashAt(e.program, e.from_slot)
    let to = this.hashAt(e.program, e.slot)
    if (!to) {
      const app = this.app(e.program)
      if (app?.slot === e.slot) to = await this.save(e.program)
    }
    if (!from || !to || !this.store.has(from) || !this.store.has(to)) return
    const idls = this.interfaces(e.program, e.from_slot, e.slot)
    const c = await this.lab.compare({ from: this.store.path(from), to: this.store.path(to), sameCode: from === to, ...idls })
    this.db.prepare('insert or replace into comparisons (event, from_hash, to_hash, body, made_at) values (?, ?, ?, ?, ?)').run(id, from, to, JSON.stringify(c), now())
    this.setLevel(id)
    // Readable at once. Tested with real transactions next, and then explained for good.
    await this.explain(this.event(id)!, from === to)
    if (from !== to) this.jobs.add('replay', String(id), 2)
    this.hooks.onReady?.(this.event(id)!)
  }

  private interfaces(program: string, from: number, to: number): { idlFrom: IdlSummary | null; idlTo: IdlSummary | null } {
    return { idlFrom: savedInterface(this.db, program, from), idlTo: savedInterface(this.db, program, to) }
  }

  /** Compares any two versions of an app, for somebody who approved an older one. `working` when one of them still has to be read. */
  async between(program: string, fromSlot: number, toSlot: number): Promise<{ level: Level; comparison: Comparison; explanation: Explanation; from: string; to: string } | 'working' | 'none'> {
    const app = this.app(program)
    if (!app) return 'none'
    let to = this.hashAt(program, toSlot)
    if (!to && app.slot === toSlot) to = await this.save(program, 0)
    const from = this.hashAt(program, fromSlot)
    if (!from) {
      if (this.db.prepare("select 1 from events where program = ? and slot = ? and kind in ('change', 'new') and upload is not null").get(program, fromSlot)) {
        this.jobs.add('rebuild', `${program}:${fromSlot}`, 1)
        return 'working'
      }
      if (!app.history_at) {
        this.jobs.add('history', program, 1)
        return 'working'
      }
      return 'none'
    }
    if (!to) return 'none'
    const e = this.db.prepare("select * from events where program = ? and slot = ? and from_slot = ? and kind = 'change'").get(program, toSlot, fromSlot) as EventRow | undefined
    const done = e && this.comparison(e.id)
    if (e && done) {
      const x = this.db.prepare('select body from explanations where event = ?').get(e.id) as { body: string } | undefined
      if (x) return { level: (e.level ?? 'unknown') as Level, comparison: done, explanation: JSON.parse(x.body) as Explanation, from, to }
    }
    const kept = this.db.prepare('select body from pairs where program = ? and from_hash = ? and to_hash = ?').get(program, from, to) as { body: string } | undefined
    const c = kept ? (JSON.parse(kept.body) as Comparison) : await this.lab.compare({ from: this.store.path(from), to: this.store.path(to), sameCode: from === to, ...this.interfaces(program, fromSlot, toSlot) })
    if (!kept) this.db.prepare('insert or replace into pairs (program, from_hash, to_hash, body, made_at) values (?, ?, ?, ?, ?)').run(program, from, to, JSON.stringify(c), now())
    const plain = { kind: 'change' as const, from_key: null, to_key: null }
    return { level: levelOf(plain, c, []).level, comparison: c, explanation: explainByRules(buildEvidence(plain, c, [], { names: nameMap(this.db, [...c.mentions.added, ...c.mentions.removed]) })), from, to }
  }

  private setLevel(id: number) {
    const e = this.event(id)!
    const c = this.comparison(id)
    const l = levelOf(e, c, this.replays(id))
    this.db.prepare('update events set level = ?, facts = ? where id = ?').run(l.level, JSON.stringify(l.facts), id)
  }

  comparison(id: number): Comparison | null {
    const r = this.db.prepare('select body from comparisons where event = ?').get(id) as { body: string } | undefined
    return r ? (JSON.parse(r.body) as Comparison) : null
  }
  replays(id: number): ReplayResult[] {
    const r = this.db.prepare('select body from replays where event = ?').get(id) as { body: string } | undefined
    return r ? (JSON.parse(r.body) as ReplayResult[]) : []
  }

  /** Runs real transactions of the app on the code before and after the change. */
  async replay(id: number) {
    const e = this.event(id)
    if (!e?.from_slot) return
    const from = this.hashAt(e.program, e.from_slot)
    const to = this.hashAt(e.program, e.slot)
    if (!from || !to) return
    let list = samplesOf(this.db, e.program, 16)
    // transactions that were tried before this code went live are already done
    const tried = this.db.prepare('select signature from runs where program = ? and from_hash = ? and to_hash = ?').all(e.program, from, to) as { signature: string }[]
    if (tried.length) {
      const done = new Set(tried.map(t => t.signature))
      list.sort((a, b) => Number(done.has(b.transaction.signatures[0]!)) - Number(done.has(a.transaction.signatures[0]!)))
    }
    if (list.length < 4) {
      const sigs = (await this.signatures(e.program, { limit: 30 })).filter(s => !s.err)
      for (const s of sigs.slice(0, 12)) {
        const t = await this.tx(s.signature)
        if (t) list.push(t)
      }
    }
    const seen = new Set<string>()
    list = list.filter(t => !seen.has(t.transaction.signatures[0]!) && seen.add(t.transaction.signatures[0]!))
    const out: ReplayResult[] = []
    for (const tx of list) {
      if (out.filter(r => r.before.ok).length >= REPLAYS) break
      const r = await this.trials.one(e.program, from, to, tx).catch(() => null)
      if (r?.result) out.push(r.result)
    }
    this.db.prepare('insert or replace into replays (event, body, made_at) values (?, ?, ?)').run(id, JSON.stringify(out), now())
    this.setLevel(id)
    this.jobs.add('explain', String(id), 2)
  }

  async holder(authority: string) {
    await findHolder(this.db, this.node, authority)
  }

  async sources(program: string) {
    await readVerification(this.db, program)
  }

  private async runExplain(id: number) {
    const e = this.event(id)
    if (e) await this.explain(e, true)
  }

  /** Looks at an open upload whose key holds apps: reads the code and finds out which app it is for. */
  async upload(address: string) {
    const u = this.db.prepare('select * from uploads where address = ?').get(address) as { address: string; authority: string | null; gone: number; hash: string | null; matched_at: number | null; first_seen: number; handed_at: number | null } | undefined
    if (!u?.authority || u.gone || this.store.tight) return
    const apps = (this.db.prepare('select program from programs where authority = ? and closed = 0 order by used desc, slot desc limit 40').all(u.authority) as { program: string }[]).map(r => r.program)
    if (!apps.length) return
    if (!hasPrivateKey(u.authority)) this.jobs.add('holder', u.authority, 4)
    if (!u.first_seen) {
      const first = (await this.allSignatures(address, 3)).at(-1)
      u.first_seen = first?.blockTime ?? 0
      this.db.prepare('update uploads set first_seen = ? where address = ?').run(u.first_seen, address)
    }
    const a = await this.readAccount(address, 1)
    if (!a) return
    const head = parseLoaderAccount(a.data)
    if (head?.kind !== 'buffer') return
    const code = a.data.subarray(37)
    const hash = hashCode(code)
    const settled = u.hash === hash
    if (u.hash && !settled) this.store.drop(u.hash, { upload: address })
    this.db.prepare('update uploads set hash = ? where address = ?').run(hash, address)
    // Anyone can hand an upload to a key they do not hold, also an empty one or somebody else's code. So the key alone never
    // names an app: the upload has to be a whole program that looks like the app.
    let match: { program: string; likeness: number } | null = null
    let best: number | null = null
    if (code[0] === 0x7f) {
      const put = this.store.put(code)
      const candidates: { program: string; path: string }[] = []
      for (const p of apps.slice(0, 12)) {
        const h = await this.save(p).catch(() => null)
        if (h) candidates.push({ program: p, path: this.store.path(h) })
      }
      const scores = (await this.lab.match(this.store.path(put.hash), candidates).catch(() => [])).sort((x, y) => y.likeness - x.likeness)
      best = scores[0]?.likeness ?? null
      // the best one has to be good, and clearly better than the next
      if (scores[0] && scores[0].likeness >= MATCH_AT && scores[0].likeness - (scores[1]?.likeness ?? 0) > 0.1) match = scores[0]
    }
    this.db.prepare('update uploads set match = ?, likeness = ?, matched_at = ? where address = ?').run(match?.program ?? null, match?.likeness ?? best, now(), address)
    if (settled || now() - (u.first_seen || now()) > 1800) this.hooks.onCode?.(address, match?.program ?? null)
    // an upload arrives in pieces, so look again until two reads agree
    if (!settled && now() - (u.first_seen || now()) < 6 * 3600) this.jobs.add('upload', address, 3, 60)
    // a pile of uploads for one app is one piece of news, not a hundred. All of them stay on the page of open uploads.
    const told = match ? (this.db.prepare("select count(*) n from events where kind = 'upload' and program = ? and seen > ?").get(match.program, now() - 86_400) as { n: number }).n : 0
    if (match && u.first_seen && told < UPLOADS_A_DAY) {
      const e = this.db.prepare("insert or ignore into events (kind, program, slot, time, time_exact, seen, live, to_key, upload, handed_at) select 'upload', ?, ?, ?, 1, ?, 1, ?, ?, ? where not exists (select 1 from events where kind = 'upload' and upload = ?)")
      const slot = await this.node.call<number>('getSlot', [{ commitment: 'confirmed' }], 1)
      const r = e.run(match.program, slot, u.first_seen, now(), u.authority, address, u.handed_at, address)
      if (r.changes) this.hooks.onUpload?.(this.event(Number(r.lastInsertRowid))!)
    }
  }

  /** Moves everything that waits for one app up in the line. */
  raise(program: string, priority: number) {
    this.db
      .prepare("update jobs set priority = @n where priority > @n and ((kind in ('save', 'history', 'sources') and key = @p) or (kind = 'rebuild' and key like @p || ':%') or (kind in ('event', 'compare', 'replay', 'explain') and key in (select cast(id as text) from events where program = @p)))")
      .run({ n: priority, p: program })
  }

  /** Somebody opened the page of an app: do its work first. `first` is for holders of the token: their app is read before everything else that waits. */
  async asked(program: string, first = false): Promise<boolean> {
    let app = this.app(program)
    if (!app) return false
    this.db.prepare('update programs set asked_at = ? where program = ?').run(now(), program)
    if (app.deployed_slot !== app.slot) void this.deployTime(program, app.slot, 0).catch(() => {})
    // Somebody who opens the pages of all apps, one after another, must not stand in front of a real change. The second line is
    // for apps nobody was seen using, and it has an end. Whoever opens the page again asks again.
    const known = app.used > 0
    if (!first && !known && (this.db.prepare("select count(*) n from jobs j join programs p on p.program = j.key where j.kind = 'save' and p.used = 0").get() as { n: number }).n > 300) return true
    if (!this.hashAt(program, app.slot)) this.jobs.add('save', program, first ? -1 : known ? 0 : 2)
    if (!app.history_at) this.jobs.add('history', program, first ? -1 : known ? 1 : 3)
    if (app.authority && !this.db.prepare('select 1 from holders where authority = ?').get(app.authority)) this.jobs.add('holder', app.authority, first ? -1 : known ? 1 : 3)
    if (!this.db.prepare("select 1 from sources where program = ? and kind in ('verified', 'asked')").get(program)) {
      this.jobs.add('sources', program, first ? -1 : known ? 1 : 3)
      this.db.prepare("insert or replace into sources (program, kind, body, seen_at) values (?, 'asked', '1', ?)").run(program, now())
    }
    // work on the changes of this app that is waiting already moves up too
    if (first) this.raise(program, -1)
    app = undefined
    return true
  }

  private async deployTime(program: string, slot: number, priority = 2) {
    const known = this.db.prepare("select time from events where program = ? and slot = ? and time_exact = 1 and time > 0").get(program, slot) as { time: number } | undefined
    const time = known?.time ?? (await this.node.call<number | null>('getBlockTime', [slot], priority).catch(() => null))
    // without an answer nothing is kept, so it is asked again later
    if (time) this.db.prepare('update programs set deployed_at = ?, deployed_slot = ? where program = ? and slot = ?').run(time, slot, program, slot)
  }

  private dating = false
  /** The date of the newest code of the apps people use, asked one by one with low priority. */
  private async dateUsed(limit: number) {
    if (this.dating) return
    this.dating = true
    try {
      const rows = this.db.prepare('select program, slot from programs where used > 0 and closed = 0 and slot > 0 and (deployed_slot is null or deployed_slot <> slot) order by used desc limit ?').all(limit) as { program: string; slot: number }[]
      for (const r of rows) await this.deployTime(r.program, r.slot, 4)
    } finally {
      this.dating = false
    }
  }

  /** Background work for the apps people use most, so their pages are ready before anyone opens them. */
  planUsed(limit = 400, daySlot = Number.MAX_SAFE_INTEGER) {
    void this.dateUsed(limit).catch(() => {})
    const open = this.db.prepare('select distinct u.address from uploads u join programs p on p.authority = u.authority where u.gone = 0 and u.matched_at is null and p.closed = 0 and p.used > 0 limit 60').all() as { address: string }[]
    for (const u of open) this.jobs.add('upload', u.address, 5)
    // what changed in the last day goes first, so that the feed of a new engine is not empty for long
    for (const r of this.db.prepare('select program from programs where used > 0 and closed = 0 and history_at is null and slot > ? order by used desc limit 60').all(daySlot) as { program: string }[]) this.jobs.add('history', r.program, 2)
    const rows = this.db.prepare('select program, authority, slot, history_at, used from programs where used > 0 and closed = 0 order by used desc limit ?').all(limit) as { program: string; authority: string | null; slot: number; history_at: number | null; used: number }[]
    rows.forEach((r, i) => {
      const p = i < 40 ? 3 : i < 150 ? 4 : 6
      if (!this.hashAt(r.program, r.slot)) this.jobs.add('save', r.program, p)
      if (!r.history_at) this.jobs.add('history', r.program, p)
      if (r.authority && !this.db.prepare('select 1 from holders where authority = ?').get(r.authority)) this.jobs.add('holder', r.authority, p)
      if (!this.db.prepare("select 1 from sources where program = ? and kind in ('verified', 'asked')").get(r.program)) {
        this.db.prepare("insert or replace into sources (program, kind, body, seen_at) values (?, 'asked', '1', ?)").run(r.program, now())
        this.jobs.add('sources', r.program, p)
      }
    })
  }
}

/** Joins upload pieces. Returns null when something is missing or the result is not a program. */
export function joinPieces(pieces: { offset: number; bytes: Uint8Array }[]): Uint8Array | null {
  const size = pieces.reduce((n, p) => Math.max(n, p.offset + p.bytes.length), 0)
  if (!size || size > 11 * 1024 * 1024) return null
  const code = new Uint8Array(size)
  const covered = new Uint8Array(size)
  for (const p of pieces) {
    code.set(p.bytes, p.offset)
    covered.fill(1, p.offset, p.offset + p.bytes.length)
  }
  // Deploy tools leave out pieces that hold only zero bytes, because a new upload is already filled with them. So a gap is zeros.
  let gaps = 0
  for (const c of covered) if (!c) gaps++
  if (gaps > size * 0.1 || code[0] !== 0x7f || code[1] !== 0x45) return null
  return code
}

export { programOf }
