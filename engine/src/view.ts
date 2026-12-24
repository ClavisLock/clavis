import type { AppDetail, AppLabel, AppLink, AppSummary, BaseApp, ChangeDetail, ChangeLevel, CodeComparison, EngineStatus, ExplainedChange, FeedEvent, KeyHolder, OpenUpload, TeamHistory, VersionInfo } from '@clavis/core'
import type { Engine } from './app.ts'
import { used } from './clean.ts'
import { getMeta, now } from './db.ts'
import { type Holder, holderText, savedHolder } from './holders.ts'
import type { Comparison } from './program/compare.ts'
import { settingsText } from './settings/index.ts'
import { savedInterface, savedSource } from './sources.ts'
import type { EventRow } from './watch.ts'

/** Turns rows of the database into what the API answers. Reads only. */
export class View {
  constructor(private readonly engine: Engine) {}
  private get db() {
    return this.engine.db
  }

  label(program: string): AppLabel {
    const r = this.db.prepare('select name, name_source from programs where program = ?').get(program) as { name: string | null; name_source: AppLabel['nameFrom'] } | undefined
    return { program, name: r?.name ?? null, nameFrom: r?.name ? r.name_source : null }
  }

  holder(authority: string | null): KeyHolder {
    const h = savedHolder(this.db, authority) as Holder
    return { ...h, text: holderText(h) } as KeyHolder
  }

  private explanation(id: number): ExplainedChange | null {
    const r = this.db.prepare('select body from explanations where event = ?').get(id) as { body: string } | undefined
    return r ? (JSON.parse(r.body) as ExplainedChange) : null
  }

  private busy(e: EventRow): boolean {
    if (now() - e.seen < 120) return true
    return !!this.db
      .prepare("select 1 from jobs where (kind in ('compare', 'event') and key = @id) or (kind in ('save', 'history') and key = @program) or (kind = 'rebuild' and key = @old) limit 1")
      .get({ id: String(e.id), program: e.program, old: `${e.program}:${e.from_slot}` })
  }

  event(e: EventRow): FeedEvent {
    const p = this.db.prepare('select used from programs where program = ?').get(e.program) as { used: number } | undefined
    const x = this.explanation(e.id)
    let state: FeedEvent['state'] = 'ready'
    let headline = x?.headline ?? ''
    let summary = x ? x.sentences.slice(0, 2).map(s => s.text).join(' ') : ''
    const settings = e.kind === 'settings' ? this.engine.settings.changes(e.id) : null
    if (settings) ({ headline, summary } = settingsText(settings))
    else if (!x)
      switch (e.kind) {
        case 'change':
          state = this.busy(e) ? 'working' : 'none'
          headline = 'New code went live'
          summary = state === 'working' ? 'Clavis is reading both versions now.' : 'The version before this one was not saved, so there is nothing to compare it with.'
          break
        case 'new':
          headline = 'First deploy'
          summary = 'This app is new on Solana.'
          break
        case 'closed':
          headline = 'The app was closed'
          summary = 'Its code was removed from Solana. Transactions that use it fail.'
          break
        case 'upload': {
          const u = this.db.prepare('select gone, used_by from uploads where address = ?').get(e.upload) as { gone: number; used_by: number | null } | undefined
          headline = u?.used_by ? 'New code was uploaded, and is live now' : u?.gone ? 'New code was uploaded, and taken away again' : 'New code is uploaded, not live yet'
          summary = e.handed_at ? 'It was handed to the key that can change this app. Only the holder of that key can switch it on.' : 'It belongs to the key that can change this app. Only the holder of that key can switch it on.'
          break
        }
        default:
          headline = e.kind === 'frozen' ? 'The upgrade key was removed' : 'The upgrade key moved'
      }
    return {
      id: e.id, kind: e.kind, app: { ...this.label(e.program), calls: p?.used ?? 0 }, slot: e.slot, time: e.time, timeExact: e.time_exact === 1, seen: e.live ? e.seen : null, level: e.level as ChangeLevel | null, headline, summary, state,
      fromSlot: e.from_slot, signature: e.signature, key: { from: e.from_key ? this.holder(e.from_key) : null, to: e.to_key || e.kind === 'frozen' ? this.holder(e.to_key) : null }, uploadedAt: e.kind === 'upload' ? e.time : e.upload_from, handedAt: e.handed_at, ...(settings ? { settings } : {}),
    }
  }

  row(id: number): EventRow | undefined {
    return this.db.prepare('select * from events where id = ?').get(id) as EventRow | undefined
  }

  /** The feed, newest first. `used` leaves out apps nobody was seen using. */
  feed(q: { kinds?: string[]; level?: string; program?: string; programs?: string[]; used?: boolean; compared?: boolean; before?: [time: number, id: number]; since?: number; live?: boolean; limit: number }): { events: FeedEvent[]; next: string | null } {
    const where: string[] = ['e.time > 0']
    const args: unknown[] = []
    if (q.kinds?.length) {
      where.push(`e.kind in (${q.kinds.map(() => '?').join(',')})`)
      args.push(...q.kinds)
    }
    if (q.level) {
      where.push('e.level = ?')
      args.push(q.level)
    }
    const list = q.program ? [q.program] : q.programs
    if (list?.length) {
      where.push(`e.program in (${list.map(() => '?').join(',')})`)
      args.push(...list)
    }
    if (q.used) where.push('p.used > 0')
    if (q.compared) where.push('exists (select 1 from explanations x where x.event = e.id)')
    if (q.live) where.push('e.live = 1')
    if (q.since) {
      where.push('e.time >= ?')
      args.push(q.since)
    }
    if (q.before) {
      where.push('(e.time < ? or (e.time = ? and e.id < ?))')
      args.push(q.before[0], q.before[0], q.before[1])
    }
    const rows = this.db.prepare(`select e.* from events e left join programs p on p.program = e.program where ${where.join(' and ')} order by e.time desc, e.id desc limit ?`).all(...args, q.limit + 1) as EventRow[]
    const page = rows.slice(0, q.limit)
    const last = page.at(-1)
    return { events: page.map(e => this.event(e)), next: rows.length > q.limit && last ? `${last.time}.${last.id}` : null }
  }

  private version(program: string, slot: number | null): VersionInfo | null {
    if (!slot) return null
    return (this.db.prepare('select slot, hash, size, source from versions where program = ? and slot = ?').get(program, slot) as VersionInfo | undefined) ?? null
  }

  comparison(c: Comparison): CodeComparison {
    return {
      sameCode: c.sameCode, rebuilt: c.rebuilt, size: c.size, instructions: c.instructions, shape: c.shape, texts: c.texts, functions: c.functions, ...(c.where ? { where: c.where } : {}), numbers: c.numbers, constants: c.constants ?? [], syscalls: c.syscalls,
      mentions: { added: c.mentions.added.map(a => this.label(a)), removed: c.mentions.removed.map(a => this.label(a)) }, security: c.security,
    }
  }

  /** The last changes of apps people use where real transactions ran on both versions. */
  tested(limit: number): { event: number; app: AppLabel; time: number; ran: number; same: number }[] {
    const rows = this.db
      .prepare(
        `select e.id, e.program, e.time, (select count(*) from json_each(r.body) t where t.value ->> 'same' is not null) ran, (select count(*) from json_each(r.body) t where t.value ->> 'same' = 1) same
         from replays r join events e on e.id = r.event join programs p on p.program = e.program where e.kind = 'change' and p.used > 0 and exists (select 1 from json_each(r.body) t where t.value ->> 'same' is not null)
         order by p.name is null, e.time desc limit ?`,
      )
      .all(limit) as { id: number; program: string; time: number; ran: number; same: number }[]
    return rows.map(r => ({ event: r.id, app: this.label(r.program), time: r.time, ran: r.ran, same: r.same }))
  }

  change(id: number): ChangeDetail | null {
    const e = this.row(id)
    if (!e) return null
    const c = this.engine.pipeline.comparison(id)
    const run = (r: { ok: boolean; error: string | null; compute: number }) => ({ ok: r.ok, error: r.error, compute: r.compute })
    return {
      event: this.event(e),
      explanation: this.explanation(id),
      comparison: c ? this.comparison(c) : null,
      tests: this.engine.pipeline.replays(id).map(r => ({ signature: r.signature, instruction: r.instruction, before: run(r.before), after: run(r.after), same: r.same, differences: r.differences })),
      from: this.version(e.program, e.from_slot),
      to: this.version(e.program, e.slot),
    }
  }

  upload(u: { address: string; authority: string | null; size: number; first_seen: number; handed_at: number | null; match: string | null; likeness: number | null }): OpenUpload {
    const others = u.match || !u.authority ? [] : (this.db.prepare('select program from programs where authority = ? and closed = 0 order by used desc, slot desc limit 6').all(u.authority) as { program: string }[])
    return { address: u.address, key: u.authority ? this.holder(u.authority) : null, size: u.size, firstSeen: u.first_seen || null, handedAt: u.handed_at, app: u.match ? this.label(u.match) : null, likeness: u.match ? u.likeness : null, oneOf: others.map(o => this.label(o.program)) }
  }

  openUpload(address: string): OpenUpload | null {
    const u = this.db.prepare('select * from uploads where address = ?').get(address) as Parameters<View['upload']>[0] | undefined
    return u ? this.upload(u) : null
  }

  /** Uploads that came after the code that is live now. Older ones are mostly left over from tests. */
  private waiting(program: string, authority: string, deployedAt: number): number {
    return (this.db.prepare('select count(*) n from uploads where gone = 0 and authority = ? and (match is null or match = ?) and first_seen > ?').get(authority, program, Math.max(deployedAt, now() - 30 * 86_400)) as { n: number }).n
  }

  uploads(q: { program?: string; used?: boolean; limit: number }): OpenUpload[] {
    if (q.program) {
      const app = this.db.prepare('select authority from programs where program = ?').get(q.program) as { authority: string | null } | undefined
      if (!app?.authority) return []
      return (this.db.prepare('select * from uploads where gone = 0 and authority = ? and (match is null or match = ?) order by first_seen desc limit ?').all(app.authority, q.program, q.limit) as any[]).map(u => this.upload(u))
    }
    return (
      this.db
        .prepare(`select u.* from uploads u where u.gone = 0 and u.authority is not null and exists (select 1 from programs p where p.authority = u.authority and p.closed = 0 ${q.used ? 'and p.used > 0' : ''}) order by u.first_seen desc limit ?`)
        .all(q.limit) as any[]
    ).map(u => this.upload(u))
  }

  summary(program: string): AppSummary {
    const p = this.db.prepare('select * from programs where program = ?').get(program) as { slot: number; authority: string | null; closed: number; deployed_at: number | null; deployed_slot: number | null; used: number } | undefined
    if (!p) return { ...this.label(program), known: false, closed: false, slot: null, deployedAt: null, key: null, openUploads: 0, calls: 0, last: null }
    const last = this.db.prepare("select * from events where program = ? and kind = 'change' and time > 0 order by slot desc limit 1").get(program) as EventRow | undefined
    const deployed = p.deployed_slot === p.slot ? p.deployed_at : last?.slot === p.slot ? last.time : null
    return { ...this.label(program), known: true, closed: p.closed === 1, slot: p.slot, deployedAt: deployed, key: this.holder(p.authority), openUploads: p.closed || !p.authority ? 0 : this.waiting(program, p.authority, deployed ?? 0), calls: p.used, last: last ? this.event(last) : null }
  }

  private links(rows: { program: string; seen: number; written: number }[]): AppLink[] {
    return rows.map(r => {
      const p = this.db.prepare('select slot, authority from programs where program = ? and closed = 0').get(r.program) as { slot: number; authority: string | null } | undefined
      return { app: this.label(r.program), seen: r.seen, written: r.written === 1, key: p ? this.holder(p.authority) : null, slot: p?.slot ?? null }
    })
  }

  uses(program: string, limit = 40): AppLink[] {
    return this.links(this.db.prepare("select child program, seen, written from relies where parent = ? and child not like 'ComputeBudget%' order by seen desc, written desc limit ?").all(program, limit) as any[])
  }
  usedBy(program: string, limit = 40): AppLink[] {
    return this.links(this.db.prepare('select r.parent program, r.seen, r.written from relies r join programs p on p.program = r.parent where r.child = ? and p.closed = 0 and (r.seen > 0 or p.used > 0) order by r.seen desc, p.used desc limit ?').all(program, limit) as any[])
  }

  /** Upgradeable apps by the number of used apps that call them or name them. */
  bases(limit = 24): BaseApp[] {
    const rows = this.db
      .prepare(
        `select r.child program, count(*) n from relies r join programs c on c.program = r.child join programs p on p.program = r.parent
         where c.closed = 0 and p.closed = 0 and p.used > 0 and c.authority is not null and r.parent <> r.child group by r.child having n > 1 order by n desc, c.used desc limit ?`,
      )
      .all(limit) as { program: string; n: number }[]
    return rows.map(r => ({ ...this.summary(r.program), apps: r.n }))
  }

  teamHistory(program: string): TeamHistory | null {
    const rows = this.db.prepare("select kind, time, upload_from from events where program = ? and time > 0 and kind in ('change', 'key', 'new') order by time").all(program) as { kind: string; time: number; upload_from: number | null }[]
    const changes = rows.filter(r => r.kind === 'change')
    if (!changes.length) return null
    const notice = changes.flatMap(r => (r.upload_from ? [Math.max(0, r.time - r.upload_from)] : []))
    return { changes: changes.length, since: rows[0]!.time, keyMoves: rows.filter(r => r.kind === 'key').length, noticeSeconds: median(notice), noticeFrom: notice.length }
  }

  detail(program: string): AppDetail | null {
    const p = this.db.prepare('select * from programs where program = ?').get(program) as { slot: number; authority: string | null; used: number; history_at: number | null; closed: number } | undefined
    if (!p) return null
    const v = this.version(program, p.slot)
    const f = v ? this.engine.pipeline.findings(v.hash) : null
    const idl = savedInterface(this.db, program)
    const own = f?.instructions.map(i => ({ name: i.name, from: 'code' as const })) ?? []
    const site = this.db.prepare("select body from sources where program = ? and kind = 'site'").get(program) as { body: string } | undefined
    const same = p.authority ? (this.db.prepare('select program from programs where authority = ? and program <> ? and closed = 0 order by used desc, slot desc limit 12').all(p.authority, program) as { program: string }[]) : []
    const count = p.authority ? (this.db.prepare('select count(*) n from programs where authority = ? and program <> ? and closed = 0').get(p.authority, program) as { n: number }).n : 0
    const jobs = this.db.prepare("select kind from jobs where key = @p or (kind = 'holder' and key = @a) or (kind = 'rebuild' and key like @p || ':%') or (kind in ('compare', 'replay', 'explain') and key in (select cast(id as text) from events where program = @p))").all({ p: program, a: p.authority ?? '' }) as { kind: string }[]
    return {
      ...this.summary(program),
      link: site ? (JSON.parse(site.body) as string) : null,
      codeHash: v?.hash ?? null,
      size: v?.size ?? null,
      format: f?.sbpf ?? null,
      compiler: f?.compiler ?? [],
      instructions: own.length ? own : (idl?.instructions.map(i => ({ name: i.name, from: 'interface' as const })) ?? []),
      source: savedSource(this.db, program, p.authority, v?.hash ?? null),
      rank: p.used > 0 ? (this.db.prepare('select count(*) n from programs where used > ?').get(p.used) as { n: number }).n + 1 : null,
      versions: this.db.prepare('select slot, hash, size, source from versions where program = ? order by slot desc limit 50').all(program) as VersionInfo[],
      uploads: this.uploads({ program, limit: 12 }),
      sameKey: { count, apps: same.map(s => this.label(s.program)) },
      history: this.feed({ program, limit: 30 }).events,
      team: this.teamHistory(program),
      uses: this.uses(program),
      usedBy: this.usedBy(program),
      working: [...new Set(jobs.map(j => j.kind))],
    }
  }

  popular(limit: number): AppSummary[] {
    return (this.db.prepare('select program from programs where used > 0 and closed = 0 order by used desc limit ?').all(limit) as { program: string }[]).map(r => this.summary(r.program))
  }

  search(text: string, limit = 12): AppLabel[] {
    const q = text.trim().slice(0, 60)
    if (!q) return []
    const like = q.replace(/[\\%_]/g, m => `\\${m}`)
    const rows = this.db
      .prepare(
        `select program from programs where closed = 0 and (program = @q or name like @start escape '\\' or name like @any escape '\\' ${/^[1-9A-HJ-NP-Za-km-z]{3,}$/.test(q) ? "or program glob @prefix" : ''})
         order by program = @q desc, (name like @start escape '\\') desc, used desc limit @limit`,
      )
      .all({ q, start: `${like}%`, any: `%${like}%`, prefix: `${q}*`, limit }) as { program: string }[]
    return rows.map(r => this.label(r.program))
  }

  status(): EngineStatus {
    const n = (sql: string, ...a: unknown[]) => (this.db.prepare(sql).get(...a) as { n: number }).n
    const e = this.engine
    const t = now()
    const u = e.store.usage()
    const lag = (this.db.prepare("select seen - time d from events where kind = 'change' and live = 1 and time_exact = 1 order by id desc limit 100").all() as { d: number }[]).map(r => Math.max(0, r.d))
    const fresh = (seconds: number) => (e.watcher.currentSlot() ? n('select count(*) n from programs where closed = 0 and slot > ?', e.watcher.currentSlot() - Math.floor((seconds * 1000) / e.watcher.slotMs)) : 0)
    const ask = (name: string, key: string, every: number) => ({ name, every, last: e.watcher.answered[key] ?? null, ok: (e.watcher.answered[key] ?? BOOTED) > t - Math.max(120, every * 4) })
    const questions = [ask('New versions', 'news', 15), ask('Open uploads', 'uploads', 20), ask('Keys and closed apps', 'all', 600), ask('Which apps people use', 'usage', 30), ask('Settings of apps', 'settings', 60), ask('Public source records', 'sources', 3600)]
    return {
      ok: questions.slice(0, 2).every(q => q.ok),
      startedAt: Number(getMeta(this.db, 'started_at')) || null,
      slot: e.watcher.currentSlot(),
      apps: n('select count(*) n from programs where closed = 0'),
      appsWithNames: n('select count(*) n from programs where closed = 0 and name is not null'),
      changes: { day: n("select count(*) n from events where kind = 'change' and time > ?", t - 86400), week: n("select count(*) n from events where kind = 'change' and time > ?", t - 7 * 86400), total: n("select count(*) n from events where kind = 'change'") },
      freshCode: { day: fresh(86_400), week: fresh(7 * 86_400) },
      compared: n('select count(*) n from comparisons'),
      settings: { ...e.settings.count(), changes: n("select count(*) n from events where kind = 'settings'") },
      openUploads: n('select count(*) n from uploads where gone = 0'),
      versions: { count: u.versions, files: u.files, bytes: u.raw, stored: u.stored },
      blocksRead: Number(getMeta(this.db, 'blocks_read') ?? 0),
      transactionsRead: Number(getMeta(this.db, 'transactions_read') ?? 0),
      noticeSeconds: median(lag),
      questions,
      nodes: e.node.stats.filter(s => !s.backup || s.calls > 0).map(s => ({ host: s.backup ? 'backup node' : s.host, ok: s.lastOk !== null && Date.now() - s.lastOk < 5 * 60_000 && (s.behind ?? 0) < FAR_BEHIND, lastOk: s.lastOk ? Math.floor(s.lastOk / 1000) : null, calls: s.calls, failures: s.failures, behind: s.behind })),
      queue: e.jobs.count(),
      disk: { used: used(e.config.dataDir), packed: n('select count(*) n from packed') },
      explanations: { rules: n('select count(*) n from explanations where model is null'), model: n('select count(*) n from explanations where model is not null') },
    }
  }
}

/** A question that was not asked yet since this process started has not failed. */
const BOOTED = now()
/** Slots. More than a minute, so its answers are old news. */
const FAR_BEHIND = 300

export function median(list: number[]): number | null {
  if (!list.length) return null
  const s = [...list].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]!
}
