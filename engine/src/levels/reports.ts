import type { FeedEvent, ReportHead, WeeklyReport } from '@clavis/core'
import { type Db, now } from '../db.ts'
import type { View } from '../view.ts'
import type { EventRow } from '../watch.ts'
import type { Members } from './members.ts'
import { KEYSTONE, LATCH } from './table.ts'
import type { Tests } from './tests.ts'
import type { Wallets } from './wallets.ts'

export const WEEK = 7 * 86_400
const KEEP = 12

/** Weekly reports, written from what is already in the database. They cost no question to any node. */
export class Reports {
  onReport: (member: string, id: number) => void = () => {}
  constructor(private readonly db: Db, private readonly view: View, private readonly members: Members, private readonly wallets: Wallets, private readonly tests: Tests) {}

  /** Called often: writes the reports that are due. The first one comes as soon as the wallet was read. */
  plan() {
    const t = now()
    const due = this.db
      .prepare(`select m.wallet from members m join tracked k on k.wallet = m.wallet where m.level >= ${LATCH} and k.read_at is not null and (m.report_at is null or m.report_at <= ?) limit 20`)
      .all(t - WEEK) as { wallet: string }[]
    const read = this.db.prepare('select read_at from tracked where wallet = ?')
    for (const m of due) {
      // the first look at every wallet on the list has to be over
      const list = this.wallets.list(m.wallet).filter(w => w.active)
      if (list.every(w => (read.get(w.wallet) as { read_at: number | null } | undefined)?.read_at)) this.week(m.wallet)
    }
    const focus = this.db.prepare(`select wallet, focus from members where level >= ${KEYSTONE} and focus is not null`).all() as { wallet: string; focus: string }[]
    for (const m of focus) {
      const test = this.db.prepare("select id, done_at from deep where program = ? and kind = 'week' and done_at is not null order by done_at desc limit 1").get(m.focus) as { id: number; done_at: number } | undefined
      const last = this.db.prepare("select made_at from reports where member = ? and kind = 'app' and program = ? order by made_at desc limit 1").get(m.wallet, m.focus) as { made_at: number } | undefined
      if (test && (!last || last.made_at < test.done_at)) this.app(m.wallet, m.focus)
    }
  }

  private events(programs: string[], from: number, to: number): FeedEvent[] {
    const rows = this.db.prepare("select * from events where program in (select value from json_each(?)) and time > ? and time <= ? and kind <> 'new' order by time desc limit 300").all(JSON.stringify(programs), from, to) as EventRow[]
    return rows.map(e => this.view.event(e))
  }

  week(member: string): number | null {
    const to = now()
    const from = to - WEEK
    // the apps of the wallet itself, and of the wallets it watches
    const used = new Map<string, number>()
    for (const w of new Set([member, ...this.wallets.list(member).filter(x => x.active).map(x => x.wallet)])) for (const a of this.wallets.apps(w)) used.set(a.program, (used.get(a.program) ?? 0) + a.times)
    const programs = [...used.keys()]
    // nothing to report on yet. It is looked at again until the wallet used an app.
    if (!programs.length) return null
    const events = this.events(programs, from, to)
    const apps = programs
      .map(p => {
        const s = this.view.summary(p)
        return { app: this.view.label(p), times: used.get(p)!, key: s.key!, deployedAt: s.deployedAt, openUploads: s.openUploads, changes: events.filter(e => e.app.program === p && e.kind === 'change') }
      })
      .filter(a => a.key)
      .sort((a, b) => b.changes.length - a.changes.length || Number(b.key.kind !== 'nobody') - Number(a.key.kind !== 'nobody') || b.times - a.times)
    const changed = apps.filter(a => a.changes.length).length
    const numbers = { apps: apps.length, changeable: apps.filter(a => a.key.kind !== 'nobody').length, changed, keys: events.filter(e => e.kind === 'key' || e.kind === 'frozen').length, uploads: apps.reduce((n, a) => n + a.openUploads, 0), fixed: apps.filter(a => a.key.kind === 'nobody').length }
    const headline = changed ? `${changed} of ${apps.length} apps got new code` : apps.length === 1 ? 'The app you used did not change' : `None of the ${apps.length} apps changed`
    const id = this.save(member, 'week', null, from, to, { headline, apps, deep: [], events: events.filter(e => e.kind !== 'change'), numbers })
    this.db.prepare('update members set report_at = ? where wallet = ?').run(to, member)
    return id
  }

  private app(member: string, program: string) {
    const to = now()
    const from = to - WEEK
    const events = this.events([program], from, to)
    const s = this.view.summary(program)
    const changes = events.filter(e => e.kind === 'change')
    const deep = this.tests.deepOf(this.view, [program], 6).filter(d => d.at > from)
    const last = deep.find(d => d.kind === 'week')
    const headline = last ? (last.base ? `${last.ran} of ${last.tried} fresh transactions run on the code that is live` : `${last.same} of ${last.ran} fresh transactions gave the same on old and new code`) : 'The week of one app'
    this.save(member, 'app', program, from, to, {
      headline, deep, events: events.filter(e => e.kind !== 'change'),
      apps: s.key ? [{ app: this.view.label(program), times: s.calls, key: s.key, deployedAt: s.deployedAt, openUploads: s.openUploads, changes }] : [],
      numbers: { apps: 1, changeable: s.key?.kind === 'nobody' ? 0 : 1, changed: changes.length ? 1 : 0, keys: events.filter(e => e.kind === 'key' || e.kind === 'frozen').length, uploads: s.openUploads, fixed: s.key?.kind === 'nobody' ? 1 : 0 },
    })
  }

  private save(member: string, kind: 'week' | 'app', program: string | null, from: number, to: number, body: Omit<WeeklyReport, 'id' | 'kind' | 'app' | 'from' | 'to'>): number {
    const id = Number(this.db.prepare('insert into reports (member, kind, program, from_at, to_at, body, made_at) values (?, ?, ?, ?, ?, ?, ?)').run(member, kind, program, from, to, JSON.stringify(body), to).lastInsertRowid)
    this.db.prepare('delete from reports where member = ? and kind = ? and id not in (select id from reports where member = ? and kind = ? order by made_at desc, id desc limit ?)').run(member, kind, member, kind, KEEP)
    this.onReport(member, id)
    return id
  }

  list(member: string): ReportHead[] {
    return (this.db.prepare('select * from reports where member = ? order by made_at desc, id desc').all(member) as ReportRow[]).map(r => this.head(r))
  }
  /** Only with the wallet the report was written for. Somebody else's number answers the same as one that does not exist. */
  read(member: string, id: number): WeeklyReport | null {
    const r = this.db.prepare('select * from reports where id = ? and member = ?').get(id, member) as ReportRow | undefined
    return r ? { ...(JSON.parse(r.body) as WeeklyReport), ...this.head(r) } : null
  }
  private head = (r: ReportRow): ReportHead => ({ id: r.id, kind: r.kind, app: r.program ? this.view.label(r.program) : null, from: r.from_at, to: r.to_at, headline: (JSON.parse(r.body) as WeeklyReport).headline })
}
interface ReportRow {
  id: number
  kind: 'week' | 'app'
  program: string | null
  from_at: number
  to_at: number
  body: string
  made_at: number
}
