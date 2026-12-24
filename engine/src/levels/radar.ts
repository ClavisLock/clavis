import type { AppLabel, KeyWatch, KeyWatchItem, RadarItem, TeamRadar } from '@clavis/core'
import { fromBase64 } from '@clavis/core'
import type { SolanaNode } from '../chain/node.ts'
import { type Db, now } from '../db.ts'
import { type Holder, holderText, readTeamWallet } from '../holders.ts'
import type { Jobs } from '../jobs.ts'
import type { View } from '../view.ts'
import type { EventRow } from '../watch.ts'

const DAY = 86_400
/** The public pages show the same a day later. */
export const DELAY = DAY
/** Calls an app needs in the blocks that were read before its key counts as a known team. */
const USED = 3
/** An app is new for this long. A key that gets an old app is on the key watch, not on the radar. */
const YOUNG = 7 * DAY
/** Below this likeness an upload is not a new version of an app its key holds. */
const UNLIKE = 0.25
/** Older news is not on the radar any more. */
const SHOWN = 60 * DAY

type Team = Extract<Holder, { kind: 'team' }>
interface RuleRow {
  id: number
  authority: string
  time: number
  before: string
  after: string
  people: number
}

/**
 * New apps from teams people know, before anybody announces them, and moves of the keys that can change apps.
 * A key is known when it holds an app that has a public name and is used. What a new app does is not judged here.
 */
export class Radar {
  private kept: { at: number; keys: Map<string, string[]> } | null = null
  onRules: (id: number) => void = () => {}
  constructor(private readonly db: Db, private readonly node: SolanaNode, private readonly jobs: Jobs, private readonly view: View) {}

  /** Keys of known teams, with the named and used apps each one holds. */
  known(): Map<string, string[]> {
    if (this.kept && Date.now() - this.kept.at < 30_000) return this.kept.keys
    const rows = this.db.prepare("select authority, program from programs where closed = 0 and authority is not null and name is not null and (used >= ? or (used > 0 and name_source = 'list')) order by used desc").all(USED) as { authority: string; program: string }[]
    const keys = new Map<string, string[]>()
    for (const r of rows) keys.set(r.authority, [...(keys.get(r.authority) ?? []), r.program])
    this.kept = { at: Date.now(), keys }
    return keys
  }

  /** News from before there was a radar. Who signed is read once, behind everything else, for the last weeks. */
  catchUp() {
    // these came out of the history of an app, where the key is the one that signed the deploy
    this.db.prepare("update events set proven = 1 where kind = 'new' and proven is null and from_key = to_key").run()
    const keys = JSON.stringify([...this.known().keys()])
    const events = this.db.prepare("select id from events where kind in ('new', 'key') and proven is null and time > ? and to_key in (select value from json_each(?)) order by time desc limit 200").all(now() - 45 * DAY, keys) as { id: number }[]
    events.forEach((e, i) => this.jobs.add('keymove', String(e.id), 3, i))
    const uploads = this.db.prepare('select address from uploads where gone = 0 and match is null and likeness is null and first_seen > ? and authority in (select value from json_each(?)) order by first_seen desc limit 100').all(now() - 30 * DAY, keys) as { address: string }[]
    uploads.forEach((u, i) => this.jobs.add('upload', u.address, 3, i * 5))
  }

  /** Something new came from the watcher. Work for keys of known teams goes ahead of other new apps. */
  noticed(e: EventRow) {
    if (!e.to_key || !this.known().has(e.to_key)) return
    if (e.kind === 'new') this.jobs.add('event', String(e.id), 1)
    else if (e.kind === 'key') this.jobs.add('keymove', String(e.id), 1, 5)
  }

  /** Whether one event belongs on the radar, and how sure it is. */
  kindOf(e: EventRow): 'launch' | 'handed' | null {
    if (!e.to_key || e.proven === null) return null
    const mine = this.known().get(e.to_key)
    if (!mine?.some(p => p !== e.program)) return null
    if (e.kind === 'new') return e.proven ? 'launch' : 'handed'
    const app = this.db.prepare('select first_seen from programs where program = ?').get(e.program) as { first_seen: number } | undefined
    const born = (this.db.prepare("select time from events where program = ? and kind = 'new'").get(e.program) as { time: number } | undefined)?.time ?? app?.first_seen ?? 0
    if (e.kind !== 'key' || e.time - born > YOUNG) return null
    return e.proven ? 'launch' : 'handed'
  }

  radar(all: boolean, limit = 40): TeamRadar {
    const until = all ? now() + 60 : now() - DELAY
    const keys = this.known()
    const items: RadarItem[] = []
    const rows = this.db.prepare("select * from events where kind in ('new', 'key') and proven is not null and time > ? and time <= ? and to_key in (select value from json_each(?)) order by time desc, id desc limit 1500").all(now() - SHOWN, until, JSON.stringify([...keys.keys()])) as EventRow[]
    const open = new Map<string, RadarItem>()
    for (const e of rows) {
      const kind = this.kindOf(e)
      if (!kind) continue
      const group = open.get(`${e.to_key} ${kind}`)
      const one = { app: this.view.label(e.program), time: e.time, signature: e.signature }
      if (group && group.time - e.time < DAY) {
        if (group.apps.some(a => a.app.program === e.program)) continue
        group.count++
        if (group.apps.length < 12) group.apps.push(one)
        continue
      }
      if (items.length >= limit) break
      const item: RadarItem = { id: `e${e.id}`, kind, time: e.time, key: this.view.holder(e.to_key), known: this.names(e.to_key!, e.program), apps: [one], count: 1, upload: null }
      open.set(`${e.to_key} ${kind}`, item)
      items.push(item)
    }
    items.push(...this.code(until, limit))
    items.sort((a, b) => b.time - a.time)
    return { delay: all ? 0 : DELAY, keys: keys.size, items: items.slice(0, limit) }
  }

  /** Code that waits with a known key and looks like none of the apps it holds: maybe the next one. */
  private code(until: number, limit: number): RadarItem[] {
    const rows = this.db
      .prepare(
        `select * from uploads where gone = 0 and match is null and likeness is not null and likeness < ${UNLIKE} and size > 4096 and first_seen > ? and first_seen <= ? and authority in (select value from json_each(?))
         and (select count(*) from programs p where p.authority = uploads.authority and p.closed = 0) <= 12 order by first_seen desc limit ?`,
      )
      .all(now() - 30 * DAY, until, JSON.stringify([...this.known().keys()]), limit) as { address: string; authority: string; first_seen: number }[]
    const seen = new Set<string>()
    return rows.flatMap(u => {
      if (seen.has(u.authority)) return []
      seen.add(u.authority)
      return [{ id: `u${u.address}`, kind: 'code' as const, time: u.first_seen, key: this.view.holder(u.authority), known: this.names(u.authority), apps: [], count: rows.filter(r => r.authority === u.authority).length, upload: this.view.openUpload(u.address) }]
    })
  }

  private names = (key: string, but?: string): AppLabel[] => (this.known().get(key) ?? []).filter(p => p !== but).slice(0, 4).map(p => this.view.label(p))

  // ---- keys ----

  /** Key moves of apps people use or know by name, and team wallets that changed their rules. */
  keys(all: boolean, limit = 40): KeyWatch {
    const until = all ? now() + 60 : now() - DELAY
    const events = this.db
      .prepare("select e.* from events e join programs p on p.program = e.program where e.kind in ('key', 'frozen') and e.time > 0 and (p.used > 0 or p.name is not null) order by e.time desc, e.id desc limit ?")
      .all(limit * 4) as EventRow[]
    const items: KeyWatchItem[] = []
    const groups = new Map<string, KeyWatchItem>()
    for (const e of events) {
      // one team that moves the keys of thirty apps in an hour is one piece of news
      const g = groups.get(`${e.kind} ${e.from_key} ${e.to_key}`)
      if (g && g.time - e.time < DAY) {
        g.count++
        if (g.apps.length < 12 && !g.apps.some(a => a.program === e.program)) g.apps.push(this.view.label(e.program))
        continue
      }
      const item: KeyWatchItem = { id: `e${e.id}`, kind: e.kind === 'frozen' ? 'removed' : 'moved', time: e.time, from: e.from_key ? this.view.holder(e.from_key) : null, to: this.view.holder(e.to_key), people: false, apps: [this.view.label(e.program)], count: 1, event: e.id }
      groups.set(`${e.kind} ${e.from_key} ${e.to_key}`, item)
      items.push(item)
    }
    for (const r of this.db.prepare('select * from rule_changes where time <= ? order by time desc, id desc limit ?').all(until, limit) as RuleRow[]) items.push(this.ruleItem(r))
    items.sort((a, b) => b.time - a.time)
    return { delay: all ? 0 : DELAY, teams: (this.db.prepare('select count(*) n from rules').get() as { n: number }).n, items: items.slice(0, limit) }
  }

  private ruleItem(r: RuleRow): KeyWatchItem {
    const apps = this.db.prepare('select program from programs where authority = ? and closed = 0 order by used desc, name is null, slot desc').all(r.authority) as { program: string }[]
    const side = (text: string) => {
      const h = JSON.parse(text) as Team
      return { ...h, text: holderText(h) }
    }
    return { id: `r${r.id}`, kind: 'rules', time: r.time, from: side(r.before), to: side(r.after), people: r.people === 1, apps: apps.slice(0, 6).map(a => this.view.label(a.program)), count: apps.length, event: null }
  }
  rule(id: number): { item: KeyWatchItem; programs: string[] } | null {
    const r = this.db.prepare('select * from rule_changes where id = ?').get(id) as RuleRow | undefined
    if (!r) return null
    return { item: this.ruleItem(r), programs: (this.db.prepare('select program from programs where authority = ? and closed = 0').all(r.authority) as { program: string }[]).map(p => p.program) }
  }

  /** Reads the rules of every team wallet that holds an app people use or know, a hundred in one question, and writes down what changed. */
  async readRules(): Promise<number> {
    const rows = this.db.prepare("select h.authority, h.body from holders h where h.kind = 'team' and exists (select 1 from programs p where p.authority = h.authority and p.closed = 0 and (p.used > 0 or p.name is not null))").all() as { authority: string; body: string }[]
    const teams = rows.map(r => JSON.parse(r.body) as Team).filter(t => t.wallet)
    let changed = 0
    for (let i = 0; i < teams.length; i += 100) {
      const part = teams.slice(i, i + 100)
      const r = await this.node.call<{ value: ({ data: [string, string]; owner: string } | null)[] }>('getMultipleAccounts', [part.map(t => t.wallet), { encoding: 'base64', commitment: 'finalized' }], 2)
      part.forEach((t, n) => {
        const a = r.value[n]
        const rules = a && readTeamWallet(fromBase64(a.data[0]), t.service.endsWith('v3') ? 'v3' : 'v4')
        if (rules && this.takeRules(t, rules)) changed++
      })
    }
    return changed
  }

  private takeRules(t: Team, r: { needed: number; members: number; delaySeconds: number; people: string }): boolean {
    const at = now()
    const old = this.db.prepare('select body, people from rules where authority = ?').get(t.address) as { body: string; people: string } | undefined
    const fresh: Team = { ...t, needed: r.needed, members: r.members, delaySeconds: r.delaySeconds }
    const before = old ? (JSON.parse(old.body) as Team) : t
    const numbers = before.needed !== fresh.needed || before.members !== fresh.members || before.delaySeconds !== fresh.delaySeconds
    const people = !!old && old.people !== '' && r.people !== '' && old.people !== r.people
    this.db.prepare('insert or replace into rules (authority, body, people, checked_at) values (?, ?, ?, ?)').run(t.address, JSON.stringify(fresh), r.people || (old?.people ?? ''), at)
    if (numbers) this.db.prepare('update holders set body = ?, checked_at = ? where authority = ?').run(JSON.stringify(fresh), at, t.address)
    // the first look only writes down how things are
    if (!old || (!numbers && !people)) return false
    const id = this.db.prepare('insert into rule_changes (authority, time, before, after, people) values (?, ?, ?, ?, ?)').run(t.address, at, JSON.stringify(before), JSON.stringify(fresh), people ? 1 : 0).lastInsertRowid
    this.onRules(Number(id))
    return true
  }
}
