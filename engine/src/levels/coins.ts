import type { MoneyMove } from '@clavis/core'
import type { NodeTransaction } from '../chain/loader-tx.ts'
import { keysOf } from '../chain/loader-tx.ts'
import type { Move } from '../program/replay.ts'

/** Coins whose addresses are known for certain. Every other token is shown by its address, because anybody can take a name. */
const SYMBOLS: Record<string, string> = {
  SOL: 'SOL',
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC',
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo': 'PYUSD',
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: 'mSOL',
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: 'JitoSOL',
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: 'JUP',
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: 'BONK',
  '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R': 'RAY',
}
const WSOL = 'So11111111111111111111111111111111111111112'

export const symbolOf = (mint: string): string | null => SYMBOLS[mint] ?? null
/** What was paid comes first. */
export const shown = (moves: Pick<Move, 'mint' | 'amount' | 'decimals'>[]): MoneyMove[] =>
  moves.filter(m => m.amount !== '0').map(m => ({ mint: m.mint, symbol: symbolOf(m.mint), decimals: m.decimals, amount: m.amount })).sort((a, b) => Number(a.amount.startsWith('-') ? 0 : 1) - Number(b.amount.startsWith('-') ? 0 : 1))

/** What one wallet really paid and received in a transaction, from the balances before and after that Solana keeps with it. The network fee is left out. */
export function realMoves(tx: NodeTransaction & { meta: { fee?: number } }, wallet: string): Move[] {
  const out = new Map<string, Move>()
  const add = (mint: string, amount: bigint, decimals: number) => {
    const m = out.get(mint) ?? { owner: wallet, mint, amount: '0', decimals }
    out.set(mint, { ...m, amount: (BigInt(m.amount) + amount).toString() })
  }
  const i = keysOf(tx).indexOf(wallet)
  const [pre, post] = [tx.meta.preBalances?.[i], tx.meta.postBalances?.[i]]
  if (i >= 0 && pre !== undefined && post !== undefined) add('SOL', BigInt(post) - BigInt(pre) + (i === 0 ? BigInt(tx.meta.fee ?? 0) : 0n), 9)
  for (const [list, sign] of [[tx.meta.preTokenBalances, -1n], [tx.meta.postTokenBalances, 1n]] as const)
    for (const b of list ?? []) if (b.owner === wallet && b.uiTokenAmount) add(b.mint === WSOL ? 'SOL' : b.mint, sign * BigInt(b.uiTokenAmount.amount), b.uiTokenAmount.decimals)
  return [...out.values()].filter(m => m.amount !== '0')
}

/** The deposit for one new token account. A few of them, or a tip, are not a side of a swap. */
const DEPOSIT = 2_039_280n
const side = (m: Move): boolean => {
  if (m.mint !== 'SOL') return true
  const n = BigInt(m.amount)
  const size = n < 0n ? -n : n
  return size > 3n * DEPOSIT + 200_000n || size % DEPOSIT >= 200_000n
}
/** Something went out and something else came in. */
export function isSwap(moves: Move[]): boolean {
  const real = moves.filter(side)
  return real.some(m => m.amount.startsWith('-')) && real.some(m => !m.amount.startsWith('-'))
}
