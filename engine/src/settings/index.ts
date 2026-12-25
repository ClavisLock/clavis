import { type AppSettings, base58encode, compareSettings, fromBase64, fromHex, readSpans, type SettingChange, settingLabel, settingText, type SettingsMap, settingValue, tagOf } from '@clavis/core'
import { keysOf, type NodeTransaction, writableAt } from '../chain/loader-tx.ts'
import type { SolanaNode } from '../chain/node.ts'
import { type Db, getMeta, now, setMeta } from '../db.ts'
import type { Jobs } from '../jobs.ts'
import { log, reason } from '../log.ts'
import { unpackIdl } from '../program/findings.ts'
import { packedInterface } from '../sources.ts'
import { samplesOf } from '../usage.ts'
import type { EventRow } from '../watch.ts'
import { canMove, type FoundType, isSmall, settingsTypes } from './layout.ts'

type Raw = { data: [string, string]; owner: string } | null
interface Row {
  address: string
  program: string
  type: string
  data: Buffer
  slot: number
  first_seen: number
  read_at: number
  gone: number
}

/** More accounts of one kind than this belong to people or pools, not to the app. */
const MOST = 40
/** A big number that changes this often in a day moves by itself, whatever its name says. */
const OFTEN = 3
/** A small one is a rate or a limit most of the time, so it takes more than that. */
const OFTEN_SMALL = 12
/** Goes up when the rules in layout.ts change. Every app is read again then, and what is no setting any more leaves the feed. */
const RULES = 2
/** More transactions than this in between, and nobody can say which one made the change. */
const CANDIDATES = 8
const DAY = 86_400
/** Apps whose settings are read every minute. The others are read every ten minutes. */
const FIRST = 150
const FRESH = DAY

/** Knows where apps keep their settings, reads them again and again, and says what changed. */
export class SettingsWatch {
  private turn = 0
  constructor(private readonly db: Db, private readonly node: SolanaNode, private readonly jobs: Jobs, private readonly onEvent: (e: EventRow) => void = () => {}) {}

  start() {
    this.renew()
    void this.jobs.work('settings', p => this.learn(p), { tries: 2, pauseMs: 500 })
    void this.jobs.work('settings-tx', k => this.trace(k), { tries: 4, pauseMs: 500 })
  }

  /** After the rules changed, all apps with settings are read again. */
  renew() {
    if (Number(getMeta(this.db, 'settings_rules') ?? 1) === RULES) return
    const rows = this.db.prepare("select program from settings_types where body <> '[]'").all() as { program: string }[]
    this.db.transaction(() => {
      this.db.prepare("update settings_types set read_at = 0 where body <> '[]'").run()
      for (const r of rows) this.jobs.add('settings', r.program, 2)
      setMeta(this.db, 'settings_rules', RULES)
    })()
  }

  /** Puts apps in line whose settings were never looked for, or whose interface may be another one by now. */
  plan(limit = 30) {
    const rows = this.db
      .prepare(
        `select p.program from programs p left join settings_types t on t.program = p.program
         where p.closed = 0 and p.used > 0 and (t.program is null or t.slot <> p.slot or t.read_at < ?) order by t.program is null desc, p.used desc limit ?`,
      )
      .all(now() - FRESH, limit) as { program: string }[]
    for (const r of rows) this.jobs.add('settings', r.program, 5)
  }

  private types(program: string): FoundType[] | null {
    const r = this.db.prepare('select body from settings_types where program = ?').get(program) as { body: string } | undefined
    return r ? (JSON.parse(r.body) as FoundType[]) : null
  }

  /** Reads the interface file of one app and looks for the accounts it names. */
  async learn(program: string) {
    const p = this.db.prepare('select slot from programs where program = ? and closed = 0').get(program) as { slot: number } | undefined
    if (!p) return
    const save = (types: FoundType[]) => this.db.prepare('insert into settings_types (program, body, read_at, slot) values (?, ?, ?, ?) on conflict (program) do update set body = excluded.body, read_at = excluded.read_at, slot = excluded.slot').run(program, JSON.stringify(types), now(), p.slot)
    const packed = await packedInterface(this.node, program, 2)
    const text = packed && unpackIdl(packed)
    let idl: unknown = null
    try {
      idl = text ? JSON.parse(text) : null
    } catch {
      /* no readable interface is no interface */
    }
    const moving = new Set((this.db.prepare('select field from settings_moving where program = ?').all(program) as { field: string }[]).map(r => r.field))
    const all = settingsTypes(idl, moving)
    // read for the first time under new rules: what was told and is no setting is taken back
    if (idl && (this.db.prepare('select read_at from settings_types where program = ?').get(program) as { read_at: number } | undefined)?.read_at === 0)
      this.strike(program, c => !!c.name && !all.find(t => t.name === c.of)?.fields.some(f => f.name === c.name))
    if (!all.length) {
      this.db.prepare('delete from settings_accounts where program = ?').run(program)
      return void save([])
    }
    const found = new Map<string, Set<string>>(all.map(t => [t.tag, new Set<string>()]))
    // accounts that real transactions of this app used
    const seen = new Set(samplesOf(this.db, program, 24).flatMap(t => [...t.transaction.message.accountKeys, ...(t.meta.loadedAddresses?.writable ?? []), ...(t.meta.loadedAddresses?.readonly ?? [])]))
    const list = [...seen].slice(0, 600)
    for (let i = 0; i < list.length; i += 100) {
      const part = list.slice(i, i + 100)
      const r = await this.node.call<{ value: Raw[] }>('getMultipleAccounts', [part, { encoding: 'base64', dataSlice: { offset: 0, length: 8 }, commitment: 'confirmed' }], 2)
      r.value.forEach((a, k) => a?.owner === program && found.get(tagOf(fromBase64(a.data[0])))?.add(part[k]!))
    }
    // and the others of the same kind, for kinds an app only has a few of
    const types: FoundType[] = []
    for (const t of all) {
      const mine = found.get(t.tag)!
      if (t.wide) {
        const rows = await this.node.call<{ pubkey: string }[]>('getProgramAccounts', [program, { encoding: 'base64', dataSlice: { offset: 0, length: 0 }, commitment: 'confirmed', filters: [{ memcmp: { offset: 0, bytes: base58encode(fromHex(t.tag)) } }] }], 2).catch(e => {
          log('info', 'settings accounts not listed', { program, type: t.name, why: reason(e) })
          return null
        })
        // no answer is not an empty answer: what is known stays
        if (!rows) for (const r of this.db.prepare('select address from settings_accounts where program = ? and type = ?').all(program, t.name) as { address: string }[]) mine.add(r.address)
        if (Array.isArray(rows)) for (const r of rows.slice(0, MOST + 1)) mine.add(r.pubkey)
        if (!mine.size || mine.size > MOST) continue
      } else if (mine.size !== 1 || seen.size < 40) continue
      types.push({ ...t, wide: true })
      if (types.length === 12) break
    }
    // another layout: what was read before cannot be held against it
    const before = new Map((this.types(program) ?? []).map(t => [t.name, JSON.stringify(t.spans)]))
    for (const t of types) if (before.has(t.name) && before.get(t.name) !== JSON.stringify(t.spans)) this.db.prepare("update settings_accounts set data = x'' where program = ? and type = ?").run(program, t.name)
    save(types)
    const keep = new Map(types.flatMap(t => [...found.get(t.tag)!].map(a => [a, t] as const)))
    for (const r of this.db.prepare('select address, type from settings_accounts where program = ?').all(program) as { address: string; type: string }[])
      if (keep.get(r.address)?.name !== r.type) this.db.prepare('delete from settings_accounts where address = ?').run(r.address)
    const list2 = [...keep.keys()]
    if (list2.length) await this.read(list2.map(address => ({ address, program })))
  }

  /** One round of reading. Apps people use most every time, the others every tenth. */
  async round() {
    const all = this.turn++ % 10 === 0
    const rows = this.db
      .prepare(`select a.address, a.program from settings_accounts a where a.gone = 0 ${all ? '' : 'and a.program in (select p.program from programs p where p.closed = 0 and p.program in (select program from settings_accounts) order by p.used desc limit ?)'} order by a.program`)
      .all(...(all ? [] : [FIRST])) as { address: string; program: string }[]
    await this.read(rows)
  }

  private async read(rows: { address: string; program: string }[]) {
    for (let i = 0; i < rows.length; i += 100) {
      const part = rows.slice(i, i + 100)
      const r = await this.node.call<{ context?: { slot: number }; value: Raw[] }>('getMultipleAccounts', [part.map(p => p.address), { encoding: 'base64', commitment: 'confirmed' }], 2)
      if (!Array.isArray(r?.value) || r.value.length !== part.length) throw new Error('the node sent no accounts')
      const slot = r.context?.slot ?? 0
      const news = new Map<string, SettingChange[]>()
      const since = new Map<string, number>()
      // asked for now and not before the node answered, because the layout may be a new one since
      const types = new Map<string, FoundType[]>()
      for (const p of part) if (!types.has(p.program)) types.set(p.program, this.types(p.program) ?? [])
      this.db.transaction(() => {
        part.forEach((p, k) => {
          const before = (this.db.prepare('select slot from settings_accounts where address = ?').get(p.address) as { slot: number } | undefined)?.slot ?? slot
          const c = this.take(p.program, p.address, types.get(p.program) ?? [], r.value[k] ?? null, slot)
          if (!c.length) return
          news.set(p.program, [...(news.get(p.program) ?? []), ...c])
          since.set(p.program, Math.min(since.get(p.program) ?? before, before))
        })
      })()
      for (const [program, changes] of news) this.tell(program, slot, changes, since.get(program)!)
    }
  }

  /** Holds one account against what it held before. Returns what is news. */
  private take(program: string, address: string, types: FoundType[], raw: Raw, slot: number): SettingChange[] {
    const old = this.db.prepare('select * from settings_accounts where address = ?').get(address) as Row | undefined
    // an answer from a node that is behind
    if (old && slot < old.slot) return []
    const bytes = raw?.owner === program ? fromBase64(raw.data[0]) : null
    const type = bytes && types.find(t => t.tag === tagOf(bytes))
    const spans = type ? readSpans(type, bytes!) : null
    if (!type || !spans) {
      // looked at again when the interface is read the next time
      if (old) this.db.prepare('update settings_accounts set gone = 1, slot = ?, read_at = ? where address = ?').run(slot, now(), address)
      return []
    }
    const put = () =>
      this.db
        .prepare('insert into settings_accounts (address, program, type, data, slot, first_seen, read_at) values (?, ?, ?, ?, ?, ?, ?) on conflict (address) do update set program = excluded.program, type = excluded.type, data = excluded.data, slot = excluded.slot, read_at = excluded.read_at, gone = 0')
        .run(address, program, type.name, Buffer.from(spans), slot, now(), now())
    if (!old || old.type !== type.name || old.program !== program || old.data.length !== spans.length) {
      put()
      return []
    }
    const changes = compareSettings(type, address, new Uint8Array(old.data), spans)
    put()
    return changes.filter(c => c.name && !this.restless(program, `${type.name}.${c.name}`, c))
  }

  /** Remembers the change. A number that changes all day long is no setting, and is left out from now on. */
  private restless(program: string, field: string, c: SettingChange): boolean {
    this.db.prepare('delete from settings_moves where time < ?').run(now() - DAY)
    this.db.prepare('insert into settings_moves (program, field, time) values (?, ?, ?)').run(program, field, now())
    const { n } = this.db.prepare('select count(*) n from settings_moves where program = ? and field = ?').get(program, field) as { n: number }
    // an address or a switch stays in every lock. After this many times in a day the feed has said enough about it.
    if (!canMove(c)) return n > OFTEN_SMALL
    if (n < (isSmall(c.type) ? OFTEN_SMALL : OFTEN)) return false
    if (this.db.prepare('insert or ignore into settings_moving (program, field) values (?, ?)').run(program, field).changes) {
      this.strike(program, x => `${x.of}.${x.name}` === field)
      this.jobs.add('settings', program, 1)
    }
    return true
  }

  /** Takes what turned out to be no setting out of what was already told. */
  private strike(program: string, wrong: (c: SettingChange) => boolean) {
    for (const e of this.db.prepare("select id from events where kind = 'settings' and program = ?").all(program) as { id: number }[]) {
      const all = this.changes(e.id)
      const left = all.filter(c => !wrong(c))
      if (left.length === all.length) continue
      if (left.length) this.db.prepare('update settings_changes set body = ? where event = ?').run(JSON.stringify(left), e.id)
      else {
        this.db.prepare('delete from settings_changes where event = ?').run(e.id)
        this.db.prepare('delete from events where id = ?').run(e.id)
      }
    }
  }

  private tell(program: string, slot: number, changes: SettingChange[], since: number) {
    const t = now()
    const r = this.db.prepare("insert or ignore into events (kind, program, slot, time, time_exact, seen, live) values ('settings', ?, ?, ?, 0, ?, 1)").run(program, slot, t, t)
    const e = this.db.prepare("select * from events where kind = 'settings' and program = ? and slot = ?").get(program, slot) as EventRow
    const before = r.changes ? [] : this.changes(e.id)
    this.db.prepare('insert into settings_changes (event, body) values (?, ?) on conflict (event) do update set body = excluded.body').run(e.id, JSON.stringify([...before, ...changes]))
    if (since < slot) this.jobs.add('settings-tx', `${e.id}.${since}`, 3, 5)
    if (r.changes) this.onEvent(e)
  }

  /** Looks for the transaction that made a change. Only when there is exactly one that can have done it, it is named. */
  async trace(key: string) {
    const [id, since] = key.split('.').map(Number) as [number, number]
    const e = this.db.prepare("select * from events where id = ? and kind = 'settings'").get(id) as EventRow | undefined
    if (!e || e.signature) return
    const accounts = [...new Set(this.changes(id).map(c => c.account))]
    const made = new Map<string, NodeTransaction>()
    for (const a of accounts) {
      const list = await this.node.call<{ signature: string; slot: number; err: unknown }[]>('getSignaturesForAddress', [a, { limit: 200, commitment: 'confirmed' }], 2)
      if (!Array.isArray(list)) throw new Error('the node sent no list')
      const inside = list.filter(s => !s.err && s.slot > since && s.slot <= e.slot)
      // an account every trade reads, or a list that does not reach back far enough
      if (inside.length > CANDIDATES || (list.length === 200 && list.at(-1)!.slot > since)) return
      let wrote = 0
      for (const s of inside) {
        const t = made.get(s.signature) ?? (await this.node.call<NodeTransaction | null>('getTransaction', [s.signature, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }], 2))
        if (!t) throw new Error('the node does not have the transaction yet')
        const keys = keysOf(t)
        if (!keys.includes(e.program) || !writableAt(t, keys.indexOf(a))) continue
        made.set(s.signature, t)
        wrote++
      }
      if (!wrote) throw new Error('no transaction found that wrote to the account')
    }
    if (made.size !== 1) return
    const [signature, t] = [...made][0]!
    this.db.prepare('update events set signature = ?, time = coalesce(?, time), time_exact = ? where id = ?').run(signature, t.blockTime, t.blockTime ? 1 : 0, id)
  }

  changes(event: number): SettingChange[] {
    const r = this.db.prepare('select body from settings_changes where event = ?').get(event) as { body: string } | undefined
    return r ? (JSON.parse(r.body) as SettingChange[]) : []
  }

  /** What the site and an approval need. Asks for the reading when nobody did so before. */
  of(program: string): AppSettings {
    const types = this.types(program)
    if (!types) {
      const known = this.db.prepare('select 1 from programs where program = ? and closed = 0').get(program)
      if (known) this.jobs.add('settings', program, 0)
      return { state: known ? 'reading' : 'none', types: [], accounts: [], since: null }
    }
    const rows = this.db.prepare('select * from settings_accounts where program = ? and gone = 0 order by first_seen, address limit 64').all(program) as Row[]
    const accounts = rows.flatMap(r => {
      const i = types.findIndex(t => t.name === r.type)
      const type = types[i]
      if (!type || r.data.length !== type.spans.reduce((n, [, l]) => n + l, 0)) return []
      const data = new Uint8Array(r.data)
      return [{ address: r.address, type: i, values: type.fields.map(f => settingValue(type, f, data)), readAt: r.read_at }]
    })
    return { state: accounts.length ? 'ready' : 'none', types: accounts.length ? types.map(({ wide: _, ...t }) => t) : [], accounts, since: rows[0]?.first_seen ?? null }
  }

  count(): { apps: number; accounts: number } {
    return this.db.prepare('select count(distinct program) apps, count(*) accounts from settings_accounts where gone = 0').get() as { apps: number; accounts: number }
  }
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const short = (a: string) => (a.length > 30 ? `${a.slice(0, 4)}...${a.slice(-4)}` : a)
const value = (c: SettingChange, v: string | null) => (c.type === 'pubkey' ? short(settingText(c, v)) : settingText(c, v))

/** One line and one or two sentences about changed settings, by fixed rules. */
export function settingsText(changes: SettingChange[]): { headline: string; summary: string } {
  const named = changes.filter(c => c.name)
  const line = (c: SettingChange) => `${settingLabel(c.name)} from ${value(c, c.from)} to ${value(c, c.to)}`
  if (!named.length) return { headline: 'Its settings changed', summary: 'Clavis has no name for the part that is different.' }
  const c = named[0]!
  const what = settingLabel(c.name)
  if (named.length === 1) {
    const headline = c.kind === 'admin' ? `The ${what} is another address now` : c.kind === 'price' ? `The ${what} was switched for another one` : c.type === 'bool' ? `${cap(what)} was turned ${c.to === 'true' ? 'on' : 'off'}` : `The ${what} went from ${value(c, c.from)} to ${value(c, c.to)}`
    return { headline, summary: `${c.kind === 'admin' || c.kind === 'price' ? `It was ${value(c, c.from)} and is ${value(c, c.to)}. ` : ''}The code of the app is the same.` }
  }
  const names = [...new Set(named.map(x => settingLabel(x.name)))]
  return { headline: names.length <= 2 ? `The ${names.join(' and the ')} changed` : `The ${names[0]} and ${named.length - 1} more settings changed`, summary: `${cap(named.slice(0, 3).map(line).join(', '))}. The code of the app is the same.` }
}
export type { SettingsMap }
