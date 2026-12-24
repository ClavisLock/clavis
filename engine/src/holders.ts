import { addressBytes, base58encode, findProgramAddress, fromBase64, Reader, u32le } from '@clavis/core'
import { ed25519 } from '@noble/curves/ed25519'
import { createHash } from 'node:crypto'
import { keysOf, type NodeTransaction } from './chain/loader-tx.ts'
import type { SolanaNode } from './chain/node.ts'
import { type Db, now } from './db.ts'

const SQUADS_V4 = 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf'
const SQUADS_V3 = 'SMPLecH534NA9acpos4G6x7uf3LWbCAwZQE9e8ZekMu'

export type Holder =
  | { kind: 'nobody' }
  /** One key can sign for it. */
  | { kind: 'wallet'; address: string }
  /** A team wallet: `needed` of `members` have to agree. */
  | { kind: 'team'; address: string; needed: number; members: number; delaySeconds: number; wallet: string; service: string }
  /** An address only a program can sign for, and the rules behind it are not known to us. */
  | { kind: 'program'; address: string; by?: string }

const seed = (s: string) => new TextEncoder().encode(s)

export const hasPrivateKey = (address: string): boolean => {
  try {
    ed25519.ExtendedPoint.fromHex(addressBytes(address), true)
    return true
  } catch {
    return false
  }
}

const v4Vault = (wallet: string, index: number) => findProgramAddress([seed('multisig'), addressBytes(wallet), seed('vault'), new Uint8Array([index])], SQUADS_V4)[0]
const v3Vault = (wallet: string, index: number) => findProgramAddress([seed('squad'), addressBytes(wallet), u32le(index), seed('authority')], SQUADS_V3)[0]

export function readTeamWallet(data: Uint8Array, service: 'v3' | 'v4'): { needed: number; members: number; delaySeconds: number; people: string } | null {
  try {
    const r = new Reader(data)
    r.take(8)
    let needed: number
    let delaySeconds = 0
    if (service === 'v4') {
      r.take(64)
      needed = r.u16()
      delaySeconds = r.u32()
      r.take(16)
      if (r.u8()) r.take(32)
      r.u8()
    } else {
      needed = r.u16()
      r.take(2 + 4 + 4 + 1 + 32 + 1)
    }
    const members = r.u32()
    if (needed < 1 || members < 1 || members > 1000 || needed > members) return null
    // who they are, as a hash of the sorted list, only to notice when somebody is swapped for somebody else
    let people = ''
    try {
      const list = Array.from({ length: members }, () => {
        const key = base58encode(r.take(32))
        if (service === 'v4') r.u8()
        return key
      })
      people = createHash('sha256').update(list.sort().join()).digest('hex').slice(0, 32)
    } catch {
      // the numbers alone still count
    }
    return { needed, members, delaySeconds, people }
  } catch {
    return null
  }
}

/** Finds the team wallet behind an address, using accounts that were used together with it. The address itself proves the match. */
export async function teamWalletFrom(node: SolanaNode, address: string, candidates: string[], priority = 2): Promise<Holder | null> {
  for (const c of new Set(candidates)) {
    if (!c || c === address) continue
    let service: 'v3' | 'v4' | null = null
    for (let i = 0; i < 4 && !service; i++) if (v4Vault(c, i) === address) service = 'v4'
    for (let i = 1; i < 5 && !service; i++) if (v3Vault(c, i) === address) service = 'v3'
    if (!service) continue
    const a = await node.call<{ value: { data: [string, string]; owner: string } | null }>('getAccountInfo', [c, { encoding: 'base64' }], priority)
    if (!a.value || a.value.owner !== (service === 'v4' ? SQUADS_V4 : SQUADS_V3)) continue
    const t = readTeamWallet(fromBase64(a.value.data[0]), service)
    if (t) return { kind: 'team', address, needed: t.needed, members: t.members, delaySeconds: t.delaySeconds, wallet: c, service: `Squads ${service}` }
  }
  return null
}

export function savedHolder(db: Db, authority: string | null): Holder | null {
  if (authority === null) return { kind: 'nobody' }
  const row = db.prepare('select body from holders where authority = ?').get(authority) as { body: string } | undefined
  if (row) return JSON.parse(row.body) as Holder
  return hasPrivateKey(authority) ? { kind: 'wallet', address: authority } : { kind: 'program', address: authority }
}

export async function findHolder(db: Db, node: SolanaNode, authority: string, tx?: NodeTransaction, priority = 2): Promise<Holder> {
  let found: Holder | null = null
  if (hasPrivateKey(authority)) found = { kind: 'wallet', address: authority }
  if (!found && tx) found = await teamWalletFrom(node, authority, keysOf(tx), priority)
  if (!found) {
    // Deploys come first: whoever wants to change the code has to bring the team wallet along. Other transactions that only
    // mention the address (often spam) come after.
    const pdas = (db.prepare('select pda from programs where authority = ? and closed = 0 order by used desc, slot desc limit 2').all(authority) as { pda: string }[]).map(r => r.pda)
    const list: string[] = []
    for (const address of [...pdas, authority]) {
      const sigs = await node.call<{ signature: string; err: unknown }[]>('getSignaturesForAddress', [address, { limit: 15 }], priority)
      list.push(...sigs.filter(x => !x.err).slice(0, 3).map(x => x.signature))
    }
    let by: string | undefined
    for (const signature of new Set(list)) {
      const s = { signature }
      const t = await node.call<NodeTransaction | null>('getTransaction', [s.signature, { encoding: 'json', maxSupportedTransactionVersion: 1 }], priority)
      if (!t) continue
      found = await teamWalletFrom(node, authority, keysOf(t), priority)
      if (found) break
      if (keysOf(t).includes('GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw')) by = 'SPL Governance'
    }
    found ??= { kind: 'program', address: authority, ...(by ? { by } : {}) }
  }
  db.prepare('insert or replace into holders (authority, kind, body, checked_at) values (?, ?, ?, ?)').run(authority, found.kind, JSON.stringify(found), now())
  return found
}

export const shortAddress = (a: string) => `${a.slice(0, 4)}...${a.slice(-4)}`
export function holderText(h: Holder | null): string {
  if (!h) return 'Not known'
  switch (h.kind) {
    case 'nobody':
      return 'Nobody. The code cannot be changed any more.'
    case 'wallet':
      return `One wallet, ${shortAddress(h.address)}`
    case 'team':
      return `A team wallet, ${h.needed} of ${h.members} people${h.delaySeconds ? `, after a wait of ${Math.round(h.delaySeconds / 3600)} hours` : ''}`
    case 'program':
      return h.by ? `A program (${h.by})` : 'A program, its rules are not known to Clavis'
  }
}
export { base58encode }
