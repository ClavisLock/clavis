import { sha256 as nobleSha256 } from '@noble/hashes/sha2'

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const MAP = new Map([...ALPHABET].map((c, i) => [c, i]))

export function base58encode(bytes: Uint8Array): string {
  let zeros = 0
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++
  const digits: number[] = []
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i]!
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j]! << 8
      digits[j] = carry % 58
      carry = (carry / 58) | 0
    }
    while (carry) {
      digits.push(carry % 58)
      carry = (carry / 58) | 0
    }
  }
  let out = '1'.repeat(zeros)
  for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET[digits[i]!]
  return out
}

export function base58decode(text: string): Uint8Array {
  let zeros = 0
  while (zeros < text.length && text[zeros] === '1') zeros++
  const out: number[] = []
  for (let i = zeros; i < text.length; i++) {
    const value = MAP.get(text[i]!)
    if (value === undefined) throw new Error('not base58')
    let carry = value
    for (let j = 0; j < out.length; j++) {
      carry += out[j]! * 58
      out[j] = carry & 255
      carry >>= 8
    }
    while (carry) {
      out.push(carry & 255)
      carry >>= 8
    }
  }
  const bytes = new Uint8Array(zeros + out.length)
  for (let i = 0; i < out.length; i++) bytes[zeros + i] = out[out.length - 1 - i]!
  return bytes
}

/** True for the base58 text of exactly 32 bytes, written the one normal way. */
export function isAddress(text: unknown): text is string {
  if (typeof text !== 'string' || text.length < 32 || text.length > 44) return false
  try {
    const bytes = base58decode(text)
    return bytes.length === 32 && base58encode(bytes) === text
  } catch {
    return false
  }
}

export function addressBytes(address: string): Uint8Array {
  if (!isAddress(address)) throw new Error(`not a Solana address: ${String(address).slice(0, 60)}`)
  return base58decode(address)
}

export function toHex(bytes: Uint8Array): string {
  let out = ''
  for (const b of bytes) out += b.toString(16).padStart(2, '0')
  return out
}

export function fromHex(hex: string): Uint8Array {
  if (!/^([0-9a-f]{2})*$/i.test(hex)) throw new Error('not hex')
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

export function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

export function fromBase64(text: string): Uint8Array {
  const raw = atob(text)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export const sha256 = (bytes: Uint8Array): Uint8Array => nobleSha256(bytes)
export const sha256hex = (bytes: Uint8Array | string): string =>
  toHex(nobleSha256(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes))

export function u64le(value: bigint | number): Uint8Array {
  const v = BigInt(value)
  if (v < 0n || v >= 1n << 64n) throw new Error('number out of range')
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, v, true)
  return out
}

export function i64le(value: bigint | number): Uint8Array {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigInt64(0, BigInt(value), true)
  return out
}

export function u32le(value: number): Uint8Array {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value, true)
  return out
}

export const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)

/** Reader with bounds checks, for bytes that come from outside. */
export class Reader {
  at = 0
  constructor(readonly bytes: Uint8Array) {}
  get left() {
    return this.bytes.length - this.at
  }
  take(n: number): Uint8Array {
    if (n < 0 || n > this.left) throw new Error('transaction bytes end too early')
    const out = this.bytes.slice(this.at, this.at + n)
    this.at += n
    return out
  }
  u8(): number {
    return this.take(1)[0]!
  }
  u16(): number {
    return view(this.take(2)).getUint16(0, true)
  }
  u32(): number {
    return view(this.take(4)).getUint32(0, true)
  }
  u64(): bigint {
    return view(this.take(8)).getBigUint64(0, true)
  }
  /** Solana's compact length: 1 to 3 bytes, only the shortest form is accepted. */
  short(): number {
    let value = 0
    for (let i = 0; i < 3; i++) {
      const b = this.u8()
      value |= (b & 127) << (7 * i)
      if (!(b & 128)) {
        if (i > 0 && b === 0) throw new Error('length is not in its shortest form')
        if (value > 0xffff) throw new Error('length too large')
        return value
      }
    }
    throw new Error('length too large')
  }
}

export function shortLength(n: number): Uint8Array {
  if (n < 0 || n > 0xffff) throw new Error('length too large')
  const out: number[] = []
  do {
    let b = n & 127
    n >>= 7
    if (n) b |= 128
    out.push(b)
  } while (n)
  return new Uint8Array(out)
}
