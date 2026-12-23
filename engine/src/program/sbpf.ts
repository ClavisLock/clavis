import { createHash } from 'node:crypto'
import { dataAt, type ProgramFile } from './elf.ts'

/** Names of Solana's system calls by the number the compiler writes into the code (murmur3 of the name). */
const SYSCALL_NAMES = [
  'abort', 'sol_panic_', 'sol_log_', 'sol_log_64_', 'sol_log_compute_units_', 'sol_log_pubkey', 'sol_log_data', 'sol_create_program_address', 'sol_try_find_program_address', 'sol_sha256', 'sol_keccak256',
  'sol_blake3', 'sol_secp256k1_recover', 'sol_curve_validate_point', 'sol_curve_group_op', 'sol_curve_multiscalar_mul', 'sol_curve_pairing_map', 'sol_curve_decompress', 'sol_get_clock_sysvar',
  'sol_get_epoch_schedule_sysvar', 'sol_get_fees_sysvar', 'sol_get_rent_sysvar', 'sol_get_epoch_rewards_sysvar', 'sol_get_last_restart_slot', 'sol_get_sysvar', 'sol_memcpy_', 'sol_memmove_', 'sol_memcmp_',
  'sol_memset_', 'sol_invoke_signed_c', 'sol_invoke_signed_rust', 'sol_alloc_free_', 'sol_set_return_data', 'sol_get_return_data', 'sol_get_processed_sibling_instruction', 'sol_get_stack_height',
  'sol_alt_bn128_group_op', 'sol_alt_bn128_compression', 'sol_big_mod_exp', 'sol_poseidon', 'sol_remaining_compute_units', 'sol_get_epoch_stake',
]

export function murmur3(text: string): number {
  const b = Buffer.from(text)
  let h = 0
  const mix = (k: number) => {
    k = Math.imul(k, 0xcc9e2d51)
    k = (k << 15) | (k >>> 17)
    return Math.imul(k, 0x1b873593)
  }
  let i = 0
  for (; i + 4 <= b.length; i += 4) {
    h ^= mix(b.readUInt32LE(i))
    h = (h << 13) | (h >>> 19)
    h = (Math.imul(h, 5) + 0xe6546b64) | 0
  }
  let k = 0
  for (let j = b.length - 1; j >= i; j--) k = (k << 8) | b[j]!
  if (b.length > i) h ^= mix(k)
  h ^= b.length
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}
const SYSCALLS = new Map(SYSCALL_NAMES.map(n => [murmur3(n), n]))

const CALL = 0x85
const CALLX = 0x8d
const LDDW = 0x18
const HOR64 = 0xf7
const MOV_IMM = 0xb7
const MOV32_IMM = 0xb4

export interface CodeFunction {
  start: number
  end: number
  /** Same text of instructions, with calls and data addresses replaced by what they point to. */
  hash: string
  /** Same as `hash` with every plain number left out: equal here but not above means only numbers changed. */
  shape: string
  /** Starts of the functions it calls. */
  calls: number[]
}

export interface TextRef {
  text: string
  /** Function the text is used in. */
  fn: number
}

export interface Disassembly {
  count: number
  functions: CodeFunction[]
  syscalls: string[]
  /** Text whose exact length the code states. */
  texts: TextRef[]
  /** Every 64 bit number the code loads. */
  wide: Set<bigint>
}

const isText = (b: Uint8Array) => {
  let letters = 0
  for (const c of b) {
    if (c !== 9 && c !== 10 && (c < 32 || c > 126)) return false
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) letters++
  }
  return letters * 3 >= b.length
}

export function disassemble(p: ProgramFile): Disassembly {
  const n = Math.floor(p.text.length / 8)
  const t = p.text
  const view = new DataView(t.buffer, t.byteOffset, t.byteLength)
  const op = (i: number) => t[i * 8]!
  const imm = (i: number) => view.getInt32(i * 8 + 4, true)
  const wideAt = (i: number): bigint => (i + 1 < n ? (BigInt(imm(i) >>> 0) | (BigInt(imm(i + 1) >>> 0) << 32n)) : BigInt(imm(i) >>> 0))
  const callTarget = (i: number): number | null => {
    if (p.relocations.has(p.textAddr + i * 8)) return null
    const src = t[i * 8 + 1]! >> 4
    if (p.sbpf >= 3 && src !== 1) return null
    if (imm(i) === -1) return null
    const to = i + 1 + imm(i)
    return to >= 0 && to < n ? to : null
  }
  const syscallAt = (i: number): string | null => p.relocations.get(p.textAddr + i * 8) ?? (p.sbpf >= 3 && t[i * 8 + 1]! >> 4 === 1 ? null : (SYSCALLS.get(imm(i) >>> 0) ?? null))

  // Functions start at the entry point and wherever a call or a stored code address points.
  const starts = new Set<number>([0])
  if (p.entry < n) starts.add(p.entry)
  const inText = (address: number): number | null => {
    for (const base of p.dataBase ? [p.dataBase + p.textAddr, p.textAddr] : [p.textAddr]) {
      const at = (address - base) / 8
      if (Number.isInteger(at) && at >= 0 && at < n) return at
    }
    return null
  }
  const syscalls = new Set<string>()
  const wide = new Set<bigint>()
  for (let i = 0; i < n; i++) {
    const o = op(i)
    if (o === CALL) {
      const to = callTarget(i)
      if (to !== null) starts.add(to)
      const s = syscallAt(i)
      if (s) syscalls.add(s)
    } else if (o === LDDW) {
      const w = wideAt(i)
      wide.add(w)
      if (w < 1n << 40n) {
        const to = p.sbpf >= 3 ? inText(Number(w)) : null
        if (to !== null) starts.add(to)
      }
      i++
    }
  }
  const order = [...starts].sort((a, b) => a - b)
  const functions: CodeFunction[] = []
  const texts: TextRef[] = []
  const seenText = new Set<string>()
  const note = (address: number, length: number, fn: number) => {
    if (length < 3 || length > 600) return
    const d = dataAt(p, address, length)
    if (!d || !isText(d)) return
    const text = Buffer.from(d).toString('latin1')
    const key = `${fn}:${text}`
    if (seenText.has(key) || texts.length > 20_000) return
    seenText.add(key)
    texts.push({ text, fn })
  }
  const describe = (w: bigint): { full: string; shape: string } => {
    if (w > 0xffn && w < 1n << 40n) {
      const d = dataAt(p, Number(w), 16) ?? dataAt(p, Number(w), 4)
      if (d) return { full: `@${Buffer.from(d).toString('hex')}`, shape: '@' }
      if (inText(Number(w)) !== null) return { full: '&fn', shape: '&fn' }
    }
    return { full: `#${w.toString(16)}`, shape: '#' }
  }

  for (let k = 0; k < order.length; k++) {
    const start = order[k]!
    const end = order[k + 1] ?? n
    const full = createHash('sha1')
    const shape = createHash('sha1')
    // values the last few instructions put into registers, to find (address, length) pairs of texts
    const calls = new Set<number>()
    const reg: ({ address: number; at: number } | { length: number; at: number } | undefined)[] = []
    for (let i = start; i < end; i++) {
      const o = op(i)
      const regs = t[i * 8 + 1]!
      const off = view.getInt16(i * 8 + 2, true)
      const dst = regs & 15
      if (o === LDDW) {
        const w = wideAt(i)
        const d = describe(w)
        full.update(`${o}:${dst}:${d.full};`)
        shape.update(`${o}:${dst}:${d.shape};`)
        if (w < 1n << 40n) reg[dst] = { address: Number(w), at: i }
        i++
        continue
      }
      if (o === CALL) {
        const to = callTarget(i)
        if (to !== null) calls.add(to)
        const s = syscallAt(i) ?? (to !== null ? 'fn' : `x${imm(i)}`)
        full.update(`call:${s};`)
        shape.update(`call:${s};`)
        for (const [a, l] of [[1, 2], [2, 3], [3, 4]] as const) {
          const x = reg[a]
          const y = reg[l]
          if (x && y && 'address' in x && 'length' in y && i - x.at < 24 && i - y.at < 24) note(x.address, y.length, start)
        }
        reg.length = 0
        continue
      }
      if (o === CALLX) reg.length = 0
      if ((o === MOV_IMM || o === MOV32_IMM) && imm(i) >= 0) {
        reg[dst] = { length: imm(i), at: i }
      } else if ((o & 7) === 7 || (o & 7) === 4 || (o & 7) === 1) reg[dst] = undefined
      const jump = (o & 7) === 5
      full.update(`${o}:${regs}:${off}:${jump || !(o & 8) || (o & 7) !== 7 ? imm(i) : ''};`)
      shape.update(`${o}:${regs}:${off};`)
    }
    functions.push({ start, end, hash: full.digest('hex').slice(0, 16), shape: shape.digest('hex').slice(0, 16), calls: [...calls] })
  }
  // Rust also keeps texts as (address, length) pairs inside the data.
  for (const r of p.regions) {
    const dv = new DataView(r.data.buffer, r.data.byteOffset, r.data.byteLength)
    const first = (8 - (r.addr % 8)) % 8
    for (let at = first; at + 16 <= r.data.length; at += 8) {
      const len = dv.getBigUint64(at + 8, true)
      if (len < 3n || len > 600n) continue
      let address = dv.getBigUint64(at, true)
      // the older format keeps the address in the upper half until the program is loaded
      if (p.sbpf < 3 && (address & 0xffffffffn) === 0n) address >>= 32n
      if (address > 0n && address < 1n << 40n) note(Number(address), Number(len), -1)
    }
  }
  return { count: n, functions, syscalls: [...syscalls].sort(), texts, wide }
}

/** Plain numbers of one function in order, to say which number became which. */
export function numbersOf(p: ProgramFile, f: CodeFunction): { value: bigint; wide: boolean }[] {
  const view = new DataView(p.text.buffer, p.text.byteOffset, p.text.byteLength)
  const out: { value: bigint; wide: boolean }[] = []
  for (let i = f.start; i < f.end; i++) {
    const o = p.text[i * 8]!
    if (o === LDDW) {
      out.push({ value: BigInt(view.getUint32(i * 8 + 4, true)) | (BigInt(i + 1 < f.end ? view.getUint32(i * 8 + 12, true) : 0) << 32n), wide: true })
      i++
    } else if (i + 1 < f.end && p.text[(i + 1) * 8] === HOR64) {
      // one format loads long numbers in two halves
      out.push({ value: BigInt(view.getUint32(i * 8 + 4, true)) | (BigInt(view.getUint32(i * 8 + 12, true)) << 32n), wide: true })
      i++
    } else if (o !== CALL && o !== CALLX) out.push({ value: BigInt(view.getInt32(i * 8 + 4, true)), wide: false })
  }
  return out
}

/** Sorted sample of short instruction patterns, to pair functions that were edited. */
export function sketch(p: ProgramFile, f: CodeFunction): Uint32Array {
  const t = p.text
  const seen = new Set<number>()
  for (let i = f.start; i + 3 < f.end; i++) {
    let h = 2166136261
    for (let j = 0; j < 4; j++) {
      h = Math.imul(h ^ t[(i + j) * 8]!, 16777619)
      h = Math.imul(h ^ (t[(i + j) * 8]! === CALL ? 0 : t[(i + j) * 8 + 2]!), 16777619)
    }
    seen.add(h >>> 0)
  }
  return new Uint32Array([...seen].sort((a, b) => a - b).slice(0, 64))
}

export function similarity(a: Uint32Array, b: Uint32Array): number {
  if (!a.length || !b.length) return 0
  const n = Math.min(64, Math.max(a.length, b.length))
  let i = 0
  let j = 0
  let same = 0
  let taken = 0
  while (taken < n && (i < a.length || j < b.length)) {
    const x = a[i] ?? Infinity
    const y = b[j] ?? Infinity
    if (x === y) {
      same++
      i++
      j++
    } else if (x < y) i++
    else j++
    taken++
  }
  return same / taken
}
