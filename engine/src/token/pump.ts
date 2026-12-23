// The parts of Pump.fun the token keeper needs, written from its public interface files (github.com/pump-fun/pump-public-docs).
import { addressBytes, base58encode, concat, findProgramAddress, SYSTEM_PROGRAM, u64le, view } from '@clavis/core'

export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'
export const PUMP_AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA'
export const PUMP_FEES = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ'
export const WSOL = 'So11111111111111111111111111111111111111112'
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const COMPUTE = 'ComputeBudget111111111111111111111111111111'

export interface Meta {
  address: string
  signer?: boolean
  writable?: boolean
}
export interface Step {
  program: string
  accounts: Meta[]
  data: Uint8Array
}

const text = (s: string) => new TextEncoder().encode(s)
export const pda = (program: string, ...seeds: (string | Uint8Array)[]) => findProgramAddress(seeds.map(s => (typeof s === 'string' ? text(s) : s)), program)[0]
export const ata = (owner: string, mint: string, tokenProgram: string) => pda(ATA, addressBytes(owner), addressBytes(tokenProgram), addressBytes(mint))
const w = (address: string): Meta => ({ address, writable: true })
const r = (address: string): Meta => ({ address })
const s = (address: string): Meta => ({ address, signer: true, writable: true })

export const GLOBAL = pda(PUMP, 'global')
export const PUMP_EVENTS = pda(PUMP, '__event_authority')
export const PUMP_FEE_CONFIG = pda(PUMP_FEES, 'fee_config', addressBytes(PUMP))
export const AMM_CONFIG = pda(PUMP_AMM, 'global_config')
export const AMM_EVENTS = pda(PUMP_AMM, '__event_authority')
export const AMM_FEE_CONFIG = pda(PUMP_FEES, 'fee_config', addressBytes(PUMP_AMM))
export const curveOf = (mint: string) => pda(PUMP, 'bonding-curve', addressBytes(mint))
export const poolOf = (mint: string) => pda(PUMP_AMM, 'pool', new Uint8Array([0, 0]), addressBytes(pda(PUMP, 'pool-authority', addressBytes(mint))), addressBytes(mint), addressBytes(WSOL))
export const curveVault = (creator: string) => pda(PUMP, 'creator-vault', addressBytes(creator))
export const poolVault = (creator: string) => pda(PUMP_AMM, 'creator_vault', addressBytes(creator))
export const sharingOf = (mint: string) => pda(PUMP_FEES, 'sharing-config', addressBytes(mint))

export interface Curve {
  tokens: bigint
  quote: bigint
  supply: bigint
  complete: boolean
  creator: string
  /** Paired with SOL. Everything else is not handled here. */
  sol: boolean
  cashback: boolean
  holderReward: boolean
  waiting: bigint
}
const key = (d: Uint8Array, at: number) => base58encode(d.subarray(at, at + 32))
const u64 = (d: Uint8Array, at: number) => (d.length >= at + 8 ? view(d).getBigUint64(at, true) : 0n)
const same = (d: Uint8Array, disc: number[]) => disc.every((b, i) => d[i] === b)
const NONE = SYSTEM_PROGRAM

export function readCurve(d: Uint8Array): Curve {
  if (d.length < 81 || !same(d, [23, 183, 248, 55, 96, 216, 172, 96])) throw new Error('That is not a bonding curve.')
  const quote = d.length >= 115 ? key(d, 83) : NONE
  return { tokens: u64(d, 8), quote: u64(d, 16), supply: u64(d, 40), complete: d[48] === 1, creator: key(d, 49), sol: quote === NONE || quote === WSOL, cashback: d[82] === 1, holderReward: d[124] === 1, waiting: u64(d, 125) }
}

export interface Pool {
  base: string
  quote: string
  baseVault: string
  quoteVault: string
  creator: string
  cashback: boolean
  /** Added to what the vault holds, may be below zero. */
  extra: bigint
  waiting: bigint
}
export function readPool(d: Uint8Array): Pool {
  if (d.length < 243 || !same(d, [241, 154, 109, 4, 17, 177, 109, 188])) throw new Error('That is not a pool.')
  const extra = d.length >= 261 ? view(d).getBigUint64(245, true) + (view(d).getBigInt64(253, true) << 64n) : 0n
  return { base: key(d, 43), quote: key(d, 75), baseVault: key(d, 139), quoteVault: key(d, 171), creator: key(d, 211), cashback: d[244] === 1, extra, waiting: u64(d, 279) }
}

/** Who gets the fees of a coin that splits them on Solana, in order. */
export function readSharing(d: Uint8Array): { address: string; bps: number }[] {
  if (d.length < 80 || !same(d, [216, 74, 9, 0, 56, 140, 93, 75])) throw new Error('That is not a list of fee receivers.')
  const v = view(d)
  const n = v.getUint32(76, true)
  if (n > 100 || d.length < 80 + n * 34) throw new Error('The list of fee receivers cannot be read.')
  return Array.from({ length: n }, (_, i) => ({ address: key(d, 80 + i * 34), bps: v.getUint16(80 + i * 34 + 32, true) }))
}

/** Pump.fun changes these wallets from time to time, so they are read from its settings account. */
export function buybackWallets(global: Uint8Array): string[] {
  if (global.length < 997 || !same(global, [167, 232, 232, 177, 200, 108, 114, 127])) throw new Error('The settings of Pump.fun cannot be read.')
  return Array.from({ length: 8 }, (_, i) => key(global, 741 + i * 32)).filter(a => a !== NONE)
}

const data = (disc: number[], ...more: Uint8Array[]) => concat(new Uint8Array(disc), ...more)

/** Moves the creator fee that waits on the curve into the vault of the creator. */
export const sweepCurve = (payer: string, mint: string, creator: string): Step => {
  const curve = curveOf(mint)
  const vault = curveVault(creator)
  return {
    program: PUMP, data: data([32, 246, 191, 52, 8, 201, 73, 186]),
    accounts: [s(payer), r(GLOBAL), r(mint), r(WSOL), r(TOKEN), r(ATA), r(SYSTEM_PROGRAM), w(curve), w(ata(curve, WSOL, TOKEN)), w(vault), w(ata(vault, WSOL, TOKEN)), r(PUMP_EVENTS), r(PUMP)],
  }
}
export const collectCurve = (creator: string): Step => {
  const vault = curveVault(creator)
  return {
    program: PUMP, data: data([207, 17, 138, 242, 4, 34, 19, 56]),
    accounts: [w(creator), w(ata(creator, WSOL, TOKEN)), w(vault), w(ata(vault, WSOL, TOKEN)), r(WSOL), r(TOKEN), r(ATA), r(SYSTEM_PROGRAM), r(PUMP_EVENTS), r(PUMP)],
  }
}
export const distribute = (payer: string, mint: string, config: string, receivers: string[]): Step => {
  const vault = curveVault(config)
  return {
    program: PUMP, data: data([255, 203, 19, 79, 244, 68, 8, 159], new Uint8Array([0])),
    accounts: [s(payer), r(mint), r(curveOf(mint)), r(config), w(vault), r(SYSTEM_PROGRAM), r(PUMP_EVENTS), r(PUMP), w(ata(vault, WSOL, TOKEN)), r(WSOL), r(TOKEN), r(ATA), ...receivers.map(w)],
  }
}
export const sweepPool = (payer: string, pool: string, p: Pool): Step => {
  const vault = poolVault(p.creator)
  return {
    program: PUMP_AMM, data: data([32, 246, 191, 52, 8, 201, 73, 186]),
    accounts: [s(payer), r(AMM_CONFIG), w(pool), r(WSOL), r(TOKEN), w(p.quoteVault), r(vault), w(ata(vault, WSOL, TOKEN)), r(SYSTEM_PROGRAM), r(ATA), r(AMM_EVENTS), r(PUMP_AMM)],
  }
}
/** Pays into the wrapped SOL account of the creator, which has to exist. */
export const collectPool = (creator: string): Step => {
  const vault = poolVault(creator)
  return {
    program: PUMP_AMM, data: data([160, 57, 89, 42, 181, 139, 43, 66]),
    accounts: [r(WSOL), r(TOKEN), r(creator), r(vault), w(ata(vault, WSOL, TOKEN)), w(ata(creator, WSOL, TOKEN)), r(AMM_EVENTS), r(PUMP_AMM)],
  }
}
/** Moves the pool side of a split coin to the curve side, from where it is paid out. */
export const poolToCurve = (payer: string, creator: string): Step => {
  const from = poolVault(creator)
  const to = curveVault(creator)
  return {
    program: PUMP_AMM, data: data([1, 33, 78, 185, 33, 67, 44, 92]),
    accounts: [s(payer), r(WSOL), r(TOKEN), r(SYSTEM_PROGRAM), r(ATA), r(creator), w(from), w(ata(from, WSOL, TOKEN)), w(to), w(ata(to, WSOL, TOKEN)), r(AMM_EVENTS), r(PUMP_AMM)],
  }
}

/** Buys an exact amount on the curve and pays at most `most` lamports, fees included. */
export const buyOnCurve = (user: string, mint: string, tokenProgram: string, buyback: string, amount: bigint, most: bigint): Step => {
  const curve = curveOf(mint)
  return {
    program: PUMP, data: data([7, 5, 29, 196, 245, 23, 101, 80], u64le(amount), u64le(most)),
    accounts: [r(GLOBAL), r(mint), r(WSOL), r(tokenProgram), r(TOKEN), w(curve), w(ata(curve, mint, tokenProgram)), w(ata(curve, WSOL, TOKEN)), s(user), w(ata(user, mint, tokenProgram)), w(ata(user, WSOL, TOKEN)),
      w(pda(PUMP, 'user_volume_accumulator', addressBytes(user))), r(PUMP_FEE_CONFIG), w(buyback), r(SYSTEM_PROGRAM), r(PUMP_EVENTS), r(PUMP)],
  }
}
/** The same in the pool, paid from the wrapped SOL account of the user. */
export const buyInPool = (user: string, pool: string, p: Pool, tokenProgram: string, buyback: string, amount: bigint, most: bigint): Step => ({
  program: PUMP_AMM, data: data([184, 23, 238, 97, 103, 197, 211, 61], u64le(amount), u64le(most)),
  accounts: [w(pool), s(user), r(AMM_CONFIG), r(p.base), r(WSOL), w(ata(user, p.base, tokenProgram)), w(ata(user, WSOL, TOKEN)), w(p.baseVault), w(p.quoteVault), r(tokenProgram), r(TOKEN), r(SYSTEM_PROGRAM),
    w(pda(PUMP_AMM, 'user_volume_accumulator', addressBytes(user))), r(AMM_FEE_CONFIG), w(ata(buyback, WSOL, TOKEN)), r(AMM_EVENTS), r(PUMP_AMM)],
})

export const makeAta = (payer: string, owner: string, mint: string, tokenProgram: string): Step => ({
  program: ATA, data: new Uint8Array([1]), accounts: [s(payer), w(ata(owner, mint, tokenProgram)), r(owner), r(mint), r(SYSTEM_PROGRAM), r(tokenProgram)],
})
export const sendSol = (from: string, to: string, lamports: bigint): Step => ({ program: SYSTEM_PROGRAM, data: concat(new Uint8Array([2, 0, 0, 0]), u64le(lamports)), accounts: [s(from), w(to)] })
export const syncSol = (account: string): Step => ({ program: TOKEN, data: new Uint8Array([17]), accounts: [w(account)] })
export const closeSol = (owner: string): Step => ({ program: TOKEN, data: new Uint8Array([9]), accounts: [w(ata(owner, WSOL, TOKEN)), w(owner), { address: owner, signer: true }] })
/** The burn of the token program itself. The supply of the mint goes down by this amount. */
export const burn = (owner: string, mint: string, tokenProgram: string, amount: bigint, decimals: number): Step => ({
  program: tokenProgram, data: concat(new Uint8Array([15]), u64le(amount), new Uint8Array([decimals])), accounts: [w(ata(owner, mint, tokenProgram)), w(mint), { address: owner, signer: true }],
})
export const compute = (units: number, price: number): Step[] => [
  { program: COMPUTE, accounts: [], data: concat(new Uint8Array([2]), u64le(units).subarray(0, 4)) },
  { program: COMPUTE, accounts: [], data: concat(new Uint8Array([3]), u64le(price)) },
]
