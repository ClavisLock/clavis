import { type AppLabel, type HolderCard, HOLDER_TOPICS, type HolderHome, type HolderTests, type HolderTopic, isAddress, LEVEL_NAMES, type LevelsInfo, type WatchedWallet, type WatchedWalletDetail } from '@clavis/core'
import { randomBytes } from 'node:crypto'
import type { Alerts, Note } from '../api/alerts.ts'
import { ApiError, Fairness } from '../api/http.ts'
import type { Engine } from '../app.ts'
import { now } from '../db.ts'
import { shortAddress } from '../holders.ts'
import { View } from '../view.ts'
import type { EventRow } from '../watch.ts'
import { type Member, Members, sweepWallets } from './members.ts'
import { wallName } from './names.ts'
import { Radar } from './radar.ts'
import { Reports } from './reports.ts'
import { BOLT, GATE, KEYSTONE, LATCH, type Rank } from './table.ts'
import { type TestDone, Tests } from './tests.ts'
import { Votes } from './votes.ts'
import { Wallets } from './wallets.ts'

const TITLE = ['', 'Latch', 'Bolt', 'Gate', 'Keystone'] as const
/** Wallets that wait while the level is lower are kept. More than this makes no sense at any level. */
const MOST_WALLETS = 20

/** What people who hold the token get on top. Every part runs on its own, from the balance to the last alert. */
export class Levels {
  readonly members: Members
  readonly wallets: Wallets
  readonly tests: Tests
  readonly votes: Votes
  readonly radar: Radar
  readonly reports: Reports
  readonly view: View
  /** Set by the API, which owns the ways to reach people. */
  alerts: Alerts | null = null
  /** Live messages for the stream of Keystone holders. */
  readonly listeners = new Set<(topic: 'radar' | 'keys', data: unknown) => void>()
  /** A new wallet costs a minute of reading. Enough for a person to try things, and it refills all the time. */
  private readonly adding = new Fairness(12, undefined, 60)
  private readonly changing = new Fairness(60)

  constructor(private readonly engine: Engine) {
    const { db, node, jobs, pipeline, config } = engine
    this.view = new View(engine)
    this.members = new Members(db, node, config)
    this.wallets = new Wallets(db, jobs, pipeline, pipeline.trials, this.members)
    this.tests = new Tests(db, jobs, pipeline, pipeline.trials, this.members, this.wallets)
    this.votes = new Votes(db, pipeline, this.members)
    this.radar = new Radar(db, node, jobs, this.view)
    this.reports = new Reports(db, this.view, this.members, this.wallets, this.tests)
    this.members.onLevel = (w, from, to) => this.levelMoved(w, from, to)
    this.wallets.onFirst = w => {
      this.readApps(w)
      this.reports.plan()
    }
    this.wallets.onApp = (_, p) => void pipeline.asked(p, true).catch(() => {})
    this.radar.onRules = id => this.rulesChanged(id)
    this.reports.onReport = (m, id) => this.reportReady(m, id)
    this.tests.onDone = d => this.tested(d)
  }

  get on() {
    return this.members.on
  }
  private get db() {
    return this.engine.db
  }

  /** The workers of the queue. Tests go one after another, together with the ones every change gets. */
  start() {
    const { jobs } = this.engine
    void jobs.work('wallet', w => this.wallets.read(w), { tries: 3 })
    void jobs.work('capture', k => this.wallets.capture(k), { tries: 2 })
    void jobs.work('test', k => this.tests.run(k), { tries: 2 })
    this.radar.catchUp()
    this.tests.resume()
  }
  /** What is due by the clock. Called every half minute. */
  async tick() {
    if (!this.on) return
    this.wallets.plan()
    this.tests.plan()
    this.reports.plan()
    await this.members.round()
    await this.votes.round()
  }

  // ---- things that happen ----

  /** Called with every event, when it is seen and when it is compared. */
  event(e: EventRow, stage: 'seen' | 'ready') {
    if (!this.on) return
    if (stage === 'seen') {
      this.radar.noticed(e)
      // the last swaps of these wallets are waiting for exactly this
      if (this.engine.pipeline.first.has(e.program)) this.engine.pipeline.raise(e.program, -1)
      else if (this.wallets.usersOf(e.program).size) this.engine.pipeline.raise(e.program, 0)
      if (e.kind === 'key' || e.kind === 'frozen') this.keyMoved(e)
    } else this.tests.live(e)
  }
  code(address: string, program: string | null) {
    if (!this.on) return
    this.tests.waiting(address, program)
    const item = program ? undefined : this.radar.radar(true).items.find(i => i.upload?.address === address)
    if (item) this.say('radar', item)
  }
  /** The transaction behind a new app or a moved key is known, so it is clear who signed. */
  details(e: EventRow) {
    if (!this.on) return
    const kind = this.radar.kindOf(e)
    // what is read late, after a pause or for the first time, is on the page and no longer news
    if (!kind || now() - e.time > 86_400) return
    const item = this.radar.radar(true).items.find(i => i.apps.some(a => a.app.program === e.program))
    if (!item) return
    this.say('radar', item)
    // Anybody can hand an app to a known key. That stays on the page and wakes nobody up.
    if (kind !== 'launch') return
    const team = names(item.known)
    const n = item.count
    this.tell(this.atLeast(GATE), 'radar', `radar:${item.id}:${n > 1 ? 'more' : 'one'}`, {
      title: n > 1 ? `More new apps from the key of ${team}` : `A new app from the key of ${team}`,
      text: `${item.apps[0]!.app.name ?? shortAddress(e.program)} was deployed with the key that also holds ${team}. New does not mean good, so look before you use it.`,
      path: `/apps/${e.program}`, data: item,
    })
  }

  private keyMoved(e: EventRow) {
    const item = this.radar.keys(true).items.find(i => i.apps.some(a => a.program === e.program) && i.kind !== 'rules')
    if (!item) return
    this.say('keys', item)
    const mine = this.tests.interested(e.program)
    const name = this.name(e.program)
    this.tell(this.atLeast(GATE).filter(w => mine.has(w)), 'keys', `key:${e.id}`, {
      title: e.kind === 'frozen' ? `Nobody can change ${name} any more` : `The upgrade key of ${name} moved`,
      text: e.kind === 'frozen' ? 'Its upgrade key was removed.' : `From: ${item.from?.text ?? 'not known'}. Now: ${item.to?.text ?? 'not known'}.`,
      path: `/apps/${e.program}`, data: item,
    })
  }
  private rulesChanged(id: number) {
    const r = this.radar.rule(id)
    if (!r) return
    this.say('keys', r.item)
    const mine = new Set(r.programs.flatMap(p => [...this.tests.interested(p)]))
    const { from, to, people, apps, count } = r.item
    this.tell(this.atLeast(GATE).filter(w => mine.has(w)), 'keys', `rules:${id}`, {
      title: `The team wallet of ${names(apps)} changed its rules`,
      text: `${people && from?.text === to?.text ? `Its people changed, still ${to?.text.charAt(0).toLowerCase()}${to?.text.slice(1)}` : `Before: ${from?.text}. Now: ${to?.text}`}. It can change ${count === 1 ? 'one app' : `${count} apps`}.`,
      path: '/radar#keys', data: r.item,
    })
  }
  private reportReady(member: string, id: number) {
    const r = this.reports.read(member, id)
    if (r) this.tell([member], 'reports', `report:${id}`, { title: r.kind === 'app' ? `Your weekly report on ${r.app ? this.name(r.app.program) : 'your app'}` : 'Your weekly report is ready', text: `${r.headline}.`, path: `/holder/reports/${id}`, data: { id, kind: r.kind, headline: r.headline, numbers: r.numbers } })
  }
  private tested(d: TestDone) {
    const name = this.name(d.program)
    const where = d.event ? `/changes/${d.event}` : '/holder/tests'
    const count = d.same === d.ran ? (d.ran === 1 ? 'It gave the same.' : `All ${d.ran} gave the same.`) : `${d.ran - d.same} of ${d.ran} did not give the same.`
    const note: Note =
      d.kind === 'swaps'
        ? { title: d.event ? `Your last swaps on the new code of ${name}` : `Your last swaps on code of ${name} that is not live yet`, text: `${count} See what was paid and received on both versions.`, path: '/holder/wallets', data: d }
        : d.kind === 'early'
          ? { title: `New code of ${name} was tested before it goes live`, text: d.ran ? `${d.ran} real transactions ran on both versions. ${count}` : 'None of the last transactions could be run again, so there is no result.', path: where, data: d }
          : { title: `The deep test of ${name} is done`, text: d.ran ? `${d.ran} real transactions ran on both versions. ${count}` : 'None of the last transactions could be run again, so there is no result.', path: '/holder/tests', data: d }
    for (const m of d.members) this.tell([m], 'tests', `test:${d.kind}:${d.program.slice(0, 16)}:${d.event ?? d.upload?.slice(0, 16) ?? ''}`, { ...note, data: { ...d, members: undefined } })
  }

  private name = (program: string) => this.view.label(program).name ?? shortAddress(program)
  private atLeast = (level: number) => (this.db.prepare('select wallet from members where level >= ?').all(level) as { wallet: string }[]).map(r => r.wallet)
  private tell(members: string[], topic: HolderTopic, key: string, note: Note) {
    if (members.length) this.alerts?.tell(members, topic, key, note)
  }
  private say(topic: 'radar' | 'keys', data: unknown) {
    for (const l of this.listeners) l(topic, data)
  }

  private levelMoved(wallet: string, from: Rank, to: Rank) {
    if (to >= BOLT && !this.db.prepare('select 1 from watched where member = ?').get(wallet)) this.db.prepare('insert or ignore into watched (member, wallet, added_at) values (?, ?, ?)').run(wallet, wallet, now())
    // it was only read for a report before, without its swaps
    if (to >= BOLT && from < BOLT && !this.db.prepare('select 1 from swaps where wallet = ?').get(wallet)) this.wallets.restart(wallet)
    this.wallets.plan()
  }
  /** Bolt: the apps of a watched wallet are read before others. */
  private readApps(wallet: string) {
    const watched = this.wallets.tracked().get(wallet)
    if (!watched?.watched) return
    for (const a of this.wallets.apps(wallet).slice(0, 40)) void this.engine.pipeline.asked(a.program, true).catch(() => {})
  }

  // ---- what people see ----

  info(): LevelsInfo {
    return { on: this.on, site: this.members.site, levels: this.members.table, round: this.votes.shown(this.view), nextRound: this.votes.next(), wall: this.wall(), tested: this.on ? this.view.tested(6) : [] }
  }

  wall() {
    return (this.db.prepare(`select name, card, since from members where level >= ${KEYSTONE} and name is not null order by since, wallet limit 200`).all() as { name: string; card: string | null; since: number }[]).map(r => ({ name: r.name, card: r.card, since: r.since }))
  }

  card(id: string): HolderCard | null {
    const m = /^[A-Za-z0-9_-]{12}$/.test(id) ? (this.db.prepare('select * from members where card = ?').get(id) as Member | undefined) : undefined
    return m ? this.cardOf(m) : null
  }
  private cardOf(m: Member): HolderCard | null {
    if (!m.card || !m.level) return null
    return { id: m.card, level: LEVEL_NAMES[m.level - 1]!, title: TITLE[m.level], name: m.level >= KEYSTONE ? m.name : null, since: m.since ?? m.created_at }
  }

  private member(wallet: string): Member {
    const m = this.members.get(wallet)
    if (!m) throw new ApiError(401, 'signed-out', 'Sign in again.')
    return m
  }
  /** The member, when the level is high enough for what was asked. */
  private need(wallet: string, level: Rank, what: string): Member {
    const m = this.member(wallet)
    if (m.level < level) throw new ApiError(403, 'level', `${what} with the level ${TITLE[level]}, from ${this.members.amounts[level - 1]!.toLocaleString('en-US')} $CLAVIS.`)
    return m
  }
  private slow(wallet: string, by: Fairness, cost = 1) {
    const wait = by.take(wallet, cost)
    if (wait) throw new ApiError(429, 'slow-down', wait > 90 ? `One moment. The next change fits in ${Math.ceil(wait / 60)} minutes.` : `One moment. The next change fits in ${wait} seconds.`)
  }

  home(wallet: string, until: number): HolderHome {
    const m = this.member(wallet)
    const row = m.level ? this.members.table[m.level - 1]! : null
    const next = this.members.table[m.level]
    const unit = 10n ** BigInt(m.decimals)
    const held = BigInt(m.held)
    const list = this.wallets.list(wallet)
    const alone = m.level === LATCH ? [{ wallet, label: null, own: true, active: false }] : []
    return {
      wallet, until, level: row?.level ?? null, title: row?.title ?? null, held: (held / unit).toString(), checkedAt: m.checked_at || null,
      next: next ? { level: next.level, title: next.title, amount: next.amount, missing: ((BigInt(next.amount) * unit - held + unit - 1n) / unit).toString() } : null,
      room: row?.room ?? 1, card: this.cardOf(m), name: m.name, vote: m.vote ? { app: this.view.label(m.vote), at: m.voted_at ?? 0, weight: row?.votes ?? 0 } : null,
      picks: this.picks(wallet), focus: m.focus ? this.view.label(m.focus) : null, wallets: [...list, ...alone].map(w => this.watched(w)), alerts: this.alerts?.ofMember(wallet) ?? [], reports: this.reports.list(wallet),
      limits: { wallets: row?.wallets ?? 0, picks: row?.picks ?? 0 },
    }
  }
  private picks = (wallet: string): AppLabel[] => (this.db.prepare('select program from picks where member = ? order by added_at, rowid').all(wallet) as { program: string }[]).map(p => this.view.label(p.program))

  private watched(w: { wallet: string; label: string | null; own: boolean; active: boolean }): WatchedWallet {
    const t = this.db.prepare('select read_at, waiting from tracked where wallet = ?').get(w.wallet) as { read_at: number | null; waiting: number } | undefined
    const n = this.db
      .prepare(
        `select count(*) apps, coalesce(sum(p.authority is not null), 0) changeable, coalesce(sum(exists (select 1 from events e where e.program = p.program and e.kind = 'change' and e.time > @week)), 0) changed
         from tracked_apps t join programs p on p.program = t.program where t.wallet = @wallet`,
      )
      .get({ wallet: w.wallet, week: now() - 7 * 86_400 }) as { apps: number; changeable: number; changed: number }
    return { address: w.wallet, label: w.label, own: w.own, active: w.active, readAt: t?.read_at ?? null, reading: !t || t.read_at === null || t.waiting > 0, apps: n.apps, changeable: n.changeable, changedWeek: n.changed }
  }

  wallet(member: string, address: string): WatchedWalletDetail {
    const m = this.member(member)
    const w = this.wallets.list(member).find(x => x.wallet === address) ?? (address === member && m.level >= LATCH ? { wallet: member, label: null, own: true, active: false } : undefined)
    if (!w) throw new ApiError(404, 'not-found', 'This wallet is not on your list.')
    return {
      ...this.watched(w),
      used: this.wallets.apps(address).slice(0, 60).map(a => ({ app: this.view.summary(a.program), times: a.times, last: a.last_at })),
      swaps: w.active ? this.tests.swaps(this.view, address, m.level) : [],
    }
  }

  testsOf(wallet: string): HolderTests {
    const m = this.member(wallet)
    const programs = [...this.db.prepare('select program from picks where member = ?').all(wallet) as { program: string }[]].map(p => p.program)
    if (m.focus) programs.push(m.focus)
    const known = this.radar.known()
    return {
      early: m.level >= GATE ? this.tests.early(this.view) : [],
      open: m.level >= GATE ? this.view.uploads({ used: true, limit: 60 }).filter(u => !u.app && u.key && 'address' in u.key && known.has(u.key.address)).slice(0, 8) : [],
      deep: m.level >= GATE ? this.tests.deepOf(this.view, programs) : [],
      waiting: (this.db.prepare("select count(*) n from jobs where kind = 'test'").get() as { n: number }).n,
    }
  }

  // ---- what people set ----

  private app(program: unknown): string {
    if (!isAddress(program) || !this.db.prepare('select 1 from programs where program = ? and closed = 0').get(program)) throw new ApiError(400, 'bad-app', 'That is not an app with an upgrade loader on Solana.')
    return program
  }

  vote(wallet: string, input: any) {
    this.need(wallet, LATCH, 'A vote comes')
    this.slow(wallet, this.changing)
    const app = input?.program === null ? null : this.app(input?.program)
    this.db.prepare('update members set vote = ?, voted_at = ? where wallet = ?').run(app, app ? now() : null, wallet)
  }

  setCard(wallet: string, on: boolean) {
    const m = on ? this.need(wallet, LATCH, 'A card comes') : this.member(wallet)
    this.slow(wallet, this.changing)
    if (on && m.card) return
    this.db.prepare('update members set card = ? where wallet = ?').run(on ? randomBytes(9).toString('base64url') : null, wallet)
  }

  setName(wallet: string, input: any) {
    this.slow(wallet, this.changing)
    if (input?.name === null) return void this.db.prepare('update members set name = null, name_key = null where wallet = ?').run(wallet)
    this.need(wallet, KEYSTONE, 'A name on the wall comes')
    const { name, key } = wallName(this.db, input?.name)
    const other = this.db.prepare('select wallet from members where name_key = ?').get(key) as { wallet: string } | undefined
    if (other && other.wallet !== wallet) throw new ApiError(409, 'taken', 'That name is taken. Choose another one.')
    this.db.prepare('update members set name = ?, name_key = ? where wallet = ?').run(name, key, wallet)
  }

  addWallet(wallet: string, input: any) {
    this.need(wallet, BOLT, 'The wallet watch comes')
    const address = input?.address
    if (!isAddress(address)) throw new ApiError(400, 'bad-address', 'That is not a Solana address.')
    const label = input?.label === undefined || input.label === null || input.label === '' ? null : String(input.label).replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 24) || null
    const list = this.wallets.list(wallet)
    const old = list.find(w => w.wallet === address)
    if (old) {
      this.slow(wallet, this.changing)
      return void this.db.prepare('update watched set label = ? where member = ? and wallet = ?').run(label, wallet, address)
    }
    if (this.db.prepare('select 1 from programs where program = ? or pda = ?').get(address, address)) throw new ApiError(400, 'is-app', 'That is the address of an app. Paste the address of a wallet.')
    const room = this.members.table[this.members.rank(wallet) - 1]!.wallets
    if (list.length >= Math.min(room, MOST_WALLETS)) throw new ApiError(403, 'full', `Your level watches ${room === 1 ? 'one wallet' : `${room} wallets`}. Take one off the list first.`)
    this.slow(wallet, this.adding)
    this.db.prepare('insert into watched (member, wallet, label, added_at) values (?, ?, ?, ?)').run(wallet, address, label, now())
    if (address === wallet) this.wallets.restart(address)
    else this.wallets.soon(address)
  }
  removeWallet(wallet: string, address: string) {
    this.member(wallet)
    this.db.prepare('delete from watched where member = ? and wallet = ?').run(wallet, address)
    sweepWallets(this.db)
  }

  setPicks(wallet: string, input: any) {
    const m = this.need(wallet, GATE, 'Deep tests come')
    this.slow(wallet, this.changing)
    const room = this.members.table[m.level - 1]!.picks
    const list = Array.isArray(input?.programs) ? [...new Set(input.programs as unknown[])] : null
    if (!list) throw new ApiError(400, 'no-apps', 'Send the list of apps you want.')
    if (list.length > room) throw new ApiError(400, 'too-many-apps', `You can pick ${room} apps.`)
    const programs = list.map(p => this.app(p))
    const before = new Set(this.picks(wallet).map(p => p.program))
    this.db.transaction(() => {
      this.db.prepare('delete from picks where member = ? and program not in (select value from json_each(?))').run(wallet, JSON.stringify(programs))
      for (const p of programs) this.db.prepare('insert or ignore into picks (member, program, added_at) values (?, ?, ?)').run(wallet, p, now())
    })()
    for (const p of programs) if (!before.has(p)) this.tests.picked(p, m.level)
  }

  setFocus(wallet: string, input: any) {
    this.slow(wallet, this.changing)
    if (input?.program === null) return void this.db.prepare('update members set focus = null, focus_at = null where wallet = ?').run(wallet)
    this.need(wallet, KEYSTONE, 'An app under constant tests comes')
    this.db.prepare('update members set focus = ?, focus_at = ? where wallet = ?').run(this.app(input?.program), now(), wallet)
    this.tests.plan()
  }

  /** The topics somebody can be told about, by level. */
  topics(wallet: string, wanted: unknown): HolderTopic[] {
    const level = this.need(wallet, LATCH, 'Alerts for holders come').level
    const open = HOLDER_TOPICS.filter(t => t === 'reports' || (level >= BOLT && (t === 'wallet' || t === 'tests')) || level >= GATE)
    if (wanted === undefined) return open
    if (!Array.isArray(wanted) || !wanted.every(t => HOLDER_TOPICS.includes(t))) throw new ApiError(400, 'bad-topic', `Topics are ${HOLDER_TOPICS.join(', ')}.`)
    return HOLDER_TOPICS.filter(t => wanted.includes(t))
  }
}

const names = (list: AppLabel[]): string => {
  const n = [...new Set(list.map(a => a.name ?? shortAddress(a.program)))]
  return n.length > 1 ? `${n[0]} and ${n.length === 2 ? n[1] : `${n.length - 1} more`}` : (n[0] ?? 'a known team')
}
