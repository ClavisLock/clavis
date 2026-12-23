export interface RpcOptions {
  fetch?: typeof fetch
  /** Shortest time between two requests to the same node. */
  minGapMs?: number
  timeoutMs?: number
  retries?: number
}

export class RpcError extends Error {
  override name = 'RpcError'
  constructor(message: string, readonly code?: number, readonly data?: unknown) {
    super(message)
  }
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/** A small Solana node client. Several addresses may be given: the first is used, the others only when it does not answer. */
export class Rpc {
  readonly urls: string[]
  private next = 0
  /** Some public nodes only take a few accounts at once. Learned from their answer. */
  private readonly most = new Map<string, number>()
  private readonly options: Required<RpcOptions>

  constructor(urls: string | string[], options: RpcOptions = {}) {
    this.urls = (Array.isArray(urls) ? urls : [urls]).filter(Boolean)
    if (!this.urls.length) throw new Error('a Solana node address is needed')
    this.options = { fetch: options.fetch ?? ((...a) => globalThis.fetch(...a)), minGapMs: options.minGapMs ?? 0, timeoutMs: options.timeoutMs ?? 20_000, retries: options.retries ?? 3 }
  }

  async call<T = any>(method: string, params: unknown[] = []): Promise<T> {
    let last: unknown
    for (const url of this.urls)
      try {
        return await this.ask<T>(url, method, params)
      } catch (e) {
        last = e
      }
    throw last instanceof Error ? last : new RpcError('no node answered')
  }

  private async ask<T>(url: string, method: string, params: unknown[]): Promise<T> {
    const list = method === 'getMultipleAccounts' && Array.isArray(params[0]) ? (params[0] as string[]) : null
    const most = this.most.get(url)
    if (!list || !most || list.length <= most)
      try {
        return await this.once<T>(url, method, params)
      } catch (e) {
        const n = list && e instanceof RpcError ? Number(/maximum of (\d{1,3}) accounts/i.exec(e.message)?.[1]) : 0
        if (!n || n >= list!.length) throw e
        this.most.set(url, n)
        return this.ask<T>(url, method, params)
      }
    const parts: string[][] = []
    for (let i = 0; i < list.length; i += most) parts.push(list.slice(i, i + most))
    const answers = await Promise.all(parts.map(p => this.once<{ value: unknown[] }>(url, method, [p, ...params.slice(1)])))
    return { ...answers[0], value: answers.flatMap(a => a.value) } as T
  }

  private async once<T>(url: string, method: string, params: unknown[]): Promise<T> {
    let last: unknown
    for (let attempt = 0; attempt < this.options.retries; attempt++) {
      const wait = this.next - Date.now()
      this.next = Math.max(this.next, Date.now()) + this.options.minGapMs
      if (wait > 0) await sleep(wait)
      try {
        const res = await this.options.fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(this.options.timeoutMs),
        })
        if (res.status === 429 || res.status >= 500) {
          last = new RpcError(`the node answered ${res.status}`, res.status)
          await sleep(Math.min(8_000, Math.max(500 * 2 ** attempt, Number(res.headers.get('retry-after') ?? 0) * 1000)))
          continue
        }
        if (!res.ok && !(res.headers.get('content-type') ?? '').includes('json')) throw new RpcError(`the node answered ${res.status}`, -res.status)
        const body = (await res.json()) as { result?: T; error?: { message?: string; code?: number; data?: unknown } }
        if (body.error) throw new RpcError(String(body.error.message ?? 'the node refused the request').slice(0, 300), body.error.code, body.error.data)
        if (!('result' in body)) throw new RpcError('the node sent an unknown answer')
        return body.result as T
      } catch (e) {
        last = e
        if (e instanceof RpcError && e.code !== undefined && e.code < 0) {
          // The node understood and said no. Another node may still know the answer, asking the same one again will not help.
          break
        }
        await sleep(200 * 2 ** attempt)
      }
    }
    throw last instanceof Error ? last : new RpcError('no node answered')
  }
}
