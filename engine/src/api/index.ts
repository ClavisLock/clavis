import type { FeedEvent, TokenState } from '@clavis/core'
import { isAddress, MAX_SYNC_BOX } from '@clavis/core'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { Server, ServerResponse } from 'node:http'
import type { Engine } from '../app.ts'
import { BOLT } from '../levels/table.ts'
import { getMeta, now } from '../db.ts'
import { View } from '../view.ts'
import { Alerts, type PushSend } from './alerts.ts'
import { badgeSvg, badgeText } from './badge.ts'
import { type Answer, ApiError, Fairness, networkOf, type Request, Router, serve } from './http.ts'
import type { Post } from './outside.ts'
import { holderRoutes } from './holder.ts'
import { Relay } from './relay.ts'
import { SyncLists } from './sync.ts'
import { Teams } from './teams.ts'

const KINDS = ['change', 'new', 'key', 'frozen', 'closed', 'upload', 'settings']
const LEVELS = ['same', 'control', 'interface', 'behaviour', 'logic', 'rebuild', 'unknown']

export interface Api {
  server: Server
  router: Router
  view: View
  alerts: Alerts
  close(): void
}

export function createApi(engine: Engine, options: { post?: Post; push?: PushSend } = {}): Api {
  const { config, db } = engine
  const view = new View(engine)
  const alerts = new Alerts(db, config, options.post, options.push)
  const teams = new Teams(db)
  const lists = new SyncLists(db)
  const relay = new Relay(engine.node)
  const levels = engine.levels
  const members = levels.members
  levels.alerts = alerts
  alerts.usersOf = p => (levels.on ? levels.wallets.usersOf(p) : new Map())
  const fair = new Fairness(config.requestsPerMinute)
  /** Opening the page of an app nobody opened before makes work for the engine. This keeps one visitor from filling the queue. */
  const work = new Fairness(30)
  /** Apps one holder can put in front of everything else in a minute. Plenty for a person, too few to hold up real changes. */
  const front = new Fairness(20)
  /** What one visitor can have kept here: a few megabytes, given back over a day. No team or alert list comes near it. */
  const keeps = new Fairness(6_000_000, undefined, 1440)
  const toKeep = async (r: Request, max?: number) => {
    const body = await r.json(max)
    const wait = keeps.take(r.from, r.bytes + 500)
    if (wait) throw new ApiError(429, 'slow-down', `A lot was saved from your network today. Try again in ${wait > 5400 ? `${Math.ceil(wait / 3600)} hours` : `${Math.ceil(wait / 60)} minutes`}.`)
    return body
  }
  const router = new Router()
  const secret = createHash('sha256').update(config.siteSecret).digest()
  /** Our own site. It asks for a visitor, and then the visitor is the one who is counted. */
  const site = (r: Request) => config.siteSecret !== '' && timingSafeEqual(createHash('sha256').update(String(r.headers['x-clavis-site'] ?? '')).digest(), secret)
  const who = (r: Request) => (r.headers['x-clavis-visitor'] && site(r) ? networkOf(String(r.headers['x-clavis-visitor']).slice(0, 60)) : r.from)
  /** The site has more room: one page asks for several things. */
  const SITE_ROOM = 3
  const room = (r: Request) => (site(r) ? (r.headers['x-clavis-visitor'] ? SITE_ROOM : 1000) : members.room(holder(r) ?? ''))
  const holder = (r: Request) => members.holder(r.headers['x-clavis-holder'])

  const address = (text: string | undefined) => {
    if (!isAddress(text)) throw new ApiError(400, 'bad-address', 'That is not a Solana address.')
    return text
  }
  const amount = (r: Request, fallback: number, max: number) => {
    const n = Number(r.query.get('limit') ?? fallback)
    if (!Number.isInteger(n) || n < 1) throw new ApiError(400, 'bad-limit', 'limit must be a whole number above 0.')
    return Math.min(n, max)
  }
  const list = (text: string | null, allowed: string[], what: string) => {
    const out = (text ?? '').split(',').filter(Boolean)
    if (!out.every(x => allowed.includes(x))) throw new ApiError(400, `bad-${what}`, `${what} can be ${allowed.join(', ')}.`)
    return out
  }
  const ask = async (r: Request, program: string) => {
    const wallet = holder(r)
    if (wallet && members.rank(wallet) >= BOLT && !front.take(wallet, 1)) await engine.pipeline.asked(program, true)
    else if ((wallet && members.rank(wallet)) || !work.take(who(r), 1, site(r) ? 2 : 1)) await engine.pipeline.asked(program)
  }

  /** Reads that are the same for everybody. Whoever asks again hears in a few bytes that nothing changed. */
  const read = (path: string, run: (r: Request) => Promise<Answer> | Answer, cost?: number) => router.on('GET', path, async r => ({ open: true, ...(await run(r)) }), cost)

  router.on('GET', '/', () => ({ body: { name: 'Clavis read API', docs: `${config.siteUrl}/docs/api` } }))
  router.on('GET', '/health', () => ({ body: { ok: true } }), 0)

  let status: { at: number; body: unknown } | null = null
  router.on('GET', '/v1/status', () => {
    if (!status || Date.now() - status.at > 4000) status = { at: Date.now(), body: view.status() }
    return { body: status.body }
  })

  read('/v1/feed', r => {
    const before = r.query.get('before')
    const m = before ? /^(\d{1,12})\.(\d{1,12})$/.exec(before) : null
    if (before && !m) throw new ApiError(400, 'bad-before', 'Use the value of "next" from the page before.')
    const level = list(r.query.get('level'), LEVELS, 'level')[0]
    const programs = (r.query.get('apps') ?? '').split(',').filter(Boolean).slice(0, 200).map(address)
    const since = Number(r.query.get('since') ?? 0)
    return {
      body: view.feed({
        kinds: list(r.query.get('kinds'), KINDS, 'kinds'), ...(level ? { level } : {}), ...(programs.length ? { programs } : {}), used: r.query.get('used') === '1', compared: r.query.get('compared') === '1',
        live: r.query.get('live') === '1', ...(Number.isSafeInteger(since) && since > 0 ? { since } : {}), ...(m ? { before: [Number(m[1]), Number(m[2])] as [number, number] } : {}), limit: amount(r, 30, 100),
      }),
    }
  })
  read('/v1/changes/:id', async r => {
    const c = /^\d{1,12}$/.test(r.params.id!) ? view.change(Number(r.params.id)) : null
    if (!c) throw new ApiError(404, 'not-found', 'There is no change with this number.')
    if (c.event.state !== 'ready') await ask(r, c.event.app.program)
    return { body: c }
  })
  read('/v1/uploads', r => ({ body: { uploads: view.uploads({ used: r.query.get('used') === '1', limit: amount(r, 30, 100) }) } }))
  read('/v1/bases', r => ({ body: { apps: view.bases(amount(r, 24, 60)) } }), 2)
  read('/v1/search', r => ({ body: { apps: view.search(r.query.get('q') ?? '', amount(r, 12, 30)) } }))
  read('/v1/apps', r => {
    const text = r.query.get('ids')
    if (text === null) return { body: { apps: view.popular(amount(r, 24, 100)) } }
    const ids = [...new Set(text.split(',').filter(Boolean))]
    if (ids.length > 100) throw new ApiError(400, 'too-many', 'Ask for at most 100 apps at once.')
    return { body: { apps: ids.map(i => view.summary(address(i))) } }
  })
  read('/v1/apps/:program', async r => {
    const program = address(r.params.program)
    const known = await ask(r, program).then(() => view.detail(program))
    if (!known) throw new ApiError(404, 'not-found', 'There is no app with an upgrade loader at this address.')
    return { body: known }
  }, 2)
  read('/v1/apps/:program/settings', r => ({ body: engine.settings.of(address(r.params.program)) }))
  read('/v1/apps/:program/changes', r => ({ body: view.feed({ program: address(r.params.program), limit: amount(r, 30, 100) }) }))
  read('/v1/apps/:program/compare', async r => {
    const program = address(r.params.program)
    const from = Number(r.query.get('from'))
    const to = Number(r.query.get('to') ?? view.summary(program).slot)
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || to <= 0) throw new ApiError(400, 'bad-slot', 'from and to are deploy slots.')
    const x = await engine.pipeline.between(program, from, to)
    if (x === 'none') throw new ApiError(404, 'not-saved', 'One of these versions is not saved and could not be put together again.')
    if (x === 'working') return { status: 202, body: { working: true } }
    const info = (slot: number) => db.prepare('select slot, hash, size, source from versions where program = ? and slot = ?').get(program, slot)
    const between = (db.prepare("select count(*) n from events where program = ? and kind = 'change' and slot > ? and slot <= ?").get(program, from, to) as { n: number }).n
    return { body: { app: view.label(program), from: info(from), to: info(to), level: x.level, explanation: x.explanation, comparison: view.comparison(x.comparison), between } }
  }, 5)
  for (const [path, svg] of [['/v1/badge/:program.svg', true], ['/v1/badge/:program', false]] as const)
    read(path, r => {
      const a = view.summary(address(r.params.program))
      return svg ? { text: badgeSvg(a, now(), r.query.get('theme') === 'dark'), type: 'image/svg+xml; charset=utf-8', keep: 300 } : { body: { program: a.program, text: badgeText(a, now()) }, keep: 300 }
    })

  // live events
  const streams = new Map<ServerResponse, { from: string; programs: Set<string> | null }>()
  router.on('GET', '/v1/stream', r => {
    if (r.method === 'HEAD') return { type: 'text/event-stream', text: '' }
    if (!site(r) && [...streams.values()].filter(s => s.from === r.from).length >= 12) throw new ApiError(429, 'slow-down', 'You already have 12 open streams. Close one of them first.')
    const programs = (r.query.get('apps') ?? '').split(',').filter(Boolean).slice(0, 200).map(address)
    r.res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'access-control-allow-origin': '*', 'x-accel-buffering': 'no' })
    r.res.write('retry: 4000\n: open\n\n')
    r.raw.socket.setTimeout(0)
    streams.set(r.res, { from: r.from, programs: programs.length ? new Set(programs) : null })
    r.raw.on('close', () => streams.delete(r.res))
    return null
  })
  /** A reader that stopped reading is let go. It can open the stream again and ask the feed for what it missed. */
  const tell = (s: ServerResponse, text: string) => {
    if (s.writableLength > 512_000) {
      streams.delete(s)
      s.destroy()
    } else s.write(text)
  }
  const beat = setInterval(() => {
    for (const s of streams.keys()) tell(s, ': here\n\n')
  }, 20_000)
  beat.unref()
  const listener = (row: { id: number }, stage: 'seen' | 'ready') => {
    const fresh = view.row(row.id)
    if (!fresh) return
    const event: FeedEvent = view.event(fresh)
    alerts.take(event, stage)
    const text = `event: ${stage}\nid: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`
    for (const [s, w] of streams) if (!w.programs || w.programs.has(event.app.program)) tell(s, text)
  }
  engine.listeners.add(listener)

  // questions to a Solana node, passed on
  router.on('POST', '/v1/node', async r => {
    const body = await r.json(16_000)
    const wait = fair.take(who(r), relay.cost(body), room(r))
    if (wait) throw new ApiError(429, 'slow-down', `Many requests came from you in a short time. Try again in ${wait === 1 ? 'a second' : `${wait} seconds`}.`)
    return { body: await relay.ask(body) }
  }, 0)

  read('/v1/teams/:id', r => {
    const chain = teams.read(r.params.id!)
    if (!chain.length) throw new ApiError(404, 'not-found', 'There is no team lock with this id.')
    return { body: { revisions: chain } }
  })
  router.on('POST', '/v1/teams/:id', async r => ({ status: 201, body: teams.add(r.params.id!, await toKeep(r, 300_000)) }), 8)

  // one list on several devices of the same person, closed before it gets here
  router.on('GET', '/v1/sync/:id', r => {
    const after = Number(r.query.get('after') ?? 0)
    return { body: lists.read(r.params.id!, Number.isSafeInteger(after) && after > 0 ? after : 0) }
  })
  router.on('PUT', '/v1/sync/:id', async r => ({ body: lists.save(r.params.id!, await toKeep(r, MAX_SYNC_BOX + 1000)) }), 3)

  router.on('GET', '/v1/alerts/key', () => ({ body: { key: alerts.publicKey } }))
  router.on('POST', '/v1/alerts/push', async r => ({ status: 201, body: alerts.subscribePush(await toKeep(r)) }), 6)
  router.on('POST', '/v1/webhooks', async r => ({ status: 201, body: await alerts.addWebhook(await toKeep(r)) }), 40)
  for (const path of ['/v1/webhooks/:id', '/v1/alerts/:id']) {
    router.on('GET', path, r => ({ body: alerts.show(alerts.find(r.params.id!, r.headers.authorization)) }))
    router.on('PUT', path, async r => {
      const s = alerts.find(r.params.id!, r.headers.authorization)
      alerts.change(s, await toKeep(r))
      return { body: alerts.show(alerts.find(s.id, r.headers.authorization)) }
    })
    router.on('DELETE', path, r => {
      alerts.remove(alerts.find(r.params.id!, r.headers.authorization))
      return { body: { removed: true } }
    })
  }

  read('/v1/token', () => {
    const live = isAddress(config.tokenMint)
    const actions = live ? (db.prepare("select at, kind, amount, signature from keeper_actions where status = 'done' order by id desc limit 50").all() as TokenState['actions']) : []
    const body: TokenState = { live, mint: live ? config.tokenMint : null, supply: live ? getMeta(db, 'token_supply') : null, burned: live ? getMeta(db, 'token_burned') : null, actions, perks: levels.on ? { amount: members.table[1]!.amount } : null, ...(levels.on ? { levels: members.table } : {}) }
    return { body }
  })
  const closeHolder = holderRoutes({ router, read, engine, alerts, toKeep, address })

  const server = serve(router, {
    trustedProxies: config.trustedProxies,
    allow: (r, cost) => (cost === 0 ? 0 : fair.take(who(r), cost, room(r))),
  })
  alerts.start()
  return {
    server, router, view, alerts,
    close() {
      clearInterval(beat)
      closeHolder()
      engine.listeners.delete(listener)
      alerts.stop()
      for (const s of streams.keys()) s.end()
      server.close()
      server.closeAllConnections()
    },
  }
}
