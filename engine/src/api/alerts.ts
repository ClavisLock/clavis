import type { FeedEvent, HolderAlert, HolderTopic } from '@clavis/core'
import { isAddress } from '@clavis/core'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import webpush from 'web-push'
import type { Config } from '../config.ts'
import { type Db, getMeta, now, setMeta } from '../db.ts'
import { log, reason } from '../log.ts'
import { ApiError } from './http.ts'
import { checkTarget, outsidePost, type Post, publicAddresses, TargetError } from './outside.ts'

/** Kinds somebody can be told about. `ready` comes after a change was compared and explained. */
export const ALERT_KINDS = ['change', 'ready', 'key', 'frozen', 'closed', 'upload', 'settings'] as const
export type AlertKind = (typeof ALERT_KINDS)[number]
const MAX_APPS = 500
/** Waits between tries, in seconds. */
export const RETRY = [30, 300, 1800, 7200, 28_800, 86_400]
const GIVE_UP_AFTER = 20
/** Messages on their way at the same time. */
const LANES = { good: 120, slow: 16 }

/** The push services browsers use. Nothing else is ever called for a push alert. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/]

interface Row {
  id: string
  kind: 'push' | 'webhook'
  target: string
  secret: string
  programs: string
  kinds: string
  active: number
  challenge: string | null
  failures: number
  created_at: number
  last_ok: number | null
  /** Set for alerts of a holder. Then `kinds` are topics, and the apps follow the watched wallets. */
  member: string | null
}
/** A message for a holder. */
export interface Note {
  title: string
  text: string
  path: string
  data: unknown
}

const id = (n = 16) => randomBytes(n).toString('base64url')
export const sign = (secret: string, time: number, eventId: string, body: string) => createHmac('sha256', secret).update(`${time}.${eventId}.${body}`).digest('hex')

export type PushSend = (target: { endpoint: string; keys: { p256dh: string; auth: string } }, body: string) => Promise<{ status: number }>

export class Alerts {
  readonly publicKey: string
  private readonly privateKey: string
  private timer: NodeJS.Timeout | null = null
  /** Holders whose watched wallets used an app, with those wallets. Set when levels are there. */
  usersOf: (program: string) => Map<string, string[]> = () => new Map()
  private current: Promise<number> | null = null

  constructor(private readonly db: Db, private readonly config: Config, private readonly post: Post = outsidePost(), private readonly push?: PushSend) {
    let [pub, priv] = [config.vapidPublic, config.vapidPrivate]
    if (!pub || !priv) {
      // made once and kept, so push alerts work without any setup
      pub = getMeta(db, 'vapid_public') ?? ''
      priv = getMeta(db, 'vapid_private') ?? ''
      if (!pub || !priv) {
        const k = webpush.generateVAPIDKeys()
        ;[pub, priv] = [k.publicKey, k.privateKey]
        setMeta(db, 'vapid_public', pub)
        setMeta(db, 'vapid_private', priv)
      }
    }
    this.publicKey = pub
    this.privateKey = priv
  }

  start() {
    this.timer = setInterval(() => void this.send(), 2000)
    this.timer.unref()
  }
  stop() {
    if (this.timer) clearInterval(this.timer)
  }

  private choice(input: any): { programs: string[]; kinds: AlertKind[] } {
    const programs = Array.isArray(input?.programs) ? ([...new Set(input.programs)] as string[]) : []
    if (!programs.length) throw new ApiError(400, 'no-apps', 'Choose at least one app.')
    if (programs.length > MAX_APPS) throw new ApiError(400, 'too-many-apps', `One subscription can watch ${MAX_APPS} apps. Make a second one for more.`)
    if (!programs.every(isAddress)) throw new ApiError(400, 'bad-app', 'One of the apps is not a Solana address.')
    const kinds = Array.isArray(input.kinds) && input.kinds.length ? ([...new Set(input.kinds)] as AlertKind[]) : ['change', 'key', 'frozen', 'closed', 'upload', 'settings']
    if (!kinds.every(k => ALERT_KINDS.includes(k as AlertKind))) throw new ApiError(400, 'bad-kind', `Kinds are ${ALERT_KINDS.join(', ')}.`)
    return { programs, kinds: kinds as AlertKind[] }
  }

  private save(r: Pick<Row, 'id' | 'kind' | 'target' | 'secret' | 'active' | 'challenge'>, c: { programs: string[]; kinds: string[] }, member: string | null = null) {
    this.db.transaction(() => {
      this.db
        .prepare('insert into subscriptions (id, kind, target, secret, programs, kinds, active, challenge, created_at, member) values (@id, @kind, @target, @secret, @programs, @kinds, @active, @challenge, @at, @member) on conflict (id) do update set programs = excluded.programs, kinds = excluded.kinds')
        .run({ ...r, programs: JSON.stringify(c.programs), kinds: JSON.stringify(c.kinds), at: now(), member })
      this.db.prepare('delete from watching where subscription = ?').run(r.id)
      const put = this.db.prepare('insert or ignore into watching (program, subscription) values (?, ?)')
      for (const p of c.programs) put.run(p, r.id)
    })()
  }

  /** A browser asks to be told. The same browser asking again changes its list. */
  subscribePush(input: any): { id: string; secret: string } {
    const target = this.pushTarget(input)
    const c = this.choice(input)
    const old = this.db.prepare("select * from subscriptions where kind = 'push' and target = ? and member is null").get(target) as Row | undefined
    const r = old ?? { id: id(), kind: 'push' as const, target, secret: id(24), active: 1, challenge: null }
    this.save(r, c)
    return { id: r.id, secret: r.secret }
  }

  private pushTarget(input: any): string {
    const s = input?.subscription
    let host = ''
    try {
      const u = checkTarget(String(s?.endpoint ?? ''))
      host = u.hostname
    } catch {
      /* answered below */
    }
    if (!PUSH_HOSTS.some(h => h.test(host)) || typeof s?.keys?.p256dh !== 'string' || typeof s?.keys?.auth !== 'string' || s.keys.p256dh.length > 200 || s.keys.auth.length > 100)
      throw new ApiError(400, 'bad-subscription', 'This browser did not give a push address we can use.')
    return JSON.stringify({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } })
  }

  /** Adds a webhook. The address has to answer a challenge first, so nobody can point events at somebody else. */
  async addWebhook(input: any): Promise<{ id: string; secret: string }> {
    const c = this.choice(input)
    const r = await this.challenge(input)
    this.save(r, c)
    return { id: r.id, secret: r.secret }
  }

  private async challenge(input: any) {
    let url: URL
    try {
      url = checkTarget(String(input?.url ?? ''))
    } catch (e) {
      throw new ApiError(400, 'bad-address', e instanceof TargetError ? e.message : 'That address cannot be used.')
    }
    const r = { id: id(), kind: 'webhook' as const, target: url.href, secret: id(32), active: 1, challenge: id() }
    const body = JSON.stringify({ type: 'challenge', challenge: r.challenge })
    const t = now()
    const answer = await this.post(url.href, body, { 'clavis-id': r.id, 'clavis-signature': `t=${t},v1=${sign(r.secret, t, r.id, body)}` }).catch(e => {
      throw new ApiError(400, 'no-answer', e instanceof TargetError ? e.message : 'That address did not answer.')
    })
    if (answer.status < 200 || answer.status > 299 || !answer.text.includes(r.challenge)) throw new ApiError(400, 'no-challenge', 'That address has to answer with the challenge it was sent. See the webhook part of the docs.')
    return r
  }

  // ---- alerts of holders ----

  /** A holder is told in this browser, or at this webhook. The same browser asking again changes its topics. */
  async addMember(member: string, input: any, topics: HolderTopic[]): Promise<{ id: string; secret: string }> {
    const c = { programs: [], kinds: topics }
    if (!topics.length) throw new ApiError(400, 'no-topics', 'Choose at least one topic.')
    if ((this.db.prepare('select count(*) n from subscriptions where member = ?').get(member) as { n: number }).n >= 10) throw new ApiError(400, 'too-many', 'You have ten places where alerts go. Take one off first.')
    if (input?.url !== undefined) {
      const r = await this.challenge(input)
      this.save(r, c, member)
      return { id: r.id, secret: r.secret }
    }
    const target = this.pushTarget(input)
    const old = this.db.prepare("select * from subscriptions where kind = 'push' and target = ? and member = ?").get(target, member) as Row | undefined
    const r = old ?? { id: id(), kind: 'push' as const, target, secret: id(24), active: 1, challenge: null }
    this.save(r, c, member)
    this.db.prepare('update subscriptions set active = 1, failures = 0 where id = ?').run(r.id)
    return { id: r.id, secret: r.secret }
  }

  ofMember(member: string): HolderAlert[] {
    return (this.db.prepare('select * from subscriptions where member = ? order by created_at, rowid').all(member) as Row[]).map(r => ({ id: r.id, kind: r.kind, url: r.kind === 'webhook' ? r.target : null, topics: JSON.parse(r.kinds) as HolderTopic[], active: r.active === 1, lastOk: r.last_ok }))
  }
  changeMember(member: string, subscription: string, topics: HolderTopic[]) {
    if (!topics.length) throw new ApiError(400, 'no-topics', 'Choose at least one topic.')
    const r = this.db.prepare('update subscriptions set kinds = ?, active = 1, failures = 0 where id = ? and member = ?').run(JSON.stringify(topics), subscription, member)
    if (!r.changes) throw new ApiError(404, 'not-found', 'There is no such alert.')
  }
  removeMember(member: string, subscription: string) {
    const r = this.db.prepare('select * from subscriptions where id = ? and member = ?').get(subscription, member) as Row | undefined
    if (!r) throw new ApiError(404, 'not-found', 'There is no such alert.')
    this.remove(r)
  }

  /** Puts a message in line for these holders. `key` makes sure that the same news is told once. */
  tell(members: string[], topic: HolderTopic, key: string, note: Note) {
    const put = this.db.prepare('insert or ignore into deliveries (id, subscription, event, stage, body, next_at) values (?, ?, 0, ?, ?, ?)')
    let n = 0
    for (const r of this.db.prepare('select * from subscriptions where active = 1 and member in (select value from json_each(?))').all(JSON.stringify(members)) as Row[]) {
      if (!(JSON.parse(r.kinds) as string[]).includes(topic)) continue
      const own = id()
      const body = r.kind === 'webhook' ? JSON.stringify({ id: own, type: 'holder', topic, title: note.title, text: note.text, url: `${this.config.siteUrl}${note.path}`, data: note.data }) : JSON.stringify({ title: note.title, body: note.text, path: note.path, tag: key })
      n += put.run(own, r.id, key, body, now()).changes
    }
    if (n) void this.send()
  }

  /** Only whoever holds the secret can read, change or remove a subscription. */
  find(subscription: string, header: string | undefined): Row {
    const r = this.db.prepare('select * from subscriptions where id = ?').get(subscription) as Row | undefined
    const given = Buffer.from(String(header ?? '').replace(/^Bearer /, ''))
    const want = Buffer.from(r?.secret ?? id(24))
    if (!r || r.member !== null || given.length !== want.length || !timingSafeEqual(given, want)) throw new ApiError(404, 'not-found', 'There is no such subscription, or the secret is not right.')
    return r
  }

  show(r: Row) {
    const list = this.db.prepare('select id, tries, done_at, status, next_at from deliveries where subscription = ? order by rowid desc limit 20').all(r.id) as { id: string; tries: number; done_at: number | null; status: string | null; next_at: number }[]
    return {
      id: r.id, kind: r.kind, ...(r.kind === 'webhook' ? { url: r.target } : {}), programs: JSON.parse(r.programs) as string[], kinds: JSON.parse(r.kinds) as string[], active: r.active === 1, lastOk: r.last_ok,
      deliveries: list.map(d => ({ id: d.id, tries: d.tries, doneAt: d.done_at, status: d.status, nextAt: d.done_at ? null : d.next_at })),
    }
  }

  change(r: Row, input: any) {
    this.save(r, this.choice(input))
    // a webhook that was switched off after many failures starts again
    this.db.prepare('update subscriptions set active = 1, failures = 0 where id = ?').run(r.id)
  }

  remove(r: Row) {
    this.db.transaction(() => {
      this.db.prepare('delete from watching where subscription = ?').run(r.id)
      this.db.prepare('delete from deliveries where subscription = ?').run(r.id)
      this.db.prepare('delete from subscriptions where id = ?').run(r.id)
    })()
  }

  /** Puts one event in line for everybody who watches the app. */
  take(event: FeedEvent, stage: 'seen' | 'ready') {
    const kind: AlertKind = stage === 'ready' ? 'ready' : (event.kind as AlertKind)
    if (stage === 'seen' && event.kind === 'new') return
    const rows = this.db.prepare('select s.* from watching w join subscriptions s on s.id = w.subscription where w.program = ? and s.active = 1').all(event.app.program) as Row[]
    const put = this.db.prepare('insert or ignore into deliveries (id, subscription, event, stage, body, next_at) values (?, ?, ?, ?, ?, ?)')
    let n = 0
    for (const r of rows) {
      if (!(JSON.parse(r.kinds) as string[]).includes(kind)) continue
      const key = id()
      const body = r.kind === 'webhook' ? JSON.stringify({ id: key, type: kind, event }) : JSON.stringify(pushText(event, kind))
      n += put.run(key, r.id, event.id, stage, body, now()).changes
    }
    // wallet watch: the same news, for holders whose wallets used this app
    const users = this.usersOf(event.app.program)
    if (users.size)
      for (const r of this.db.prepare('select * from subscriptions where active = 1 and member in (select value from json_each(?))').all(JSON.stringify([...users.keys()])) as Row[]) {
        if (!(JSON.parse(r.kinds) as string[]).includes('wallet')) continue
        const own = id()
        const text = pushText(event, kind)
        const body = r.kind === 'webhook' ? JSON.stringify({ id: own, type: 'holder', topic: 'wallet', title: text.title, text: text.body, url: `${this.config.siteUrl}${text.path}`, data: { kind, wallets: users.get(r.member!), event } }) : JSON.stringify({ ...text, body: kind === 'change' ? 'A wallet you watch used it. Clavis compares both versions now, and runs your last swaps on the new one.' : text.body })
        n += put.run(own, r.id, event.id, stage, body, now()).changes
      }
    if (n) void this.send()
  }

  /** Sends what is due. Asked again while it runs, it is the same run, which also takes what came in meanwhile. */
  send(): Promise<number> {
    return (this.current ??= this.sendDue().finally(() => (this.current = null)))
  }

  private async sendDue(): Promise<number> {
    let sent = 0
    const running = new Map<string, Promise<void>>()
    const calm = { good: 0, slow: 0 }
    try {
      for (;;) {
        // An address that failed lately goes through a narrow lane of its own, so that many dead ones cannot hold up the rest.
        for (const lane of ['good', 'slow'] as const) {
          const due = this.db
            .prepare(`select d.*, s.kind, s.target, s.secret, s.active, s.failures from deliveries d join subscriptions s on s.id = d.subscription where d.done_at is null and d.next_at <= ? and s.failures ${lane === 'good' ? '= 0' : '> 0'} order by d.next_at limit ?`)
            .all(now(), LANES[lane] + running.size) as (Row & { id: string; subscription: string; body: string; tries: number })[]
          for (const d of due) {
            if (calm[lane] >= LANES[lane]) break
            if (running.has(d.id)) continue
            calm[lane]++
            sent++
            running.set(d.id, this.deliver(d).catch(e => log('warn', 'an alert was not written down', { why: reason(e) })).finally(() => {
              running.delete(d.id)
              calm[lane]--
            }))
          }
        }
        if (!running.size) return sent
        // a second passes at most, then what came in meanwhile is taken too
        await Promise.race([...running.values(), new Promise(r => setTimeout(r, 1000).unref())])
      }
    } catch (e) {
      log('warn', 'alerts stopped for a moment', { why: reason(e) })
      return sent
    }
  }

  private async deliver(d: Row & { subscription: string; body: string; tries: number }) {
    let status: string
    let ok = false
    let gone = false
    try {
      if (!d.active) {
        this.db.prepare("update deliveries set done_at = ?, status = 'switched off' where id = ?").run(now(), d.id)
        return
      }
      if (d.kind === 'webhook') {
        const t = now()
        const r = await this.post(d.target, d.body, { 'clavis-id': d.id, 'clavis-signature': `t=${t},v1=${sign(d.secret, t, d.id, d.body)}` })
        ok = r.status >= 200 && r.status < 300
        gone = r.status === 410
        status = String(r.status)
      } else {
        const r = await (this.push ?? this.realPush)(JSON.parse(d.target), d.body)
        ok = r.status >= 200 && r.status < 300
        gone = r.status === 404 || r.status === 410
        status = String(r.status)
      }
    } catch (e) {
      status = e instanceof TargetError ? 'address not allowed' : 'no answer'
    }
    if (gone) {
      const r = this.db.prepare('select * from subscriptions where id = ?').get(d.subscription) as Row | undefined
      if (r) this.remove(r)
      return
    }
    const wait = RETRY[d.tries]
    this.db.transaction(() => {
      this.db.prepare('update deliveries set tries = tries + 1, status = ?, done_at = ?, next_at = ? where id = ?').run(status, ok || wait === undefined ? now() : null, now() + (wait ?? 0), d.id)
      if (ok) this.db.prepare('update subscriptions set failures = 0, last_ok = ? where id = ?').run(now(), d.subscription)
      else this.db.prepare('update subscriptions set failures = failures + 1, active = case when failures + 1 >= ? then 0 else active end where id = ?').run(GIVE_UP_AFTER, d.subscription)
    })()
  }

  private realPush: PushSend = async (target, body) => {
    await publicAddresses(new URL(target.endpoint).hostname)
    try {
      const subject = /^(https|mailto):/.test(this.config.vapidSubject) ? this.config.vapidSubject : 'https://localhost'
      const r = await webpush.sendNotification(target, body, { TTL: 86_400, urgency: 'high', timeout: 10_000, vapidDetails: { subject, publicKey: this.publicKey, privateKey: this.privateKey } })
      return { status: r.statusCode }
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode
      if (status) return { status }
      throw e
    }
  }
}

/** What the notification on a phone or computer says. */
export function pushText(e: FeedEvent, kind: AlertKind): { title: string; body: string; path: string; tag: string } {
  const name = e.app.name ?? `${e.app.program.slice(0, 4)}...${e.app.program.slice(-4)}`
  const text: Record<AlertKind, [string, string]> = {
    change: [`${name} has new code`, 'Your lock stops transactions with it until you approve the new version.'],
    ready: [`What changed in ${name}`, e.headline],
    key: [`The upgrade key of ${name} moved`, e.key.to ? `It is now held by ${e.key.to.text.charAt(0).toLowerCase()}${e.key.to.text.slice(1)}.` : e.headline],
    frozen: [`${name} can no longer change`, 'Its upgrade key was removed.'],
    closed: [`${name} was closed`, 'Its code was removed from Solana.'],
    upload: [`New code for ${name} is uploaded`, 'It is not live yet. Only the holder of the upgrade key can switch it on.'],
    settings: [`${name} changed its settings`, `${e.headline}.`],
  }
  const [title, body] = text[kind]
  return { title, body, path: kind === 'change' || kind === 'ready' || kind === 'settings' ? `/changes/${e.id}` : `/apps/${e.app.program}`, tag: `${e.app.program}:${e.id}` }
}
