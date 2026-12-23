/*
 * Reads Solana program files. They are written by strangers, so every read is bounds checked and nothing is executed here.
 * Two layouts exist: the older one with sections and relocations, and the current one (version 3) with fixed segments.
 */

export class ProgramFormatError extends Error {
  override name = 'ProgramFormatError'
}

export interface Region {
  name: string
  addr: number
  data: Uint8Array
}

export interface ProgramFile {
  sbpf: number
  /** Instruction index of the entry point. */
  entry: number
  text: Uint8Array
  /** Address of the first instruction. */
  textAddr: number
  /** Read only data by address, code not included. */
  regions: Region[]
  /** Address of the code slot -> name of the system call, only in the older layout. */
  relocations: Map<number, string>
  /** What a data pointer has to be reduced by to become a region address. */
  dataBase: number
}

const MAX_FILE = 11 * 1024 * 1024
const CODE_START = 0x1_0000_0000

export function readProgram(bytes: Uint8Array): ProgramFile {
  if (bytes.length > MAX_FILE) throw new ProgramFormatError('file is too large')
  // Zero bytes at the end are cut before hashing; the header may still point into them.
  const b = new Uint8Array(bytes.length + 64)
  b.set(bytes)
  const v = new DataView(b.buffer)
  const need = (at: number, n: number) => {
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(n) || at < 0 || n < 0 || at + n > b.length) throw new ProgramFormatError('the file points outside itself')
  }
  const u16 = (at: number) => (need(at, 2), v.getUint16(at, true))
  const u32 = (at: number) => (need(at, 4), v.getUint32(at, true))
  const u64 = (at: number) => {
    need(at, 8)
    const n = v.getBigUint64(at, true)
    if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new ProgramFormatError('a number in the file is out of range')
    return Number(n)
  }
  const cut = (at: number, n: number) => (need(at, n), b.subarray(at, at + n))
  const name = (at: number) => {
    let out = ''
    for (let i = at; i < Math.min(b.length, at + 80) && b[i]; i++) out += String.fromCharCode(b[i]!)
    return out
  }

  if (b[0] !== 0x7f || b[1] !== 0x45 || b[2] !== 0x4c || b[3] !== 0x46 || b[4] !== 2) throw new ProgramFormatError('not a program file')
  const sbpf = u32(48)
  const entryAddr = u64(24)

  if (sbpf >= 3) {
    const phoff = u64(32)
    const count = u16(56)
    if (count > 16) throw new ProgramFormatError('too many segments')
    const regions: Region[] = []
    let text: Uint8Array | null = null
    for (let i = 0; i < count; i++) {
      const p = phoff + i * 56
      if (u32(p) !== 1) continue
      const flags = u32(p + 4)
      const data = cut(u64(p + 8), u64(p + 32))
      const addr = u64(p + 16)
      if (flags & 1) text = data
      else regions.push({ name: 'rodata', addr, data })
    }
    if (!text) throw new ProgramFormatError('no code in the file')
    return { sbpf, entry: Math.max(0, Math.floor((entryAddr - CODE_START) / 8)), text, textAddr: CODE_START, regions, relocations: new Map(), dataBase: 0 }
  }

  const shoff = u64(40)
  const shnum = u16(60)
  if (shnum > 64) throw new ProgramFormatError('too many sections')
  const strings = u64(shoff + u16(62) * 64 + 24)
  const sections = Array.from({ length: shnum }, (_, i) => {
    const s = shoff + i * 64
    return { name: name(strings + u32(s)), type: u32(s + 4), addr: u64(s + 16), off: u64(s + 24), size: u64(s + 32), link: u32(s + 40) }
  })
  const code = sections.find(s => s.name === '.text')
  if (!code) throw new ProgramFormatError('no code in the file')
  const regions = sections.filter(s => ['.rodata', '.data.rel.ro', '.eh_frame'].includes(s.name) && s.type === 1).map(s => ({ name: s.name.slice(1), addr: s.addr, data: cut(s.off, s.size) }))
  const relocations = new Map<number, string>()
  const dynsym = sections.find(s => s.type === 11)
  const dynstr = dynsym && sections[dynsym.link]
  if (dynsym && dynstr)
    for (const r of sections.filter(s => s.type === 9 && s.name === '.rel.dyn'))
      for (let i = 0; i + 16 <= Math.min(r.size, 16 * 400_000); i += 16) {
        const at = r.off + i
        if (u32(at + 8) !== 10) continue
        const symbol = dynsym.off + u32(at + 12) * 24
        need(symbol, 24)
        relocations.set(u64(at), name(dynstr.off + u32(symbol)))
      }
  return { sbpf, entry: Math.max(0, Math.floor((entryAddr - code.addr) / 8)), text: cut(code.off, code.size), textAddr: code.addr, regions, relocations, dataBase: CODE_START }
}

/** Bytes at a data address, or null when the address is not in the read only data. */
export function dataAt(p: ProgramFile, address: number, length: number): Uint8Array | null {
  for (const base of p.dataBase ? [p.dataBase, 0] : [0]) {
    const a = address - base
    for (const r of p.regions) if (a >= r.addr && a - r.addr + length <= r.data.length) return r.data.subarray(a - r.addr, a - r.addr + length)
  }
  return null
}
