import { type HolderLevel, LEVEL_NAMES } from '@clavis/core'
import { isAddress } from '@clavis/core'
import type { Config } from '../config.ts'
import { log } from '../log.ts'

/** What a wallet has to hold when the host sets nothing else, in whole tokens. */
export const AMOUNTS = [250_000n, 1_000_000n, 5_000_000n, 10_000_000n] as const
/** What each level gets. The numbers on the site come from here. */
const GETS = [
  { title: 'Latch', room: 3, wallets: 0, picks: 0, votes: 1 },
  { title: 'Bolt', room: 10, wallets: 1, picks: 0, votes: 2 },
  { title: 'Gate', room: 25, wallets: 3, picks: 5, votes: 2 },
  { title: 'Keystone', room: 50, wallets: 10, picks: 5, votes: 5 },
] as const

/** 0: holds less than the first level. */
export type Rank = 0 | 1 | 2 | 3 | 4
export const LATCH = 1
export const BOLT = 2
export const GATE = 3
export const KEYSTONE = 4

/**
 * The four amounts: CLAVIS_LEVELS when it is right, else in proportion to CLAVIS_PERK_AMOUNT, which was there first and is the
 * amount for Bolt, else the table.
 */
export function amountsOf(config: Pick<Config, 'levels' | 'perkAmount'>): bigint[] {
  if (config.levels) {
    const parts = config.levels.split(',').map(s => s.trim().replace(/_/g, ''))
    if (parts.length === 4 && parts.every(p => /^[1-9]\d{0,17}$/.test(p))) {
      const n = parts.map(BigInt)
      if (n.every((x, i) => i === 0 || x > n[i - 1]!)) return n
    }
    log('warn', 'CLAVIS_LEVELS needs four whole numbers, lowest first. The usual amounts are used.')
  }
  if (/^[1-9]\d{0,17}$/.test(config.perkAmount)) {
    const bolt = BigInt(config.perkAmount)
    if (bolt >= 4n) return AMOUNTS.map(a => (a * bolt) / AMOUNTS[1])
  }
  return [...AMOUNTS]
}

export const tableOf = (amounts: bigint[]): HolderLevel[] => GETS.map((g, i) => ({ level: LEVEL_NAMES[i]!, ...g, amount: amounts[i]!.toString() }))
export const levelsOn = (config: Pick<Config, 'tokenMint'>): boolean => isAddress(config.tokenMint)
export const rankOf = (amounts: bigint[], held: bigint, decimals: number): Rank => amounts.filter(a => held >= a * 10n ** BigInt(decimals)).length as Rank
