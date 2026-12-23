// Makes small Solana programs in the current format, so tests know exactly what is in them.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { anchorTag } from '../src/program/findings.ts'
import { murmur3 } from '../src/program/sbpf.ts'

const ix = (op: number, dst = 0, src = 0, off = 0, imm = 0) => {
  const b = Buffer.alloc(8)
  b[0] = op
  b[1] = (src << 4) | dst
  b.writeInt16LE(off, 2)
  b.writeInt32LE(imm | 0, 4)
  return b
}
const wide = (dst: number, v: bigint) => Buffer.concat([ix(0x18, dst, 0, 0, Number(BigInt.asIntN(32, v))), ix(0, 0, 0, 0, Number(BigInt.asIntN(32, v >> 32n)))])

export interface Source {
  /** Instructions the program logs, Anchor style. */
  instructions?: string[]
  texts?: string[]
  /** Numbers used one after another in a function of their own. */
  numbers?: number[]
  /** Long constants, like the parts of an address. */
  long?: bigint[]
  addresses?: Buffer[]
  /** Addresses the number function points to, like a wallet that receives fees. */
  keys?: Buffer[]
  extra?: Buffer
  /** Adds functions, so that comparing has something to count. */
  filler?: number
  /** Instructions with a function of their own: it logs the name, holds these numbers and, when `shared`, calls the number function. */
  handlers?: { name: string; numbers: number[]; shared?: boolean }[]
}

/** entry: logs each text by address and length, compares each tag, then calls the number function. */
export function buildProgram(s: Source): Uint8Array {
  const texts = [...(s.instructions ?? []).map(i => `Instruction: ${i}`), ...(s.texts ?? [])]
  let ro = Buffer.alloc(16, 0xee)
  const at: number[] = []
  const own = (s.handlers ?? []).map(h => ({ ...h, text: `Instruction: ${h.name}`, at: 0 }))
  for (const h of own) {
    h.at = ro.length
    ro = Buffer.concat([ro, Buffer.from(h.text)])
  }
  for (const t of texts) {
    at.push(ro.length)
    ro = Buffer.concat([ro, Buffer.from(t)])
  }
  for (const a of s.addresses ?? []) ro = Buffer.concat([ro, Buffer.alloc(3, 0xaa), a])
  const keys = (s.keys ?? []).map(k => {
    ro = Buffer.concat([ro, Buffer.alloc(Math.max(0, 512 - ro.length), 0xee), k])
    return ro.length - 32
  })
  if (s.extra) ro = Buffer.concat([ro, s.extra])
  ro = Buffer.concat([ro, Buffer.alloc((8 - (ro.length % 8)) % 8)])

  const code: Buffer[] = []
  const count = () => code.reduce((n, b) => n + b.length / 8, 0)
  const calls: { at: number; to: string }[] = []
  const call = (to: string) => {
    calls.push({ at: count(), to })
    code.push(ix(0x85, 0, 1, 0, 0))
  }
  const fn: Record<string, number> = { entry: 0 }
  texts.forEach((t, i) => {
    code.push(wide(1, BigInt(at[i]!)), ix(0xb7, 2, 0, 0, Buffer.byteLength(t)))
    call('log')
  })
  for (const i of s.instructions ?? []) code.push(wide(3, anchorTag(i)))
  call('math')
  for (let i = 0; i < (s.filler ?? 0); i++) call(`f${i}`)
  for (const h of own) call(`h:${h.name}`)
  code.push(ix(0xb7, 0, 0, 0, 0), ix(0x95))
  for (const h of own) {
    fn[`h:${h.name}`] = count()
    code.push(wide(1, BigInt(h.at)), ix(0xb7, 2, 0, 0, Buffer.byteLength(h.text)))
    call('log')
    for (const n of h.numbers) code.push(ix(0xb7, 4, 0, 0, n), ix(0x0f, 0, 4))
    if (h.shared) call('math')
    code.push(ix(0x95))
  }
  fn.log = count()
  code.push(ix(0x85, 0, 0, 0, murmur3('sol_log_')), ix(0x95))
  fn.math = count()
  for (const n of s.numbers ?? [25]) code.push(ix(0xb7, 4, 0, 0, n), ix(0x0f, 0, 4), ix(0x67, 0, 0, 0, 1))
  for (const k of keys) code.push(wide(3, BigInt(k)), ix(0x79, 4, 3))
  for (const n of s.long ?? []) code.push(wide(5, n), ix(0x0f, 0, 5))
  code.push(ix(0x95))
  for (let i = 0; i < (s.filler ?? 0); i++) {
    fn[`f${i}`] = count()
    for (let k = 0; k < 6; k++) code.push(ix(0xb7, (i + k) % 9, 0, 0, i * 7 + k), ix(0x7b, 10, (i + k) % 9, -8 * (k + 1)), ix(0x79, k, 10, -8 * (k + 1)))
    code.push(ix(0x95))
  }
  const text = Buffer.concat(code)
  for (const c of calls) text.writeInt32LE(fn[c.to]! - c.at - 1, c.at * 8 + 4)

  const head = Buffer.alloc(64)
  head.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1])
  head.writeUInt16LE(3, 16)
  head.writeUInt16LE(247, 18)
  head.writeUInt32LE(1, 20)
  head.writeBigUInt64LE(1n << 32n, 24)
  head.writeBigUInt64LE(64n, 32)
  head.writeUInt32LE(3, 48)
  head.writeUInt16LE(64, 52)
  head.writeUInt16LE(56, 54)
  head.writeUInt16LE(2, 56)
  const seg = (flags: number, off: number, addr: bigint, size: number) => {
    const p = Buffer.alloc(56)
    p.writeUInt32LE(1, 0)
    p.writeUInt32LE(flags, 4)
    p.writeBigUInt64LE(BigInt(off), 8)
    p.writeBigUInt64LE(addr, 16)
    p.writeBigUInt64LE(addr, 24)
    p.writeBigUInt64LE(BigInt(size), 32)
    p.writeBigUInt64LE(BigInt(size), 40)
    return p
  }
  return new Uint8Array(Buffer.concat([head, seg(4, 176, 0n, ro.length), seg(1, 176 + ro.length, 1n << 32n, text.length), ro, text]))
}

export const fixture = (n: string): Uint8Array => new Uint8Array(Buffer.concat([gunzipSync(readFileSync(new URL(`../../packages/core/test/fixtures/${n}.bin.gz`, import.meta.url))), Buffer.alloc(64)]))
