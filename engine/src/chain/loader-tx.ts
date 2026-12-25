import { base58decode, UPGRADEABLE_LOADER, view } from '@clavis/core'

/** A transaction as the node returns it with `encoding: "json"`. */
export interface NodeTransaction {
  slot: number
  blockTime: number | null
  transaction: {
    signatures: string[]
    message: { accountKeys: string[]; header: { numRequiredSignatures: number; numReadonlySignedAccounts?: number; numReadonlyUnsignedAccounts?: number }; instructions: RawInstruction[] }
  }
  meta: {
    err: unknown
    preBalances?: number[]
    postBalances?: number[]
    logMessages?: string[] | null
    innerInstructions?: { index: number; instructions: RawInstruction[] }[] | null
    loadedAddresses?: { writable: string[]; readonly: string[] } | null
    preTokenBalances?: TokenBalance[] | null
    postTokenBalances?: TokenBalance[] | null
  }
}
interface RawInstruction {
  programIdIndex: number
  accounts: number[]
  data: string
  stackHeight?: number | null
}
export interface TokenBalance {
  accountIndex: number
  mint: string
  owner?: string
  programId?: string
  uiTokenAmount?: { amount: string; decimals: number }
}

export interface FlatInstruction {
  program: string
  accounts: string[]
  data: Uint8Array
}

export const keysOf = (tx: NodeTransaction): string[] => [...tx.transaction.message.accountKeys, ...(tx.meta.loadedAddresses?.writable ?? []), ...(tx.meta.loadedAddresses?.readonly ?? [])]

/** May this transaction write to the account at this place of `keysOf`? */
export function writableAt(tx: NodeTransaction, i: number): boolean {
  const { accountKeys, header: h } = tx.transaction.message
  if (i < 0) return false
  if (i < h.numRequiredSignatures) return i < h.numRequiredSignatures - (h.numReadonlySignedAccounts ?? 0)
  if (i < accountKeys.length) return i < accountKeys.length - (h.numReadonlyUnsignedAccounts ?? 0)
  return i < accountKeys.length + (tx.meta.loadedAddresses?.writable.length ?? 0)
}

/** Every instruction in the order it ran, those made by other apps included. */
export function flatten(tx: NodeTransaction, only?: string): FlatInstruction[] {
  const keys = keysOf(tx)
  const out: FlatInstruction[] = []
  const add = (i: RawInstruction) => {
    const program = keys[i.programIdIndex]
    if (!program || (only && program !== only)) return
    out.push({ program, accounts: i.accounts.map(a => keys[a] ?? ''), data: base58decode(i.data) })
  }
  tx.transaction.message.instructions.forEach((ix, n) => {
    add(ix)
    for (const g of tx.meta.innerInstructions ?? []) if (g.index === n) g.instructions.forEach(add)
  })
  return out
}

export type LoaderAction =
  | { kind: 'start'; upload: string; authority: string | null }
  | { kind: 'write'; upload: string; offset: number; bytes: Uint8Array }
  | { kind: 'deploy'; pda: string; program: string; upload: string; authority: string }
  | { kind: 'upgrade'; pda: string; program: string; upload: string; authority: string }
  /** `agreed`: the new key signed for it too. Without that, anybody can hand their app to a key they do not hold. */
  | { kind: 'authority'; account: string; from: string; to: string | null; agreed: boolean }
  | { kind: 'extend'; pda: string; program: string; bytes: number }
  | { kind: 'close'; account: string }

export function loaderActions(tx: NodeTransaction): LoaderAction[] {
  return flatten(tx, UPGRADEABLE_LOADER).flatMap((i): LoaderAction[] => {
    if (i.data.length < 4) return []
    const a = i.accounts
    const v = view(i.data)
    switch (v.getUint32(0, true)) {
      case 0:
        return [{ kind: 'start', upload: a[0]!, authority: a[1] ?? null }]
      case 1:
        return i.data.length >= 16 ? [{ kind: 'write', upload: a[0]!, offset: v.getUint32(4, true), bytes: i.data.subarray(16) }] : []
      case 2:
        return [{ kind: 'deploy', pda: a[1]!, program: a[2]!, upload: a[3]!, authority: a[7]! }]
      case 3:
        return [{ kind: 'upgrade', pda: a[0]!, program: a[1]!, upload: a[2]!, authority: a[6]! }]
      case 4:
      case 7:
        return [{ kind: 'authority', account: a[0]!, from: a[1]!, to: a[2] ?? null, agreed: v.getUint32(0, true) === 7 }]
      case 5:
        return [{ kind: 'close', account: a[0]! }]
      case 6:
      case 9:
        return i.data.length >= 8 ? [{ kind: 'extend', pda: a[0]!, program: a[1]!, bytes: v.getUint32(4, true) }] : []
      default:
        return []
    }
  })
}
