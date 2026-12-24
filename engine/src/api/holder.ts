import type { Engine } from '../app.ts'
import { now } from '../db.ts'
import { GATE, KEYSTONE } from '../levels/table.ts'
import type { Alerts } from './alerts.ts'
import { type Answer, ApiError, type Request, type Router } from './http.ts'

type Read = (path: string, run: (r: Request) => Promise<Answer> | Answer, cost?: number) => void
/** Streams one holder can have open. */
const STREAMS = 5

/**
 * Levels for holders. What everybody may see is read like the rest of the API. Everything under /v1/holder needs the pass of one
 * wallet, answers for that wallet only, and is never kept by a browser or a proxy on the way.
 */
export function holderRoutes({ router, read, engine, alerts, toKeep, address }: { router: Router; read: Read; engine: Engine; alerts: Alerts; toKeep: (r: Request, max?: number) => Promise<any>; address: (text: string | undefined) => string }): () => void {
  const { levels } = engine
  const { members } = levels
  const need = () => {
    if (!levels.on) throw new ApiError(404, 'not-found', 'There is nothing at this address.')
  }
  const pass = (r: Request) => String(r.headers['x-clavis-holder'] ?? '')
  /** Who asks. Nothing in the address or the body can say so, only the pass. */
  const me = (r: Request): string => {
    need()
    const wallet = members.holder(pass(r))
    if (!wallet) throw new ApiError(401, 'signed-out', 'Sign in with your wallet first. A pass lasts for one day.')
    return wallet
  }
  const home = (r: Request, wallet: string) => ({ body: levels.home(wallet, members.until(pass(r))) })

  // ---- for everybody ----

  read('/v1/levels', () => ({ body: levels.info() }))
  /** With a pass of Gate or Keystone nothing is held back. That answer is only for the one who asks. */
  const early = (r: Request) => {
    const wallet = levels.on && pass(r) ? members.holder(pass(r)) : null
    return !!wallet && members.rank(wallet) >= GATE
  }
  router.on('GET', '/v1/radar', r => {
    const all = early(r)
    return { open: !all, body: levels.radar.radar(all), headers: { vary: 'accept-encoding, x-clavis-holder' } }
  }, 3)
  router.on('GET', '/v1/keys', r => {
    const all = early(r)
    return { open: !all, body: levels.radar.keys(all), headers: { vary: 'accept-encoding, x-clavis-holder' } }
  }, 3)
  read('/v1/cards/:id', r => {
    const card = levels.on ? levels.card(r.params.id!) : null
    if (!card) throw new ApiError(404, 'not-found', 'There is no card at this address.')
    return { body: card }
  })

  // ---- with a pass ----

  router.on('POST', '/v1/holder', async r => ({ body: await members.signIn(await r.json()) }), 10)
  router.on('GET', '/v1/holder', r => home(r, me(r)), 2)
  /** Everything that was kept about this wallet goes, and all of its passes end. */
  router.on('DELETE', '/v1/holder', r => {
    const wallet = me(r)
    members.forget(wallet)
    for (const s of streams) if (s.wallet === wallet) s.end()
    return { body: { removed: true } }
  })
  router.on('POST', '/v1/holder/refresh', async r => {
    const wallet = me(r)
    await members.refresh(wallet, 0)
    return home(r, wallet)
  }, 8)
  const set = (method: string, path: string, run: (wallet: string, input: any, r: Request) => unknown, cost = 2) =>
    router.on(method, path, async r => {
      const wallet = me(r)
      await run(wallet, method === 'DELETE' ? null : await toKeep(r, 8000), r)
      return home(r, wallet)
    }, cost)
  set('PUT', '/v1/holder/vote', (w, b) => levels.vote(w, b))
  set('PUT', '/v1/holder/card', (w, b) => levels.setCard(w, b?.on === true))
  set('PUT', '/v1/holder/name', (w, b) => levels.setName(w, b))
  set('POST', '/v1/holder/wallets', (w, b) => levels.addWallet(w, b), 4)
  set('DELETE', '/v1/holder/wallets/:address', (w, _, r) => levels.removeWallet(w, address(r.params.address)))
  set('PUT', '/v1/holder/picks', (w, b) => levels.setPicks(w, b))
  set('PUT', '/v1/holder/focus', (w, b) => levels.setFocus(w, b))
  router.on('GET', '/v1/holder/wallets/:address', r => ({ body: levels.wallet(me(r), address(r.params.address)) }), 3)
  router.on('GET', '/v1/holder/tests', r => ({ body: levels.testsOf(me(r)) }), 3)
  router.on('GET', '/v1/holder/reports/:id', r => {
    const wallet = me(r)
    const report = /^\d{1,12}$/.test(r.params.id!) ? levels.reports.read(wallet, Number(r.params.id)) : null
    if (!report) throw new ApiError(404, 'not-found', 'There is no report with this number for your wallet.')
    return { body: report }
  }, 2)

  router.on('POST', '/v1/holder/alerts', async r => {
    const wallet = me(r)
    const input = await toKeep(r)
    return { status: 201, body: await alerts.addMember(wallet, input, levels.topics(wallet, input?.topics)) }
  }, 40)
  set('PUT', '/v1/holder/alerts/:id', (w, b, r) => alerts.changeMember(w, r.params.id!, levels.topics(w, b?.topics)))
  set('DELETE', '/v1/holder/alerts/:id', (w, _, r) => alerts.removeMember(w, r.params.id!))

  // ---- live, for bots ----

  interface Stream {
    wallet: string
    pass: string
    send(text: string): void
    end(): void
  }
  const streams = new Set<Stream>()
  router.on('GET', '/v1/holder/stream', r => {
    const wallet = me(r)
    if (members.rank(wallet) < KEYSTONE) throw new ApiError(403, 'level', `The live stream comes with the level Keystone, from ${members.amounts[KEYSTONE - 1]!.toLocaleString('en-US')} $CLAVIS.`)
    if (r.method === 'HEAD') return { type: 'text/event-stream', text: '' }
    if ([...streams].filter(s => s.wallet === wallet).length >= STREAMS) throw new ApiError(429, 'slow-down', `You already have ${STREAMS} open streams. Close one of them first.`)
    const res = r.res
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'access-control-allow-origin': '*', 'x-accel-buffering': 'no' })
    res.write('retry: 4000\n: open\n\n')
    r.raw.socket.setTimeout(0)
    const s: Stream = {
      wallet, pass: pass(r),
      send(text) {
        if (res.writableLength > 512_000) {
          streams.delete(s)
          res.destroy()
        } else res.write(text)
      },
      end() {
        streams.delete(s)
        res.end('event: end\ndata: {}\n\n')
      },
    }
    streams.add(s)
    r.raw.on('close', () => streams.delete(s))
    return null
  }, 5)
  const beat = setInterval(() => {
    for (const s of [...streams]) {
      // a pass that ran out and a level that fell end the stream too
      if (members.holder(s.pass) !== s.wallet || members.rank(s.wallet) < KEYSTONE) s.end()
      else s.send(': here\n\n')
    }
  }, 20_000)
  beat.unref()
  const listener = (topic: 'radar' | 'keys', data: unknown) => {
    const text = `event: ${topic}\nid: ${now()}\ndata: ${JSON.stringify(data)}\n\n`
    for (const s of [...streams]) if (members.rank(s.wallet) >= KEYSTONE) s.send(text)
  }
  levels.listeners.add(listener)
  return () => {
    clearInterval(beat)
    levels.listeners.delete(listener)
    for (const s of [...streams]) s.end()
  }
}
