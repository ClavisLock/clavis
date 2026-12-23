import { API_ADDRESS, SITE_ADDRESS } from 'clavis-sdk'

/** Addresses. `NEXT_PUBLIC_` values are written into the pages when the site is built. */
export const API = (process.env.NEXT_PUBLIC_API_URL ?? API_ADDRESS).replace(/\/+$/, '')
export const SITE = (process.env.NEXT_PUBLIC_SITE_URL ?? SITE_ADDRESS).replace(/\/+$/, '')
export const GITHUB = process.env.NEXT_PUBLIC_GITHUB_URL || 'https://github.com/ClavisLock/clavis'
export const X = process.env.NEXT_PUBLIC_X_URL || 'https://x.com/ClavisLock'
/** Solana nodes the pages ask, separated by commas. Without it the public ones. */
export const NODES = (process.env.NEXT_PUBLIC_NODES ?? '').split(',').filter(Boolean)
/** Page of the extension in a browser store. Until there is one, the site hands out the file itself. */
export const STORE = process.env.NEXT_PUBLIC_EXTENSION_URL ?? ''

/** Apps shown on the front page, picked because most people on Solana know them. */
export const KNOWN = [
  ['JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', 'Jupiter'],
  ['KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD', 'Kamino'],
  ['6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', 'Pump.fun'],
  ['CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK', 'Raydium CLMM'],
  ['whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc', 'Orca'],
  ['LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo', 'Meteora DLMM'],
] as const
