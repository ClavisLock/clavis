import { type Approval, type Clavis, fromBase64, isAddress, type LockOutcome, parseTransaction } from 'clavis-sdk'

/**
 * A swap that only goes through approved apps. The route comes from Jupiter's public service, which looks at most pools on Solana.
 * Clavis takes nothing for it, and Clavis never sees the swap. The lock goes into the transaction before a wallet is asked to sign.
 */
const SERVICE = 'https://lite-api.jup.ag'
export const ROUTER = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'

export interface Token {
  mint: string
  symbol: string
  name: string
  decimals: number
  icon: string | null
  /** On the list of tokens that were looked at by people. A name alone proves nothing. */
  known: boolean
}
export const SOL: Token = { mint: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Solana', decimals: 9, icon: null, known: true }
export const USDC: Token = { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', name: 'USD Coin', decimals: 6, icon: null, known: true }

export interface Quote {
  inputMint: string
  outputMint: string
  inAmount: string
  outAmount: string
  /** The least that arrives. Below that the swap fails. */
  otherAmountThreshold: string
  slippageBps: number
  priceImpactPct: string
  routePlan: { swapInfo: { label: string; ammKey: string } }[]
}
export interface SwapAsk {
  from: string
  to: string
  /** In the smallest unit. */
  amount: bigint
  slippageBps: number
}

export class SwapError extends Error {
  override name = 'SwapError'
}

async function ask<T>(path: string, body?: unknown, tries = 3): Promise<T> {
  let res: Response
  try {
    res = await fetch(SERVICE + path, { signal: AbortSignal.timeout(15_000), ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  } catch {
    throw new SwapError('The route service does not answer right now. Try again in a moment.')
  }
  const j = (await res.json().catch(() => null)) as any
  if (res.status === 429 && tries > 0) {
    await new Promise(r => setTimeout(r, 1500 * (4 - tries)))
    return ask(path, body, tries - 1)
  }
  if (res.status === 429) throw new SwapError('The route service wants a short pause. Try again in a few seconds.')
  if (!res.ok || !j || j.error || j.errorCode) throw Object.assign(new SwapError(typeof j?.error === 'string' ? j.error.slice(0, 160) : 'There is no route for this swap.'), { code: String(j?.errorCode ?? res.status) })
  return j as T
}

const readToken = (t: any): Token | null =>
  isAddress(t?.id) && Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 18
    ? { mint: t.id, symbol: String(t.symbol ?? '').slice(0, 14) || t.id.slice(0, 4), name: String(t.name ?? '').slice(0, 40), decimals: t.decimals, icon: typeof t.icon === 'string' && t.icon.startsWith('https://') ? t.icon : null, known: t.isVerified === true }
    : null
export async function findTokens(text: string): Promise<Token[]> {
  const list = await ask<unknown[]>(`/tokens/v2/search?query=${encodeURIComponent(text.trim())}`)
  return (Array.isArray(list) ? list : []).map(readToken).filter((t): t is Token => !!t).slice(0, 12)
}
export async function tokenOf(mint: string): Promise<Token> {
  if (mint === SOL.mint) return SOL
  if (mint === USDC.mint) return USDC
  const t = (await findTokens(mint)).find(x => x.mint === mint)
  if (!t) throw new SwapError('This token is not known to the route service.')
  return t
}

let labels: Promise<Map<string, string>> | null = null
/** Which app stands behind each name the route service uses. */
const names = () =>
  (labels ??= ask<Record<string, string>>('/swap/v1/program-id-to-label').then(
    o => new Map(Object.entries(o)),
    e => {
      labels = null
      throw e
    },
  ))

const NO_ROUTE = /NO_ROUTES|COULD_NOT_FIND|TOKEN_NOT_TRADABLE|NOT_SUPPORTED|400|404/
function quote(a: SwapAsk, dexes: string[] | null, room: number): Promise<Quote> {
  const p = new URLSearchParams({ inputMint: a.from, outputMint: a.to, amount: a.amount.toString(), slippageBps: String(a.slippageBps), maxAccounts: String(room), restrictIntermediateTokens: 'true' })
  if (dexes) p.set('dexes', dexes.join(','))
  return ask<Quote>(`/swap/v1/quote?${p}`)
}

export type Plan =
  | { ok: true; quote: Quote; transaction: Uint8Array; outcome: Extract<LockOutcome<Uint8Array>, { ok: true }> }
  /** Apps that have to be approved, or looked at again, before this swap can run. */
  | { ok: false; quote: Quote; outcome: Extract<LockOutcome<Uint8Array>, { ok: false; code: 'not-approved' | 'changed' }> }

/** Accounts a route may use. The lock needs room too, so a route that fills the transaction is asked for again in a smaller size. */
const ROOM = [40, 30, 22, 16]

/** Looks for a route through approved apps, builds the transaction and puts the lock in. Only then is there something to sign. */
export async function planSwap(clavis: Clavis, a: SwapAsk, wallet: string, approvals: Approval[]): Promise<Plan> {
  if (a.from === a.to) throw new SwapError('Choose two different tokens.')
  if (a.amount <= 0n || a.amount > 0xffffffffffffffffn) throw new SwapError('Type an amount first.')
  const known = await names()
  const mine = [...new Set(approvals.map(x => known.get(x.program)).filter((l): l is string => !!l))]
  let last = 'This swap does not fit into a transaction together with the lock.'
  for (const room of ROOM) {
    let q: Quote | null = null
    try {
      q = mine.length ? await quote(a, mine, room).catch(e => { if (NO_ROUTE.test((e as { code?: string }).code ?? '')) return null; throw e }) : null
      // no way through approved apps: show which ones a normal route needs
      q ??= await quote(a, null, room)
    } catch (e) {
      if (room === ROOM[0]) throw e
      break
    }
    check(q, a)
    const r = await ask<{ swapTransaction?: string }>('/swap/v1/swap', { quoteResponse: q, userPublicKey: wallet, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: 1_000_000, priorityLevel: 'high' } } })
    if (typeof r.swapTransaction !== 'string') throw new SwapError('The route service sent no transaction.')
    const bytes = fromBase64(r.swapTransaction)
    const t = parseTransaction(bytes)
    // it may ask for this wallet's signature and for nobody else's
    if (t.signatures.length !== 1 || t.accounts[0] !== wallet) throw new SwapError('The route service sent a transaction that is not for this wallet alone.')
    const outcome = await clavis.lock(bytes)
    if (outcome.ok) return { ok: true, quote: q, transaction: outcome.transaction, outcome }
    if (outcome.code === 'not-approved' || outcome.code === 'changed') return { ok: false, quote: q, outcome }
    last = outcome.message
    if (outcome.code !== 'too-big' && outcome.code !== 'too-many') break
  }
  throw new SwapError(last)
}

/** The answer has to be about the question. */
function check(q: Quote, a: SwapAsk) {
  const least = BigInt(q.otherAmountThreshold)
  const out = BigInt(q.outAmount)
  if (q.inputMint !== a.from || q.outputMint !== a.to || BigInt(q.inAmount) !== a.amount || q.slippageBps !== a.slippageBps || least > out || least < (out * BigInt(10_000 - a.slippageBps)) / 10_000n - 1n) throw new SwapError('The route service answered something else than was asked.')
}

/** "1.25" with 9 decimals becomes 1250000000. null when it is not a number. */
export function toUnits(text: string, decimals: number): bigint | null {
  const m = /^(\d{0,15})(?:[.,](\d*))?$/.exec(text.trim())
  if (!m || (!m[1] && !m[2]) || (m[2]?.length ?? 0) > decimals) return null
  return BigInt((m[1] || '0') + (m[2] ?? '').padEnd(decimals, '0'))
}
export function fromUnits(units: string | bigint, decimals: number, most = 6): string {
  const s = String(units).padStart(decimals + 1, '0')
  const whole = s.slice(0, s.length - decimals)
  const part = decimals ? s.slice(-decimals) : ''
  const keep = whole.length > 4 ? 2 : whole === '0' ? Math.max(most, (part.match(/^0*/)?.[0].length ?? 0) + 4) : most
  const rest = part.slice(0, keep).replace(/0+$/, '')
  return whole.replace(/\B(?=(\d{3})+$)/g, ',') + (rest ? `.${rest}` : '')
}
