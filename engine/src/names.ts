import { cleanText } from '@clavis/core'
import type { Db } from './db.ts'
import type { SecurityText } from './program/findings.ts'
import { cleanLink } from './sources.ts'

/*
 * Names are never guessed. Three sources count, in this order:
 *  - `list`: this short list, each entry checked against the team's own documentation
 *  - `security`: the name in the program's own security.txt, part of the code its key holder deployed
 *  - `interface`: the name in the interface file on chain, written by the key holder
 * Everything else is shown by its address.
 */
const LIST: Record<string, { name: string; site: string }> = {
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: { name: 'Jupiter', site: 'https://jup.ag' },
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': { name: 'Pump.fun', site: 'https://pump.fun' },
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: { name: 'PumpSwap', site: 'https://pump.fun' },
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': { name: 'Raydium AMM', site: 'https://raydium.io' },
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: { name: 'Raydium CLMM', site: 'https://raydium.io' },
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: { name: 'Raydium CPMM', site: 'https://raydium.io' },
  LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj: { name: 'Raydium LaunchLab', site: 'https://raydium.io' },
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: { name: 'Orca Whirlpools', site: 'https://www.orca.so' },
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: { name: 'Meteora DLMM', site: 'https://www.meteora.ag' },
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: { name: 'Meteora Dynamic AMM', site: 'https://www.meteora.ag' },
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: { name: 'Meteora DAMM v2', site: 'https://www.meteora.ag' },
  dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: { name: 'Meteora DBC', site: 'https://www.meteora.ag' },
  KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD: { name: 'Kamino Lend', site: 'https://kamino.com' },
  MarBmsSgKXdrN1egZf5sqe1TMai9K1rChYNDJgjq7aD: { name: 'Marinade', site: 'https://marinade.finance' },
  dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH: { name: 'Drift', site: 'https://www.drift.trade' },
  MFv2hWf31Z9kbCa1snEPYctwafyhdvnV7FZnsebVacA: { name: 'marginfi', site: 'https://www.marginfi.com' },
  PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY: { name: 'Phoenix', site: 'https://www.phoenix.trade' },
  SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf: { name: 'Squads v4', site: 'https://squads.so' },
  metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s: { name: 'Metaplex Token Metadata', site: 'https://www.metaplex.com' },
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: { name: 'Token Program', site: 'https://www.solana-program.com' },
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: { name: 'Token Extensions', site: 'https://www.solana-program.com' },
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: { name: 'Associated Token Account', site: 'https://www.solana-program.com' },
  L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95: { name: 'Lighthouse', site: 'https://github.com/Jac0xb/lighthouse' },
}

export interface AppName {
  name: string
  source: 'list' | 'security' | 'interface'
  site: string | null
}

const pretty = (name: string) => cleanText(name.replace(/[_-]+/g, ' '), 40)

/** Names that people know belong to the apps on the list. Another app that uses one in its own files is shown by address. */
const GENERIC = new Set(['Token', 'Associated'])
/** Letters and digits that look alike become one. */
const fold = (name: string) => name.normalize('NFKD').toLowerCase().replace(/0/g, 'o').replace(/[1|i]/g, 'l').replace(/5/g, 's').replace(/[^a-z0-9]/g, '')
const TAKEN = new Set(Object.values(LIST).flatMap(l => [l.name, l.name.split(' ')[0]!]).filter(n => !GENERIC.has(n)).map(fold))
export const imitates = (name: string): boolean => {
  const plain = fold(name)
  const back = [...plain].reverse().join('')
  return TAKEN.has(plain) || TAKEN.has(back) || [...TAKEN].some(t => t.length >= 5 && plain.includes(t))
}

export function findName(program: string, security: SecurityText | null, idlName: string | undefined): AppName | null {
  const own = LIST[program]
  if (own) return { name: own.name, source: 'list', site: own.site }
  const site = security?.project_url ? cleanLink(security.project_url) : null
  if (security?.name) {
    const name = pretty(security.name)
    if (/[a-z]/i.test(name) && !/[^\x20-\x7e]/.test(name) && !imitates(name)) return { name, source: 'security', site }
  }
  if (idlName) {
    const name = pretty(idlName)
    if (name.length > 2 && !/[^\x20-\x7e]/.test(name) && !imitates(name)) return { name, source: 'interface', site }
  }
  return null
}

export function saveName(db: Db, program: string, found: AppName | null) {
  db.prepare('update programs set name = ?, name_source = ? where program = ?').run(found?.name ?? null, found?.source ?? null, program)
  if (found?.site) db.prepare("insert into sources (program, kind, body, seen_at) values (?, 'site', ?, unixepoch()) on conflict (program, kind) do update set body = excluded.body").run(program, JSON.stringify(found.site))
}

export const seedNames = (db: Db) => {
  for (const [program, x] of Object.entries(LIST)) saveName(db, program, { name: x.name, source: 'list', site: x.site })
}

export function nameMap(db: Db, addresses: string[]): Map<string, string> {
  const get = db.prepare('select name from programs where program = ?')
  return new Map(addresses.flatMap(a => {
    const r = get.get(a) as { name: string | null } | undefined
    return r?.name ? [[a, r.name] as [string, string]] : []
  }))
}
