import { ed25519 } from '@noble/curves/ed25519'
import { addressBytes, base58encode, concat, sha256, sha256hex, view } from './bytes.js'
import { UPGRADEABLE_LOADER } from './programs.js'

const PDA_MARKER = new TextEncoder().encode('ProgramDerivedAddress')

function onCurve(bytes: Uint8Array): boolean {
  try {
    ed25519.ExtendedPoint.fromHex(bytes, true)
    return true
  } catch {
    return false
  }
}

export function findProgramAddress(seeds: Uint8Array[], program: string): [address: string, bump: number] {
  const id = addressBytes(program)
  for (let bump = 255; bump >= 0; bump--) {
    const hash = sha256(concat(...seeds, new Uint8Array([bump]), id, PDA_MARKER))
    if (!onCurve(hash)) return [base58encode(hash), bump]
  }
  throw new Error('no program address')
}

const cache = new Map<string, string>()

/** The account that holds an app's code, its deploy slot and its upgrade key. */
export function programDataAddress(program: string): string {
  let found = cache.get(program)
  if (!found) {
    found = findProgramAddress([addressBytes(program)], UPGRADEABLE_LOADER)[0]
    if (cache.size > 5000) cache.clear()
    cache.set(program, found)
  }
  return found
}

export const PROGRAM_DATA_HEADER = 45
export const BUFFER_HEADER = 37

export type LoaderAccount =
  | { kind: 'program'; programData: string }
  | { kind: 'programData'; slot: number; authority: string | null }
  | { kind: 'buffer'; authority: string | null }
  | { kind: 'closed' }

/** Reads the header of an account owned by the upgradeable loader. Returns null when it is not one. */
export function parseLoaderAccount(data: Uint8Array): LoaderAccount | null {
  if (data.length < 4) return null
  const type = view(data).getUint32(0, true)
  const key = (at: number): string | null | undefined => {
    if (data.length < at + 1) return undefined
    if (data[at] === 0) return null
    if (data[at] !== 1 || data.length < at + 33) return undefined
    return base58encode(data.subarray(at + 1, at + 33))
  }
  if (type === 0) return { kind: 'closed' }
  if (type === 1) {
    const authority = key(4)
    return authority === undefined ? null : { kind: 'buffer', authority }
  }
  if (type === 2) return data.length >= 36 ? { kind: 'program', programData: base58encode(data.subarray(4, 36)) } : null
  if (type === 3) {
    if (data.length < 13) return null
    const slot = Number(view(data).getBigUint64(4, true))
    const authority = key(12)
    return authority === undefined || !Number.isSafeInteger(slot) ? null : { kind: 'programData', slot, authority }
  }
  return null
}

/** SHA-256 of the code without the zero bytes that fill the account, the same way solana-verify does it. */
export function hashCode(code: Uint8Array): string {
  let end = code.length
  while (end > 0 && code[end - 1] === 0) end--
  return sha256hex(code.subarray(0, end))
}

export function trimCode(code: Uint8Array): Uint8Array {
  let end = code.length
  while (end > 0 && code[end - 1] === 0) end--
  return code.subarray(0, end)
}
