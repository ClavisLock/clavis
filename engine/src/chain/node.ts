import { log } from '../log.ts'

/** Shortest time between two requests of the same kind on a free node, found by measuring. */
const GAP: Record<string, number> = {
  getTransaction: 1100,
  getSignaturesForAddress: 700,
  getBlockTime: 3000,
  getProgramAccounts: 1500,
  getBlock: 2500,
  default: 160,
}
const BURST = 30_000_000
const PER_SECOND = 1_500_000
const TIMEOUT: Record<string, number> = { getProgramAccounts: 90_000, getBlock: 45_000, getAccountInfo: 45_000, default: 20_000 }

/** Questions the second free node does not answer or answers only in part. */
const FIRST_ONLY = new Set(['getProgramAccounts', 'getSignaturesForAddress', 'getTransaction', 'getBlock', 'getTokenAccountsByOwner'])

export class NodeError extends Error {
  override name = 'NodeError'
  constructor(message: string, readonly code?: number) {
    super(message)
  }
}

interface Waiting {
  priority: number
  order: number
  go: () => void
}

export interface NodeStats {
  host: string
  calls: number
  failures: number
  lastOk: number | null
  /** How many slots this node was behind the newest one, the last time all free nodes were asked together. */
  behind: number | null
  backup: boolean
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/**
 * Asks free nodes at a pace they accept. Urgent questions go ahead of background work. A backup node is only asked when
 * every free node failed, and never for background work.
 */
export class SolanaNode {
  private lanes = new Map<string, { nextAt: number; queue: Waiting[]; running: boolean }>()
  private counter = 0
  readonly stats: NodeStats[]
  /** Set by a 429. Everything on that host is quiet until then, because asking during a pause makes it longer. */
  private pausedUntil: number[]
  private strikes: number[]
  /** Set when a node asks to slow down with one kind of question only. */
  private methodPause = new Map<string, number>()
  /** How much was downloaded lately. Free nodes allow about 100 MB in 30 seconds, this stays well below. */
  private traffic: { at: number; bytes: number }[]
  /** After a pause one question goes first, alone. The others wait for its answer. */
  private probes: (Promise<void> | null)[]

  constructor(readonly free: string[], readonly backup: string[] = [], private readonly doFetch: typeof fetch = (...a) => fetch(...a), private readonly paceFactor = 1) {
    this.stats = [...free.map(u => ({ url: u, backup: false })), ...backup.map(u => ({ url: u, backup: true }))].map(({ url, backup }) => ({ host: hostName(url), calls: 0, failures: 0, lastOk: null, behind: null, backup }))
    this.pausedUntil = this.stats.map(() => 0)
    this.strikes = this.stats.map(() => 0)
    this.probes = this.stats.map(() => null)
    this.traffic = this.stats.map(() => ({ at: 0, bytes: 0 }))
  }

  /** priority: 0 someone is waiting, 1 live watching, 2 background */
  async call<T = any>(method: string, params: unknown[] = [], priority = 1): Promise<T> {
    const urls = [...this.free, ...(priority < 2 ? this.backup : [])]
    let last: unknown = new NodeError('no node answered')
    for (let n = 0; n < urls.length; n++) {
      if (n > 0 && n < this.free.length && FIRST_ONLY.has(method)) continue
      const attempts = n === 0 ? (priority === 0 ? 3 : 5) : 2
      for (let i = 0; i < attempts; i++) {
        // The second free node keeps the transactions of about the last day. While the first one wants quiet, those come from there.
        if (n === 0 && method === 'getTransaction' && this.free.length > 1 && this.quiet(0, method) > 1500) {
          const recent = await this.once<T | null>(1, urls[1]!, method, params, priority).catch(() => null)
          if (recent) return recent
        }
        try {
          return await this.once<T>(n, urls[n]!, method, params, priority)
        } catch (e) {
          last = e
          if (e instanceof NodeError && e.code !== undefined && e.code < 0) {
            // -32004, -32007, -32009: block or slot not there (yet). Another node may have it.
            break
          }
          // a pause is kept before the next question, and nobody waits for the same busy node twice
          if (e instanceof NodeError && e.code === 429) {
            if (priority === 0) break
          } else await sleep(Math.min(8000, 400 * 2 ** i))
        }
      }
    }
    throw last
  }

  /**
   * Asks every free node for its newest slot at the same moment. A node that is only there for bad times is looked at in good
   * times too, so it is known to work before it is needed. Paid nodes are left alone.
   */
  async look(): Promise<void> {
    const slots = await Promise.all(
      this.free.map(async (url, n) => {
        // it asked for quiet, and gets it
        if (this.pausedUntil[n]! > Date.now()) return null
        const slot = await this.send<number>(n, url, 'getSlot', [{ commitment: 'confirmed' }]).catch(() => null)
        return Number.isSafeInteger(slot) ? slot : null
      }),
    )
    const newest = Math.max(...slots.map(s => s ?? 0))
    slots.forEach((s, n) => (this.stats[n]!.behind = s === null ? null : newest - s))
  }

  private async once<T>(n: number, url: string, method: string, params: unknown[], priority: number): Promise<T> {
    await this.turn(`${n}:${GAP[method] ? method : 'default'}`, (GAP[method] ?? GAP.default!) * this.paceFactor, priority)
    let probeDone: (() => void) | undefined
    for (;;) {
      const pause = this.quiet(n, method)
      // somebody is waiting for this answer, so ask the next node instead of waiting here
      if (pause > 1500 && priority === 0) throw new NodeError(`${this.stats[n]!.host} asked to slow down`, 429)
      const heavy = priority > 0 && this.paceFactor > 0 ? this.recent(n) - BURST : 0
      if (pause > 0) await sleep(pause)
      else if (heavy > 0) await sleep((heavy / PER_SECOND) * 1000 + 50)
      else if (this.probes[n]) await this.probes[n]
      else {
        if (this.strikes[n]) this.probes[n] = new Promise(r => (probeDone = r))
        break
      }
    }
    try {
      return await this.send<T>(n, url, method, params)
    } finally {
      if (probeDone) {
        this.probes[n] = null
        probeDone()
      }
    }
  }

  /** How long this node still wants no questions of this kind. */
  private quiet = (n: number, method: string) => Math.max(this.pausedUntil[n]!, this.methodPause.get(`${n}:${method}`) ?? 0) - Date.now()

  private recent(n: number): number {
    const t = this.traffic[n]!
    const at = Date.now()
    t.bytes = Math.max(0, t.bytes - ((at - t.at) / 1000) * PER_SECOND)
    t.at = at
    return t.bytes
  }

  private async send<T>(n: number, url: string, method: string, params: unknown[]): Promise<T> {
    const started = Date.now()
    const stat = this.stats[n]!
    stat.calls++
    let res: Response
    try {
      res = await this.doFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(TIMEOUT[method] ?? TIMEOUT.default!),
      })
    } catch (e) {
      stat.failures++
      throw new NodeError(`${stat.host} did not answer: ${e instanceof Error ? e.message : ''}`)
    }
    if (res.status === 429) {
      stat.failures++
      const asked = Number(res.headers.get('retry-after') ?? 0) * 1000 || 10_000
      if (/specific RPC call/.test(await res.text().catch(() => ''))) this.methodPause.set(`${n}:${method}`, Date.now() + asked * this.paceFactor)
      // questions that were on their way when the pause began do not count again
      else if (started >= this.pausedUntil[n]!) {
        this.strikes[n]!++
        this.pausedUntil[n] = Date.now() + Math.min(180_000, asked * 2 ** (this.strikes[n]! - 1)) * this.paceFactor
        if (this.strikes[n] === 1 || this.strikes[n] === 5) log('info', 'node asked to slow down', { host: stat.host, seconds: Math.round((this.pausedUntil[n]! - Date.now()) / 1000) })
      }
      throw new NodeError(`${stat.host} asked to slow down`, 429)
    }
    if (!res.ok) {
      stat.failures++
      throw new NodeError(`${stat.host} answered ${res.status}`, res.status)
    }
    let body: { result?: T; error?: { code?: number; message?: string } }
    try {
      const text = await res.text()
      this.recent(n)
      this.traffic[n]!.bytes += text.length
      body = JSON.parse(text) as typeof body
    } catch {
      stat.failures++
      throw new NodeError(`${stat.host} sent a broken answer`)
    }
    if (body.error) throw new NodeError(String(body.error.message ?? 'refused').slice(0, 200), body.error.code)
    stat.lastOk = Date.now()
    this.strikes[n] = 0
    return body.result as T
  }

  private turn(name: string, gap: number, priority: number): Promise<void> {
    let lane = this.lanes.get(name)
    if (!lane) this.lanes.set(name, (lane = { nextAt: 0, queue: [], running: false }))
    return new Promise(go => {
      lane.queue.push({ priority, order: this.counter++, go })
      lane.queue.sort((a, b) => a.priority - b.priority || a.order - b.order)
      if (!lane.running) void this.drain(lane, gap)
    })
  }

  private async drain(lane: { nextAt: number; queue: Waiting[]; running: boolean }, gap: number) {
    lane.running = true
    while (lane.queue.length) {
      const wait = lane.nextAt - Date.now()
      if (wait > 0) await sleep(wait)
      lane.nextAt = Date.now() + gap
      lane.queue.shift()!.go()
      await sleep(0)
    }
    lane.running = false
  }

  waiting(): number {
    return [...this.lanes.values()].reduce((n, l) => n + l.queue.length, 0)
  }
}

export const hostName = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return 'node'
  }
}

export async function quietly<T>(what: string, f: () => Promise<T>): Promise<T | undefined> {
  try {
    return await f()
  } catch (e) {
    log('warn', what, { why: e instanceof Error ? e.message : String(e) })
    return undefined
  }
}
