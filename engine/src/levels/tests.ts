import type { CodeTest, DeepTest, EarlyTest, RunSide, TestedCode, WalletSwap } from '@clavis/core'
import { base58decode } from '@clavis/core'
import { gunzipSync } from 'node:zlib'
import { keysOf, type NodeTransaction } from '../chain/loader-tx.ts'
import { type Db, now } from '../db.ts'
import type { Jobs } from '../jobs.ts'
import type { Pipeline } from '../pipeline.ts'
import type { Outcome } from '../program/replay.ts'
import { type Trials, WHY } from '../trials.ts'
import { samplesOf } from '../usage.ts'
import type { View } from '../view.ts'
import type { EventRow } from '../watch.ts'
import { shown } from './coins.ts'
import type { Members } from './members.ts'
import { BOLT, GATE, KEYSTONE } from './table.ts'
import type { SwapBody, Wallets } from './wallets.ts'

/** Transactions of an early test and of a deep test. */
const EARLY = 12
export const DEEP = 48
/** A deep test looks for this many of each kind of instruction, so that one busy instruction does not take all the room. */
const PER_KIND = 6
const WEEK = 7 * 86_400

export interface TestDone {
  kind: 'swaps' | 'early' | 'deep'
  program: string
  /** Where to read it: the change that is live, or the upload that waits. */
  event: number | null
  upload: string | null
  members: string[]
  ran: number
  same: number
}

/** Runs what holders asked for on new code. One queue: the higher level goes first, and one test runs at a time. */
export class Tests {
  onDone: (d: TestDone) => void = () => {}
  constructor(private readonly db: Db, private readonly jobs: Jobs, private readonly pipeline: Pipeline, private readonly trials: Trials, private readonly members: Members, private readonly wallets: Wallets) {
    wallets.onSwap = signature => this.jobs.add('test', `swap|${signature}`, this.place(this.best(this.wallets.watchers((this.db.prepare('select wallet from swaps where signature = ?').all(signature) as { wallet: string }[]).map(r => r.wallet)).keys())))
  }

  /** Keystone first, then Gate, then Bolt. Within a level the holder's own swaps go before the long tests. */
  private place = (level: number, long = 0) => (level >= KEYSTONE ? 0 : level >= GATE ? 2 : level >= BOLT ? 4 : 6) + long
  private best = (wallets: Iterable<string>) => Math.max(0, ...[...wallets].map(w => this.members.rank(w)))
  /** Members who are interested in one app: a wallet of theirs used it, they picked it, or it is the app they keep under test. */
  interested(program: string): Set<string> {
    const picked = this.db.prepare(`select p.member w from picks p join members m on m.wallet = p.member where p.program = ? and m.level >= ${GATE} union select wallet from members where focus = ? and level >= ${KEYSTONE}`).all(program, program) as { w: string }[]
    return new Set([...this.wallets.usersOf(program).keys(), ...picked.map(p => p.w)])
  }
  private pickers = (program: string) => (this.db.prepare(`select p.member w from picks p join members m on m.wallet = p.member where p.program = ? and m.level >= ${GATE} union select wallet from members where focus = ? and level >= ${KEYSTONE}`).all(program, program) as { w: string }[]).map(r => r.w)

  /** New code is live and compared. */
  live(e: EventRow) {
    if (e.kind !== 'change' || !e.from_slot) return
    const from = this.pipeline.hashAt(e.program, e.from_slot)
    const to = this.pipeline.hashAt(e.program, e.slot)
    if (!from || !to || from === to) return
    this.swapsOn(e.program, to)
    const pickers = this.pickers(e.program)
    if (pickers.length) this.deep(e.program, from, to, 'change', e.id, this.best(pickers))
  }

  /** Uploads that wait for one app and came after the code that is live now. Older ones are left over. */
  private open(program?: string): { address: string; program: string; hash: string }[] {
    return this.db
      .prepare(
        `select u.address, u.match program, u.hash from uploads u join programs p on p.program = u.match where u.gone = 0 and u.hash is not null and p.closed = 0 and u.authority = p.authority and (p.used > 0 or @p is not null)
         and p.deployed_slot = p.slot and u.first_seen > p.deployed_at and u.first_seen > @old and (@p is null or p.program = @p) order by u.first_seen desc limit 40`,
      )
      .all({ p: program ?? null, old: now() - 60 * 86_400 }) as { address: string; program: string; hash: string }[]
  }

  /** An upload is whole. Only when it was matched with one app can it be tested for that app. */
  waiting(address: string, program: string | null) {
    if (!program) return
    const u = this.db.prepare('select hash from uploads where address = ? and gone = 0').get(address) as { hash: string | null } | undefined
    const app = this.db.prepare('select slot, used from programs where program = ? and closed = 0').get(program) as { slot: number; used: number } | undefined
    const from = app && this.pipeline.hashAt(program, app.slot)
    if (!u?.hash || !from || u.hash === from) return
    const gate = this.db.prepare(`select wallet from members where level >= ${GATE}`).all() as { wallet: string }[]
    const mine = this.interested(program)
    // for apps nobody here has anything to do with, the test waits until somebody asks
    if (gate.length && (mine.size || app!.used > 0)) {
      this.db.prepare('insert or ignore into early (upload, program, from_hash, to_hash, made_at) values (?, ?, ?, ?, ?)').run(address, program, from, u.hash, now())
      this.jobs.add('test', `early|${address}`, this.place(this.best(mine), 1))
    }
    this.swapsOn(program, u.hash, GATE)
  }

  /** The kept swaps of watched wallets, on this code. */
  private swapsOn(program: string, to: string, least = BOLT) {
    const users = [...this.wallets.usersOf(program).keys()].filter(w => this.members.rank(w) >= least)
    if (users.length) this.jobs.add('test', `swaps|${program}|${to}|${least}`, this.place(this.best(users)))
  }

  private deep(program: string, from: string, to: string, kind: 'change' | 'week', event: number | null, level: number) {
    const same = kind === 'change' && this.db.prepare("select id from deep where program = ? and from_hash = ? and to_hash = ? and kind = 'change'").get(program, from, to)
    if (same) return
    const r = this.db.prepare('insert or ignore into deep (program, from_hash, to_hash, kind, event, signatures, planned, made_at) values (?, ?, ?, ?, ?, ?, ?, ?)').run(program, from, to, kind, event, '[]', DEEP, now())
    if (r.changes) this.jobs.add('test', `deep|${r.lastInsertRowid}`, this.place(level, 1))
  }

  /** At the start: tests that were planned and never came to an end go back in line. */
  resume() {
    for (const e of this.db.prepare("select e.upload from early e join uploads u on u.address = e.upload where e.done = 0 and u.gone = 0 and e.made_at > ?").all(now() - 30 * 86_400) as { upload: string }[]) this.jobs.add('test', `early|${e.upload}`, 7)
    for (const d of this.db.prepare('select id from deep where done_at is null and made_at > ?').all(now() - 30 * 86_400) as { id: number }[]) this.jobs.add('test', `deep|${d.id}`, 5)
  }

  /** Uploads that were there before anybody had the level, one for each app, the newest. */
  private planEarly() {
    if (!this.db.prepare(`select 1 from members where level >= ${GATE}`).get()) return
    const seen = new Set<string>()
    for (const u of this.open()) {
      if (seen.has(u.program)) continue
      seen.add(u.program)
      if (!this.db.prepare('select 1 from early where upload = ?').get(u.address)) this.waiting(u.address, u.program)
    }
  }

  /** The weekly round of the apps Keystone holders keep under test, and the newest change of an app that was picked a moment ago. */
  plan() {
    this.planEarly()
    const t = now()
    for (const m of this.db.prepare(`select wallet, focus from members where level >= ${KEYSTONE} and focus is not null`).all() as { wallet: string; focus: string }[]) {
      const last = this.db.prepare("select made_at from deep where program = ? and kind = 'week' order by made_at desc limit 1").get(m.focus) as { made_at: number } | undefined
      if (last && last.made_at > t - WEEK) continue
      const pair = this.pair(m.focus)
      if (pair) this.deep(m.focus, pair.from, pair.to, 'week', pair.event, KEYSTONE)
      else void this.pipeline.asked(m.focus, true)
    }
  }
  /** The last two versions of an app that are saved and not the same. Without an older one the code that is live is run against itself, to know what runs. */
  private pair(program: string): { from: string; to: string; event: number | null } | null {
    const app = this.db.prepare('select slot from programs where program = ? and closed = 0').get(program) as { slot: number } | undefined
    const to = app && this.pipeline.hashAt(program, app.slot)
    if (!to) return null
    const e = this.db.prepare("select e.id, a.hash from events e join versions a on a.program = e.program and a.slot = e.from_slot join versions b on b.program = e.program and b.slot = e.slot where e.program = ? and e.kind = 'change' and b.hash = ? and a.hash <> b.hash order by e.slot desc limit 1").get(program, to) as { id: number; hash: string } | undefined
    return e ? { from: e.hash, to, event: e.id } : { from: to, to, event: null }
  }
  /** An app was picked: its newest change is tested right away, when both versions are there. */
  picked(program: string, level: number) {
    const p = this.pair(program)
    if (p && p.from !== p.to) this.deep(program, p.from, p.to, 'change', p.event, level)
    else if (!p) void this.pipeline.asked(program, true)
  }

  /** One job of the queue. */
  async run(key: string) {
    const [kind, ...more] = key.split('|')
    if (kind === 'swap') return this.runSwap(more[0]!)
    if (kind === 'swaps') return this.runSwaps(more[0]!, more[1]!, Number(more[2]))
    if (kind === 'early') return this.runEarly(more[0]!)
    if (kind === 'deep') return this.runDeep(Number(more[0]))
  }

  /** Reads the balances behind a piece of work again before it starts. Whoever fell below the level is left out. */
  private async still(wallets: string[], least: number): Promise<string[]> {
    const out: string[] = []
    for (const w of wallets) if ((await this.members.fresh(w)) >= least) out.push(w)
    return out
  }

  private async runSwaps(program: string, to: string, least: number) {
    const users = this.wallets.usersOf(program)
    const members = await this.still([...users.keys()], least)
    if (!members.length) return
    members.sort((a, b) => this.members.rank(b) - this.members.rank(a))
    const wallets = [...new Set(members.flatMap(m => users.get(m)!))]
    const get = this.db.prepare("select s.signature, c.hash from swaps s join capture_codes c on c.signature = s.signature and c.program = @p where s.wallet = @w and s.state = 'ready' and c.hash <> @to order by s.slot desc")
    const results = new Map<string, Outcome>()
    for (const w of wallets)
      for (const s of get.all({ p: program, w, to }) as { signature: string; hash: string }[]) {
        const tx = this.trials.kept(s.signature)?.tx
        if (tx) results.set(s.signature, await this.trials.one(program, s.hash, to, tx))
      }
    if (!results.size) return
    const at = this.where(program, to)
    for (const m of members) {
      const own = users.get(m)!
      const mine = [...results].filter(([signature]) => this.db.prepare('select 1 from swaps where signature = ? and wallet in (select value from json_each(?))').get(signature, JSON.stringify(own))).map(([, r]) => r.result).filter(r => !!r && r.before.ok)
      if (mine.length) this.onDone({ kind: 'swaps', program, event: at.event, upload: at.upload, members: [m], ran: mine.length, same: mine.filter(r => sameFor(r!, own)).length })
    }
  }

  /**
   * A swap that was just kept. When one of its apps got new code after it was made, or has new code waiting, it is tried right
   * away, so nobody has to wait for the next change to see what this does.
   */
  private async runSwap(signature: string) {
    const kept = this.trials.kept(signature)
    if (!kept) return
    const wallets = (this.db.prepare('select wallet from swaps where signature = ?').all(signature) as { wallet: string }[]).map(r => r.wallet)
    const level = this.best(this.wallets.watchers(wallets).keys())
    if (level < BOLT) return
    for (const c of this.db.prepare('select program, hash from capture_codes where signature = ?').all(signature) as { program: string; hash: string }[]) {
      const e = this.db.prepare("select slot, from_slot from events where program = ? and kind = 'change' and slot > ? and from_slot is not null order by slot limit 1").get(c.program, kept.tx.slot) as { slot: number; from_slot: number } | undefined
      const [from, to] = e ? [this.pipeline.hashAt(c.program, e.from_slot), this.pipeline.hashAt(c.program, e.slot)] : [null, null]
      if (from && to && from !== to) await this.trials.one(c.program, from, to, kept.tx)
      const next = level >= GATE ? this.open(c.program).find(u => u.hash !== c.hash) : undefined
      if (next) await this.trials.one(c.program, c.hash, next.hash, kept.tx)
    }
  }

  private async runEarly(address: string) {
    const row = this.db.prepare('select * from early where upload = ?').get(address) as { program: string; from_hash: string; to_hash: string; done: number } | undefined
    if (!row || row.done) return
    // nobody has the level any more: it is planned again when somebody does
    if (!this.db.prepare(`select 1 from members where level >= ${GATE}`).get()) return void this.db.prepare('delete from early where upload = ?').run(address)
    const interested = await this.still([...this.interested(row.program)], GATE)
    let ran = 0
    let same = 0
    const list: string[] = []
    const go = async (tx: NodeTransaction) => {
      const signature = tx.transaction.signatures[0]!
      if (list.length >= EARLY || list.includes(signature)) return
      const r = await this.trials.one(row.program, row.from_hash, row.to_hash, tx)
      list.push(signature)
      this.db.prepare('update early set signatures = ? where upload = ?').run(JSON.stringify(list), address)
      if (!r.result?.before.ok) return
      ran++
      if (r.result.same) same++
    }
    for await (const tx of this.recent(row.program, 200, EARLY * 2)) {
      await go(tx)
      if (list.length >= EARLY) break
    }
    for (const tx of samplesOf(this.db, row.program, EARLY)) if (kindsIn(tx, row.program).length) await go(tx)
    this.db.prepare('update early set done = 1 where upload = ?').run(address)
    if (interested.length) this.onDone({ kind: 'early', program: row.program, event: null, upload: address, members: interested, ran, same })
  }

  private async runDeep(id: number) {
    const row = this.db.prepare('select * from deep where id = ?').get(id) as { program: string; from_hash: string; to_hash: string; kind: 'change' | 'week'; event: number | null; signatures: string; done_at: number | null } | undefined
    if (!row || row.done_at) return
    const who = await this.still(this.pickers(row.program), GATE)
    // nobody has the level any more: it waits, and is planned again when somebody does
    if (!who.length) return void this.db.prepare('delete from deep where id = ?').run(id)
    const list = JSON.parse(row.signatures) as string[]
    const kinds = new Map<string, number>()
    const count = (tx: NodeTransaction) => kindsIn(tx, row.program).forEach(k => kinds.set(k, (kinds.get(k) ?? 0) + 1))
    const wanted = (tx: NodeTransaction) => {
      const k = kindsIn(tx, row.program)
      return k.length > 0 && k.some(x => (kinds.get(x) ?? 0) < PER_KIND)
    }
    let ran = 0
    let same = 0
    const go = async (tx: NodeTransaction) => {
      const signature = tx.transaction.signatures[0]!
      const r = await this.trials.one(row.program, row.from_hash, row.to_hash, tx)
      if (!list.includes(signature)) {
        list.push(signature)
        this.db.prepare('update deep set signatures = ? where id = ?').run(JSON.stringify(list), id)
      }
      if (r.result?.before.ok) {
        ran++
        if (r.result.same) same++
        count(tx)
      }
    }
    // the newest ones run best, because their accounts have moved on the least. A change also gets those that are here already.
    let looked = 0
    for await (const tx of this.recent(row.program, 1000, DEEP * 2, list)) {
      if (list.length >= DEEP) break
      if (wanted(tx) || looked++ > DEEP) await go(tx)
    }
    if (row.kind === 'change') for (const tx of this.samples(row.program)) if (list.length < DEEP && (wanted(tx) || (list.length < DEEP / 2 && kindsIn(tx, row.program).length))) await go(tx)
    this.db.prepare('update deep set done_at = ?, planned = ? where id = ?').run(now(), list.length, id)
    if (row.from_hash !== row.to_hash) this.onDone({ kind: 'deep', program: row.program, event: row.event, upload: null, members: who, ran, same })
  }
  /** Transactions of the last while that really call the app, spread over what was found, so that it is not one minute of one bot. Reads at most `most` of them. */
  private async *recent(program: string, window: number, most: number, but: string[] = []): AsyncGenerator<NodeTransaction> {
    const list = (await this.pipeline.signatures(program, { limit: window })).filter(s => !s.err && !but.includes(s.signature))
    const step = Math.max(1, Math.floor(list.length / most))
    for (const s of [...list.filter((_, i) => i % step === 0), ...list.filter((_, i) => i % step !== 0)].slice(0, most)) {
      const tx = await this.pipeline.tx(s.signature)
      if (tx && kindsIn(tx, program).length) yield tx
    }
  }
  private samples(program: string): NodeTransaction[] {
    return (this.db.prepare('select tx from samples where program = ? order by slot desc').all(program) as { tx: Buffer }[]).map(r => JSON.parse(gunzipSync(r.tx).toString()) as NodeTransaction)
  }

  /** Where code can be found: the change that brought it live, or the upload that waits. */
  private where(program: string, hash: string): TestedCode {
    const e = this.db.prepare("select e.id, e.time from events e join versions v on v.program = e.program and v.slot = e.slot where e.program = ? and v.hash = ? and e.kind in ('change', 'new') order by e.slot desc limit 1").get(program, hash) as { id: number; time: number } | undefined
    if (e) return { state: 'live', event: e.id, upload: null, time: e.time }
    const u = this.db.prepare('select address, first_seen, matched_at, gone from uploads where hash = ? order by gone, first_seen desc limit 1').get(hash) as { address: string; first_seen: number; matched_at: number | null; gone: number } | undefined
    return { state: u && !u.gone ? 'waiting' : 'gone', event: null, upload: u?.address ?? null, time: u?.first_seen || u?.matched_at || 0 }
  }

  swaps(view: View, wallet: string, level: number): WalletSwap[] {
    const rows = this.db.prepare('select * from swaps where wallet = ? order by slot desc').all(wallet) as { signature: string; time: number; program: string; swap: number; state: WalletSwap['state']; body: string }[]
    const runs = this.db.prepare('select program, to_hash, body, made_at from runs where signature = ? and from_hash <> to_hash order by made_at desc limit 12')
    return rows.map(r => {
      const body = JSON.parse(r.body) as SwapBody
      const tests = (runs.all(r.signature) as { program: string; to_hash: string; body: string }[]).flatMap(t => {
        const code = this.where(t.program, t.to_hash)
        // code that is not live yet is part of the level Gate
        if (code.state !== 'live' && level < GATE) return []
        return [{ ...testOf(r.signature, JSON.parse(t.body) as Outcome, [wallet]), app: view.label(t.program), code }]
      })
      return { signature: r.signature, time: r.time, app: view.label(r.program), swap: r.swap === 1, real: shown(body.real), state: r.state, why: body.why, tests }
    })
  }

  early(view: View, limit = 20): EarlyTest[] {
    const rows = this.db.prepare('select e.* from early e join uploads u on u.address = e.upload order by e.made_at desc limit ?').all(limit) as { upload: string; program: string; from_hash: string; to_hash: string; signatures: string; done: number }[]
    return rows.flatMap(r => {
      const upload = view.openUpload(r.upload)
      if (!upload) return []
      const tests = this.tests(r.program, r.from_hash, r.to_hash, JSON.parse(r.signatures) as string[])
      return [{ upload, code: this.where(r.program, r.to_hash), app: view.label(r.program), done: r.done === 1, ...totals(tests), tests: tests.slice(0, 16) }]
    })
  }
  /** Only the transactions of the test itself. Which wallets somebody watches must not show in somebody else's results. */
  private tests(program: string, from: string, to: string, only: string[]): CodeTest[] {
    const rows = this.db.prepare('select signature, body from runs where program = ? and from_hash = ? and to_hash = ? order by made_at').all(program, from, to) as { signature: string; body: string }[]
    const wanted = new Set(only)
    return rows.filter(r => wanted.has(r.signature)).map(r => testOf(r.signature, JSON.parse(r.body) as Outcome, null))
  }

  deepOf(view: View, programs: string[], limit = 12): DeepTest[] {
    if (!programs.length) return []
    const rows = this.db.prepare('select * from deep where program in (select value from json_each(?)) order by made_at desc, id desc limit ?').all(JSON.stringify(programs), limit) as { id: number; program: string; from_hash: string; to_hash: string; kind: 'change' | 'week'; event: number | null; signatures: string; planned: number; made_at: number; done_at: number | null }[]
    return rows.map(r => {
      const tests = this.tests(r.program, r.from_hash, r.to_hash, JSON.parse(r.signatures) as string[])
      const by = new Map<string, DeepTest['instructions'][number]>()
      for (const t of tests) {
        if (!t.ran) continue
        const name = t.instruction && t.instruction !== 'unnamed' ? t.instruction : 'Not named'
        const x = by.get(name) ?? { name, ran: 0, same: 0, differs: 0, failed: 0 }
        x.ran++
        if (!t.after?.ok) x.failed++
        else if (t.same) x.same++
        else x.differs++
        by.set(name, x)
      }
      const n = totals(tests)
      return {
        id: r.id, app: view.label(r.program), kind: r.kind, event: r.event, at: r.done_at ?? r.made_at, done: r.done_at !== null, planned: r.planned, ...n, differs: n.ran - n.same - n.failed, base: r.from_hash === r.to_hash,
        instructions: [...by.values()].sort((a, b) => b.ran - a.ran), tests: tests.filter(t => t.ran && !t.same).slice(0, 20),
      }
    })
  }
}

const totals = (tests: CodeTest[]) => {
  const ran = tests.filter(t => t.ran)
  return { tried: tests.length, ran: ran.length, same: ran.filter(t => t.same).length, failed: ran.filter(t => !t.after?.ok).length }
}

/** `owners`: whose payments are shown. null: only the first person who signed. */
function testOf(signature: string, o: Outcome, owners: string[] | null): CodeTest {
  const r = o.result
  const ran = !!r?.before.ok
  if (!r || !ran) return { signature, instruction: r?.instruction ?? null, ran: false, why: WHY[o.why ?? 'refused'], mode: r?.mode ?? null, rewound: false, before: null, after: null, same: null }
  const who = owners ?? [r.before.moves?.[0]?.owner ?? '']
  const side = (x: typeof r.before): RunSide => ({ ok: x.ok, error: x.error, compute: x.compute, moves: shown((x.moves ?? []).filter(m => who.includes(m.owner))) })
  return { signature, instruction: r.instruction, ran, why: null, mode: r.mode, rewound: r.rewound === true, before: side(r.before), after: side(r.after), same: r.same }
}

/** Both versions gave these wallets the same, and both ran. */
const sameFor = (r: NonNullable<Outcome['result']>, owners: string[]): boolean => {
  if (!r.after.ok) return false
  const sum = (m: typeof r.before.moves) => (m ?? []).filter(x => owners.includes(x.owner)).map(x => `${x.owner} ${x.mint} ${x.amount}`).sort().join()
  return sum(r.before.moves) === sum(r.after.moves)
}

/** Which instructions of an app a transaction uses, by their first eight bytes. */
function kindsIn(tx: NodeTransaction, program: string): string[] {
  const keys = keysOf(tx)
  const all = [...tx.transaction.message.instructions, ...(tx.meta.innerInstructions ?? []).flatMap(g => g.instructions)]
  return [...new Set(all.filter(i => keys[i.programIdIndex] === program).map(i => Buffer.from(base58decode(i.data).subarray(0, 8)).toString('hex')))]
}
