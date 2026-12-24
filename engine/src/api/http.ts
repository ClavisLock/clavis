import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { gzipSync } from 'node:zlib'
import { log, reason } from '../log.ts'

/** An answer the caller caused. Its text is shown to people, so it says what to do. */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

export interface Request {
  method: string
  path: string
  params: Record<string, string>
  query: URLSearchParams
  headers: IncomingMessage['headers']
  /** Used only for fairness, never stored. */
  from: string
  raw: IncomingMessage
  res: ServerResponse
  json(max?: number): Promise<any>
  /** Bytes of the body that was read. */
  bytes: number
}

export interface Answer {
  status?: number
  body?: unknown
  text?: string
  type?: string
  /** Seconds a browser or proxy may keep it. */
  keep?: number
  /** The same for everybody. The caller may keep it and ask next time whether it is still the same. */
  open?: boolean
  headers?: Record<string, string>
}
type Handler = (r: Request) => Promise<Answer | null> | Answer | null

interface Route {
  method: string
  test: RegExp
  names: string[]
  cost: number
  run: Handler
}

export class Router {
  readonly routes: Route[] = []
  /** `cost` is how many of a visitor's requests per minute one call counts for. */
  on(method: string, path: string, run: Handler, cost = 1) {
    const names: string[] = []
    const test = new RegExp(`^${path.replace(/[.]/g, '\\.').replace(/:([a-z]+)/g, (_, n: string) => (names.push(n), '([^/]+)'))}$`)
    this.routes.push({ method, test, names, cost, run })
  }
  find(method: string, path: string): { route: Route; params: Record<string, string> } | 'other-method' | null {
    let other = false
    for (const route of this.routes) {
      const m = route.test.exec(path)
      if (!m) continue
      if (route.method !== method) {
        other = true
        continue
      }
      try {
        return { route, params: Object.fromEntries(route.names.map((n, i) => [n, decodeURIComponent(m[i + 1]!)])) }
      } catch {
        return null
      }
    }
    return other ? 'other-method' : null
  }
}

/** Each visitor has a bucket that refills all the time. Nobody is ever shut out for longer than it takes to refill. */
export class Fairness {
  private buckets = new Map<string, { left: number; at: number }>()
  /** `minutes` is how long an empty bucket takes to be full again. */
  constructor(private readonly full: number, private readonly clock: () => number = Date.now, private readonly minutes = 1) {}
  /** Returns 0 when fine, or the seconds to wait. */
  take(who: string, cost: number, room = 1): number {
    const size = this.full * room
    const t = this.clock()
    let b = this.buckets.get(who)
    if (!b) {
      if (this.buckets.size > 50_000) this.sweep(t)
      this.buckets.set(who, (b = { left: size, at: t }))
    }
    b.left = Math.min(size, b.left + ((t - b.at) / (60_000 * this.minutes)) * size)
    b.at = t
    if (b.left < cost) return Math.max(1, Math.ceil(((cost - b.left) / size) * 60 * this.minutes))
    b.left -= cost
    return 0
  }
  private sweep(t: number) {
    for (const [k, b] of this.buckets) if (t - b.at > 60_000 * this.minutes) this.buckets.delete(k)
    if (this.buckets.size > 50_000) this.buckets.clear()
  }
}

/** The address of the visitor: the entry our own proxy added, never what the visitor claims. */
export function visitor(req: IncomingMessage, trustedProxies: number): string {
  const list = String(req.headers['x-forwarded-for'] ?? '').split(',').map(s => s.trim()).filter(Boolean)
  const ip = (trustedProxies > 0 && list.length >= trustedProxies ? list[list.length - trustedProxies] : req.socket.remoteAddress) ?? 'unknown'
  return networkOf(ip)
}
/** One home or phone has a whole IPv6 network, so the network counts as one visitor. */
export const networkOf = (ip: string): string => (ip.includes(':') && !ip.startsWith('::ffff:') ? network(ip) : ip)

/** The first 64 bits, written out in full. "2001:db8::1" and "2001:db8:0:0:5::" are the same network. */
function network(ip: string): string {
  const [head = '', tail] = ip.split('::')
  const a = head.split(':').filter(Boolean)
  const b = (tail ?? '').split(':').filter(Boolean)
  const all = tail === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b]
  return all.slice(0, 4).map(x => (parseInt(x, 16) || 0).toString(16)).join(':')
}

const readBody = (req: IncomingMessage, max: number) =>
  new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > max) {
        reject(new ApiError(413, 'too-large', 'That is too much data for one request.'))
        req.destroy()
      } else parts.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(parts)))
    req.on('error', reject)
  })

/** A name for exactly this answer. Weak, because it is sent both packed and unpacked. */
export const tagOf = (body: string): string => `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`
/** Whether the caller already has this answer. */
export const has = (sent: string | undefined, tag: string): boolean => (sent ?? '').split(',').some(t => t.trim().replace(/^W\//, '') === tag.slice(2))

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization, x-clavis-holder, if-none-match',
  'access-control-expose-headers': 'etag, retry-after',
  'access-control-max-age': '86400',
}
const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'cross-origin-resource-policy': 'cross-origin' }

export function serve(router: Router, options: { trustedProxies: number; allow: (r: Request, cost: number) => number }): Server {
  const server = createServer(async (raw, res) => {
    const send = (a: Answer) => {
      const open = a.open === true && (a.status ?? 200) === 200
      const text = a.text ?? JSON.stringify(a.body ?? null)
      let body: Buffer | string = text
      const headers: Record<string, string> = { ...CORS, ...SAFE, 'content-type': a.type ?? 'application/json; charset=utf-8', 'cache-control': a.keep ? `public, max-age=${a.keep}` : open ? 'no-cache' : 'no-store', vary: 'accept-encoding', ...a.headers }
      if (open) {
        headers.etag = tagOf(text)
        if (has(raw.headers['if-none-match'], headers.etag)) {
          delete headers['content-type']
          res.writeHead(304, headers)
          res.end()
          return
        }
      }
      if (body.length > 1400 && /\bgzip\b/.test(String(raw.headers['accept-encoding'] ?? ''))) {
        body = gzipSync(body, { level: 5 })
        headers['content-encoding'] = 'gzip'
      }
      res.writeHead(a.status ?? 200, { ...headers, 'content-length': String(Buffer.byteLength(body)) })
      res.end(raw.method === 'HEAD' ? undefined : body)
    }
    const fail = (status: number, code: string, message: string, headers: Record<string, string> = {}) => send({ status, body: { error: { code, message } }, headers })
    try {
      if (raw.method === 'OPTIONS') {
        res.writeHead(204, CORS)
        res.end()
        return
      }
      if ((raw.url ?? '').length > 4000) return fail(414, 'too-long', 'That address is too long.')
      const url = new URL(raw.url ?? '/', 'http://engine')
      const path = url.pathname.replace(/\/+$/, '') || '/'
      const found = router.find(raw.method === 'HEAD' ? 'GET' : raw.method!, path)
      if (!found) return fail(404, 'not-found', 'There is nothing at this address. The API is described on the docs page.')
      if (found === 'other-method') return fail(405, 'wrong-method', 'This address does not take that kind of request.')
      const request: Request = {
        method: raw.method!, path, params: found.params, query: url.searchParams, headers: raw.headers, from: visitor(raw, options.trustedProxies), raw, res, bytes: 0,
        async json(max = 64_000) {
          const body = await readBody(raw, max)
          this.bytes = body.length
          const text = body.toString('utf8')
          try {
            return JSON.parse(text)
          } catch {
            throw new ApiError(400, 'bad-json', 'The request body is not valid JSON.')
          }
        },
      }
      const wait = options.allow(request, found.route.cost)
      if (wait) return fail(429, 'slow-down', `Many requests came from you in a short time. Try again in ${wait === 1 ? 'a second' : `${wait} seconds`}.`, { 'retry-after': String(wait) })
      const answer = await found.route.run(request)
      if (answer && !res.headersSent) send(answer)
    } catch (e) {
      if (res.headersSent) return void res.end()
      if (e instanceof ApiError) return fail(e.status, e.code, e.message)
      log('error', 'request failed', { path: (raw.url ?? '').split('?')[0]!.replace(/[1-9A-HJ-NP-Za-km-z]{32,}/g, '...'), why: reason(e) })
      fail(500, 'failed', 'Something went wrong on our side. Try again in a moment.')
    }
  })
  server.requestTimeout = 30_000
  server.headersTimeout = 15_000
  server.keepAliveTimeout = 65_000
  return server
}
