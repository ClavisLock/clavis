import { isAddress } from '@clavis/core'
import { type SolanaNode, NodeError } from '../chain/node.ts'
import { ApiError } from './http.ts'

type Check = (p: any[]) => boolean
const options = (o: unknown, keys: string[]) => o === undefined || (typeof o === 'object' && o !== null && Object.keys(o).every(k => keys.includes(k)))
const READ = ['encoding', 'commitment', 'dataSlice', 'minContextSlot']

/** Questions a visitor may ask a Solana node through us. All of them only read. Nothing can be sent. */
const ALLOWED: Record<string, { check: Check; cost: number }> = {
  getSlot: { check: p => options(p[0], ['commitment']), cost: 1 },
  getAccountInfo: { check: p => isAddress(p[0]) && options(p[1], READ), cost: 2 },
  getMultipleAccounts: { check: p => Array.isArray(p[0]) && p[0].length <= 100 && p[0].every(isAddress) && options(p[1], READ), cost: 2 },
  getSignaturesForAddress: { check: p => isAddress(p[0]) && options(p[1], ['limit', 'before', 'until', 'commitment']) && (p[1]?.limit ?? 1000) <= 200, cost: 3 },
  getTransaction: { check: p => typeof p[0] === 'string' && p[0].length < 100 && options(p[1], ['encoding', 'commitment', 'maxSupportedTransactionVersion']), cost: 3 },
  getRecentPerformanceSamples: { check: p => p[0] === undefined || (Number.isInteger(p[0]) && p[0] <= 60), cost: 1 },
  getLatestBlockhash: { check: p => options(p[0], ['commitment']), cost: 1 },
  simulateTransaction: { check: p => typeof p[0] === 'string' && p[0].length < 8000 && options(p[1], ['encoding', 'commitment', 'sigVerify', 'replaceRecentBlockhash', 'innerInstructions', 'accounts']), cost: 4 },
}

/** Passes questions on to the same nodes the engine uses. Nothing about them is stored. */
export class Relay {
  private kept = new Map<string, { until: number; value: Promise<unknown> }>()
  constructor(private readonly node: SolanaNode) {}

  cost(body: any): number {
    return ALLOWED[body?.method]?.cost ?? 1
  }

  async ask(body: any): Promise<unknown> {
    const rule = typeof body?.method === 'string' && Object.hasOwn(ALLOWED, body.method) ? ALLOWED[body.method] : undefined
    const params = body?.params ?? []
    const answer = (more: object) => ({ jsonrpc: '2.0', id: typeof body?.id === 'string' || typeof body?.id === 'number' ? body.id : null, ...more })
    if (!rule) return answer({ error: { code: -32601, message: 'Clavis passes on questions that read one account or transaction. Use your own node for this one.' } })
    if (!Array.isArray(params) || params.length > 2 || !rule.check(params)) return answer({ error: { code: -32602, message: 'These parameters are not allowed here.' } })
    try {
      return answer({ result: await this.shared(body.method, params) })
    } catch (e) {
      if (e instanceof NodeError && e.code !== undefined && e.code < 0) return answer({ error: { code: e.code, message: e.message } })
      throw new ApiError(502, 'node-down', 'The Solana nodes did not answer. Try again in a moment.')
    }
  }

  /** Two visitors who ask the same thing at the same moment share one answer. */
  private shared(method: string, params: unknown[]): Promise<unknown> {
    const keep = method === 'getSlot' ? 800 : method === 'getRecentPerformanceSamples' ? 60_000 : method === 'getTransaction' ? 30_000 : 0
    const key = JSON.stringify([method, params])
    const t = Date.now()
    const hit = this.kept.get(key)
    if (hit && hit.until > t) return hit.value
    const value = this.node.call(method, params, 0)
    this.kept.set(key, { until: t + Math.max(keep, 300), value })
    value.catch(() => this.kept.delete(key))
    if (this.kept.size > 500) for (const [k, v] of this.kept) if (v.until <= t || this.kept.size > 400) this.kept.delete(k)
    return value
  }
}
