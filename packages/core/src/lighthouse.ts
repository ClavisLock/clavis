import { addressBytes, base58encode, concat, i64le, Reader, u64le, view } from './bytes.js'
import { spanHash } from './settings.js'

/*
 * Instruction data for the Lighthouse program (L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95), written by hand so the lock has no
 * large dependencies. The tests compare every form byte for byte with the official lighthouse-sdk.
 */

const EQUAL = 0
const LESS_OR_EQUAL = 5
const GREATER_OR_EQUAL = 4
const LOG_SILENT = 0

const DATA = 2
const DATA_MULTI = 3
const INFO = 5
const INFO_MULTI = 6
const BYTES = 11
const DATA_HASH = 8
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

/** Numbers in seven bit groups, the way Lighthouse writes places and lengths. */
function compact(n: number): Uint8Array {
  const out: number[] = []
  do {
    const rest = Math.floor(n / 128)
    out.push((n % 128) | (rest ? 128 : 0))
    n = rest
  } while (n)
  return new Uint8Array(out)
}
function readCompact(r: Reader): number {
  let n = 0
  for (let i = 0; i < 5; i++) {
    const b = r.u8()
    n += (b & 127) * 128 ** i
    if (b < 128) {
      if (i && !b) throw new Error('a number is written longer than needed')
      return n
    }
  }
  throw new Error('a number is too large')
}

/**
 * Checks that parts of an account hold exactly these bytes. Short parts are written out, long ones as their hash (Keccak-256),
 * whichever is smaller. The answer is one instruction, or two when both forms are used.
 */
export function accountCheck(spans: { at: number; data: Uint8Array }[]): Uint8Array[] {
  if (!spans.length) throw new Error('nothing to check')
  const written: Uint8Array[] = []
  const hashed: Uint8Array[] = []
  for (const s of spans) {
    const plain = concat(compact(s.at), new Uint8Array([BYTES]), compact(s.data.length), s.data, new Uint8Array([EQUAL]))
    const hash = concat(new Uint8Array([DATA_HASH]), spanHash(s.data), compact(s.at), compact(s.data.length))
    if (plain.length <= hash.length) written.push(plain)
    else hashed.push(hash)
  }
  const pack = (one: number, many: number, parts: Uint8Array[]) => (!parts.length ? [] : [parts.length === 1 ? concat(new Uint8Array([one, LOG_SILENT]), parts[0]!) : concat(new Uint8Array([many, LOG_SILENT, parts.length]), ...parts)])
  return [...pack(DATA, DATA_MULTI, written), ...pack(INFO, INFO_MULTI, hashed)]
}

/** The network's slot must be this one or later. */
export const clockSlotCheck = (slot: number): Uint8Array =>
  concat(new Uint8Array([CLOCK, LOG_SILENT, CLOCK_SLOT]), u64le(slot), new Uint8Array([GREATER_OR_EQUAL]))

/** The network's time must be this second or earlier. */
export const clockTimeCheck = (unixSeconds: number): Uint8Array =>
  concat(new Uint8Array([CLOCK, LOG_SILENT, CLOCK_TIME]), i64le(unixSeconds), new Uint8Array([LESS_OR_EQUAL]))

export type DecodedCheck =
  | { kind: 'programData'; slot?: number; authority?: string | null }
  /** Parts of an account that must hold these bytes, or bytes with this hash. */
  | { kind: 'account'; parts: { at: number; length: number; data?: Uint8Array; hash?: Uint8Array }[] }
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
    if (type === DATA || type === DATA_MULTI || type === INFO || type === INFO_MULTI) {
      const parts: Extract<DecodedCheck, { kind: 'account' }>['parts'] = []
      const many = type === DATA || type === INFO ? 1 : r.u8()
      for (let i = 0; i < many; i++) {
        if (type === DATA || type === DATA_MULTI) {
          const at = readCompact(r)
          if (r.u8() !== BYTES) return null
          const length = readCompact(r)
          const data = r.take(length)
          if (r.u8() !== EQUAL) return null
          parts.push({ at, length, data })
        } else {
          if (r.u8() !== DATA_HASH) return null
          const hash = r.take(32)
          parts.push({ at: readCompact(r), length: readCompact(r), hash })
        }
      }
      return r.left || !parts.length ? null : { kind: 'account', parts }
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
