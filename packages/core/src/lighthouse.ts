import { addressBytes, base58encode, concat, i64le, Reader, u64le, view } from './bytes.js'

/*
 * Instruction data for the Lighthouse program (L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95), written by hand so the lock has no
 * large dependencies. The tests compare every form byte for byte with the official lighthouse-sdk.
 */

const EQUAL = 0
const LESS_OR_EQUAL = 5
const GREATER_OR_EQUAL = 4
const LOG_SILENT = 0

const UPGRADEABLE = 13
const UPGRADEABLE_MULTI = 14
const CLOCK = 15

const PROGRAM_DATA = 3
const FIELD_AUTHORITY = 0
const FIELD_SLOT = 1
const CLOCK_SLOT = 0
const CLOCK_TIME = 4

const slotCheck = (slot: number) => concat(new Uint8Array([PROGRAM_DATA, FIELD_SLOT]), u64le(slot), new Uint8Array([EQUAL]))

const authorityCheck = (authority: string | null) =>
  authority === null
    ? new Uint8Array([PROGRAM_DATA, FIELD_AUTHORITY, 0, EQUAL])
    : concat(new Uint8Array([PROGRAM_DATA, FIELD_AUTHORITY, 1]), addressBytes(authority), new Uint8Array([EQUAL]))

/** Checks on an app's ProgramData account: its deploy slot, its upgrade key, or both. */
export function programDataCheck(check: { slot?: number; authority?: string | null }): Uint8Array {
  const parts: Uint8Array[] = []
  if (check.slot !== undefined) parts.push(slotCheck(check.slot))
  if (check.authority !== undefined) parts.push(authorityCheck(check.authority))
  if (!parts.length) throw new Error('nothing to check')
  return parts.length === 1
    ? concat(new Uint8Array([UPGRADEABLE, LOG_SILENT]), parts[0]!)
    : concat(new Uint8Array([UPGRADEABLE_MULTI, LOG_SILENT, parts.length]), ...parts)
}

/** The network's slot must be this one or later. */
export const clockSlotCheck = (slot: number): Uint8Array =>
  concat(new Uint8Array([CLOCK, LOG_SILENT, CLOCK_SLOT]), u64le(slot), new Uint8Array([GREATER_OR_EQUAL]))

/** The network's time must be this second or earlier. */
export const clockTimeCheck = (unixSeconds: number): Uint8Array =>
  concat(new Uint8Array([CLOCK, LOG_SILENT, CLOCK_TIME]), i64le(unixSeconds), new Uint8Array([LESS_OR_EQUAL]))

export type DecodedCheck =
  | { kind: 'programData'; slot?: number; authority?: string | null }
  | { kind: 'clockSlot'; slot: number }
  | { kind: 'clockTime'; time: number }

/** Reads back the checks this package writes. Returns null for every other Lighthouse instruction. */
export function decodeCheck(data: Uint8Array): DecodedCheck | null {
  try {
    const r = new Reader(data)
    const type = r.u8()
    r.u8()
    if (type === CLOCK) {
      const field = r.u8()
      const raw = r.take(8)
      const op = r.u8()
      if (r.left) return null
      if (field === CLOCK_SLOT && op === GREATER_OR_EQUAL) return { kind: 'clockSlot', slot: Number(view(raw).getBigUint64(0, true)) }
      if (field === CLOCK_TIME && op === LESS_OR_EQUAL) return { kind: 'clockTime', time: Number(view(raw).getBigInt64(0, true)) }
      return null
    }
    if (type !== UPGRADEABLE && type !== UPGRADEABLE_MULTI) return null
    const count = type === UPGRADEABLE ? 1 : r.u8()
    const out: { kind: 'programData'; slot?: number; authority?: string | null } = { kind: 'programData' }
    for (let i = 0; i < count; i++) {
      if (r.u8() !== PROGRAM_DATA) return null
      const field = r.u8()
      if (field === FIELD_SLOT) out.slot = Number(r.u64())
      else if (field === FIELD_AUTHORITY) out.authority = r.u8() ? base58encode(r.take(32)) : null
      else return null
      if (r.u8() !== EQUAL) return null
    }
    return r.left ? null : out
  } catch {
    return null
  }
}

/**
 * Which part of a check failed, from Lighthouse's error code: 6001 for a single check, 6400 + n for part n of a combined
 * one. Other codes of the program (an account that is gone or has another shape) count as part 0. Null for foreign codes.
 */
export const failedPart = (code: number): number | null => (code >= 6400 && code < 6416 ? code - 6400 : code >= 6001 && code < 6100 ? 0 : null)
