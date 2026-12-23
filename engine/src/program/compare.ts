import { base58decode, base58encode } from '@clavis/core'
import { type Analysis, type IdlSummary, loggedNames, snake } from './findings.ts'
import { dataAt, type ProgramFile } from './elf.ts'
import { type CodeFunction, numbersOf, similarity, sketch } from './sbpf.ts'

export interface Comparison {
  v: 1
  sameCode: boolean
  size: { from: number; to: number }
  sbpf: { from: number; to: number }
  instructions: { added: string[]; removed: string[]; from: number; to: number; known: boolean }
  /** From the interface files, when both versions have one: same instruction, other accounts or inputs. */
  shape: { name: string; accounts?: { added: string[]; removed: string[] }; args?: { added: string[]; removed: string[] } }[]
  texts: { added: string[]; removed: string[] }
  /** `lines`: functions that differ only in numbers that look like line numbers of the source. They are not in `changed`. */
  functions: { same: number; changed: number; added: number; removed: number; from: number; to: number; lines?: number }
  /** Which instructions run the changed or added functions. `shared`: functions that many instructions run. Empty when the names are not logged. */
  where?: { instructions: string[]; shared: number }
  /** Functions that are equal except for numbers. */
  numbers: { from: string; to: string; texts: string[] }[]
  /** Long constants that changed, as hex. They are mostly parts of addresses and fingerprints, not amounts. */
  constants: { from: string; to: string }[]
  /** 32 bytes that look like an address, at the same place of the same function. */
  addresses?: { from: string; to: string }[]
  syscalls: { added: string[]; removed: string[] }
  mentions: { added: string[]; removed: string[] }
  security: { field: string; from: string | null; to: string | null }[]
  /** Most of the machine code moved although names and texts stayed: a sign of another compiler. */
  rebuilt: boolean
}

const LIST = 400
/** From here on a number in the code is not an amount, a limit or a share. */
const LONG = 10n ** 15n
const size = (n: bigint) => (n < 0n ? -n : n)
const hex = (n: bigint) => `0x${BigInt.asUintN(64, n).toString(16)}`
const diff = (a: string[], b: string[]) => {
  const x = new Set(a)
  const y = new Set(b)
  return { added: [...y].filter(t => !x.has(t)).slice(0, LIST), removed: [...x].filter(t => !y.has(t)).slice(0, LIST) }
}

/** Follows the calls from the function of each instruction and says which of them reach the changed functions. */
function reachedBy(b: Analysis, touched: Set<number>): Comparison['where'] {
  const named = new Map<number, Set<string>>()
  for (const t of b.asm.texts) {
    const name = t.fn >= 0 ? /^(?:IX|Instruction): ?([A-Za-z][A-Za-z0-9_]{1,60})$/.exec(t.text.trim())?.[1] : undefined
    if (name) named.set(t.fn, (named.get(t.fn) ?? new Set()).add(name))
  }
  // A function that logs several names hands out the work, it is not the code of one instruction.
  const own = [...named].filter(([, names]) => names.size === 1).map(([fn, names]) => ({ fn, name: [...names][0]! }))
  if (own.length < 2 || !touched.size) return undefined
  const calls = new Map(b.asm.functions.map(f => [f.start, f.calls]))
  const starts = new Set(named.keys())
  const users = new Map<number, Set<string>>()
  for (const { fn, name } of own) {
    const seen = new Set([fn])
    const next = [fn]
    while (next.length) {
      const at = next.pop()!
      if (touched.has(at)) users.set(at, (users.get(at) ?? new Set()).add(name))
      for (const to of calls.get(at) ?? []) if (!seen.has(to) && !starts.has(to)) seen.add(to), next.push(to)
    }
  }
  const few = Math.max(3, Math.floor(own.length * 0.15))
  const names = new Set<string>()
  let shared = 0
  for (const list of users.values()) if (list.size <= few) for (const n of list) names.add(n)
    else shared++
  return names.size || shared ? { instructions: [...names].sort().slice(0, 60), shared } : undefined
}

const isAddress = (f: ProgramFile, n: bigint): boolean => {
  if (n < 0n || n >= 1n << 40n) return false
  const at = Number(n)
  return dataAt(f, at, 1) !== null || [f.textAddr, f.textAddr + f.dataBase].some(start => at >= start && at < start + f.text.length)
}

/** The 32 bytes the code points to, when they can be an address: no text, no table, no small numbers. */
function keyAt(f: ProgramFile, at: bigint): string | null {
  const d = at > 0xffn && at < 1n << 40n ? dataAt(f, Number(at), 32) : null
  if (!d || new Set(d).size < 20 || d.every(c => c < 128)) return null
  for (let i = 0; i < 31; i++) if (d[i] === 0 && d[i + 1] === 0) return null
  return base58encode(d)
}

type Pair = readonly [bigint, bigint]
/** Compilers put two small numbers into one word. 11 and 1 become 47244640257. When only the upper one changed, that is the news. */
export const unpack = (p: Pair): Pair => {
  const [x, y] = p
  const low = x & 0xffff_ffffn
  if (x < 1n << 32n || y < 1n << 32n || low !== (y & 0xffff_ffffn) || low > 0xffffn || x >> 32n > 0xffffn || y >> 32n > 0xffffn) return p
  return [x >> 32n, y >> 32n]
}
/**
 * Rust writes the line of the source into the code wherever an error can start. One new line at the top of a file moves all of
 * them by the same step. A number counts as such a line when several different ones moved by the same small step,
 * or when its function also holds the name of a source file.
 */
function lineNumbers(a: Analysis, found: { x: CodeFunction; pairs: Pair[] | null }[]): (f: CodeFunction, n: Pair) => boolean {
  const small = ([from, to]: Pair) => from > 0n && to > 0n && from < 50_000n && to < 50_000n && size(to - from) <= 3_000n
  const steps = new Map<bigint, Set<bigint>>()
  for (const { pairs } of found) for (const n of pairs ?? []) if (small(n)) steps.set(n[1] - n[0], (steps.get(n[1] - n[0]) ?? new Set()).add(n[0]))
  const inFile = new Set(a.asm.texts.filter(t => /\.rs$/.test(t.text)).map(t => t.fn))
  return (f, n) => small(n) && ((steps.get(n[1] - n[0])?.size ?? 0) >= 3 || inFile.has(f.start))
}

/** Two texts that only differ in numbers or in how the compiler cut them are not news. */
const plain = (t: string) => t.replace(/\s+/g, ' ').trim()

export function compare(a: Analysis, b: Analysis, options: { sameCode: boolean; idlFrom?: IdlSummary | null; idlTo?: IdlSummary | null }): Comparison {
  const fa = a.findings
  const fb = b.findings
  const nameList = (x: Analysis, idl?: IdlSummary | null): string[] => {
    const own = x.findings.instructions.map(i => i.name)
    if (own.length) return own
    return idl?.instructions.map(i => i.name) ?? []
  }
  let na = nameList(a, options.idlFrom)
  let nb = nameList(b, options.idlTo)
  if (fa.instructions.length && fb.instructions.length) {
    // A name counts as gone or new only when the other file does not hold it in any form.
    const all = [...new Set([...na, ...nb])]
    na = [...new Set([...na, ...loggedNames(a.raw, all)])]
    nb = [...new Set([...nb, ...loggedNames(b.raw, all)])]
  }
  // Names from the code and from an interface file are written differently, so both sides are compared in one form.
  const known = na.length > 0 && nb.length > 0
  const names = known ? diff(na.map(snake), nb.map(snake)) : { added: [], removed: [] }
  const original = new Map([...na, ...nb].map(n => [snake(n), n]))

  const count = (list: CodeFunction[], by: 'hash' | 'shape') => {
    const m = new Map<string, CodeFunction[]>()
    for (const f of list) {
      const l = m.get(f[by])
      if (l) l.push(f)
      else m.set(f[by], [f])
    }
    return m
  }
  // 1. equal functions, 2. equal except for numbers, 3. edited functions by likeness
  let same = 0
  const pair = (left: CodeFunction[], right: CodeFunction[], by: 'hash' | 'shape') => {
    const pool = count(right, by)
    const pairs: [CodeFunction, CodeFunction][] = []
    const rest: CodeFunction[] = []
    for (const f of left) {
      const hit = pool.get(f[by])?.shift()
      if (hit) pairs.push([f, hit])
      else rest.push(f)
    }
    return { pairs, left: rest, right: [...pool.values()].flat().sort((x, y) => x.start - y.start) }
  }
  const p1 = pair(a.asm.functions, b.asm.functions, 'hash')
  same = p1.pairs.length
  const p2 = pair(p1.left.filter(f => f.end - f.start > 3), p1.right.filter(f => f.end - f.start > 3), 'shape')
  const small = { left: p1.left.filter(f => f.end - f.start <= 3).length, right: p1.right.filter(f => f.end - f.start <= 3).length }
  let changed = p2.pairs.length + Math.min(small.left, small.right)
  let left = p2.left
  let right = p2.right
  const touched = new Set(p2.pairs.map(p => p[1].start))
  if (left.length * right.length <= 6_000_000) {
    const sa = left.map(f => sketch(a.file, f))
    const sb = right.map(f => sketch(b.file, f))
    const used = new Set<number>()
    const keep: CodeFunction[] = []
    left.forEach((f, i) => {
      let best = -1
      let score = 0.45
      for (let j = 0; j < right.length; j++) {
        if (used.has(j)) continue
        const la = f.end - f.start
        const lb = right[j]!.end - right[j]!.start
        if (la > lb * 3 || lb > la * 3) continue
        const s = similarity(sa[i]!, sb[j]!)
        if (s > score) {
          score = s
          best = j
        }
      }
      if (best >= 0) {
        used.add(best)
        touched.add(right[best]!.start)
        changed++
      } else keep.push(f)
    })
    left = keep
    right = right.filter((_, j) => !used.has(j))
  }

  // Compilers cut and join texts differently, so a text is news only when the other file does not hold it at all.
  const between = diff(fa.texts, fb.texts)
  const texts = { added: between.added.filter(t => !a.raw.includes(t)).map(plain), removed: between.removed.filter(t => !b.raw.includes(t)).map(plain) }
  const total = Math.max(a.asm.functions.length, b.asm.functions.length, 1)
  const rebuilt = !options.sameCode && (fa.sbpf !== fb.sbpf || (total > 30 && same / total < 0.3 && names.added.length + names.removed.length <= Math.max(2, nb.length * 0.1)))

  const numbers: Comparison['numbers'] = []
  const constants: Comparison['constants'] = []
  const addresses: { from: string; to: string }[] = []
  let lines = 0
  if (!rebuilt) {
    // Data and code that moved to another address also look like changed numbers. Addresses are always loaded in the wide form.
    const found = p2.pairs.map(([x, y]) => {
      const nx = numbersOf(a.file, x)
      const ny = numbersOf(b.file, y)
      if (nx.length !== ny.length) return { x, y, pairs: null }
      nx.forEach((m, i) => {
        const from = m.wide && ny[i]!.wide ? keyAt(a.file, m.value) : null
        const to = from ? keyAt(b.file, ny[i]!.value) : null
        // what only moved is still somewhere in the other file
        if (from && to && from !== to && addresses.length < 20 && !addresses.some(k => k.from === from && k.to === to) && !b.raw.includes(Buffer.from(base58decode(from))) && !a.raw.includes(Buffer.from(base58decode(to)))) addresses.push({ from, to })
      })
      return { x, y, pairs: nx.flatMap((m, i) => (m.value === ny[i]!.value || (m.wide && isAddress(a.file, m.value) && isAddress(b.file, ny[i]!.value)) ? [] : [[m.value, ny[i]!.value] as const])) }
    })
    const isLine = lineNumbers(a, found)
    for (const { x, y, pairs } of found) {
      if (!pairs?.length) continue
      const real = pairs.filter(n => !isLine(x, n))
      if (!real.length) {
        lines++
        changed--
        touched.delete(y.start)
        continue
      }
      if (numbers.length >= 40) continue
      const near = [...new Set(b.asm.texts.filter(t => t.fn === y.start).map(t => t.text))].slice(0, 3)
      const long = real.some(n => n.some(v => size(v) >= LONG))
      let count = 0
      for (const [from, to] of real.map(unpack)) {
        if (size(from) >= LONG || size(to) >= LONG || (long && size(from) > 1_000_000n && size(to) > 1_000_000n)) {
          if (constants.length < 40) constants.push({ from: hex(from), to: hex(to) })
        } else if (count < 4 && !numbers.some(n => n.from === String(from) && n.to === String(to))) {
          count++
          numbers.push({ from: String(from), to: String(to), texts: near })
        }
      }
    }
  }

  for (const f of right) if (f.end - f.start > 3) touched.add(f.start)
  const where = rebuilt || options.sameCode ? undefined : reachedBy(b, touched)

  const shape: Comparison['shape'] = []
  if (options.idlFrom && options.idlTo) {
    const old = new Map(options.idlFrom.instructions.map(i => [snake(i.name), i]))
    for (const i of options.idlTo.instructions) {
      const o = old.get(snake(i.name))
      if (!o) continue
      const accounts = diff(o.accounts, i.accounts)
      const args = diff(o.args, i.args)
      const entry: Comparison['shape'][number] = { name: i.name }
      if (accounts.added.length + accounts.removed.length) entry.accounts = accounts
      if (args.added.length + args.removed.length) entry.args = args
      if (entry.accounts || entry.args) shape.push(entry)
    }
  }
  const security: Comparison['security'] = []
  for (const field of ['name', 'project_url', 'source_code', 'auditors', 'policy'] as const) {
    const from = fa.security?.[field] ?? null
    const to = fb.security?.[field] ?? null
    if (from !== to) security.push({ field, from, to })
  }
  return {
    v: 1,
    sameCode: options.sameCode,
    size: { from: fa.size, to: fb.size },
    sbpf: { from: fa.sbpf, to: fb.sbpf },
    instructions: { added: names.added.map(n => original.get(n) ?? n), removed: names.removed.map(n => original.get(n) ?? n), from: na.length, to: nb.length, known },
    shape: shape.slice(0, 100),
    texts,
    functions: { same, changed, added: right.length + Math.max(0, small.right - small.left), removed: left.length + Math.max(0, small.left - small.right), from: a.asm.functions.length, to: b.asm.functions.length, ...(lines ? { lines } : {}) },
    ...(where ? { where } : {}),
    numbers,
    constants,
    ...(addresses.length ? { addresses } : {}),
    syscalls: diff(fa.syscalls, fb.syscalls),
    mentions: diff(fa.mentions, fb.mentions),
    security,
    rebuilt,
  }
}

/** How alike two programs are, 0 to 1, from their texts and functions. Used to match an open upload with an app. */
export function likeness(a: Analysis, b: Analysis): number {
  const share = (x: string[], y: string[]) => {
    if (!x.length || !y.length) return null
    const s = new Set(y)
    return x.filter(t => s.has(t)).length / Math.max(x.length, y.length)
  }
  const names = share(a.findings.instructions.map(i => i.name), b.findings.instructions.map(i => i.name))
  const texts = share(a.findings.texts, b.findings.texts)
  const functions = share([...new Set(a.asm.functions.map(f => f.hash))], [...new Set(b.asm.functions.map(f => f.hash))])
  const parts = [[names, 3], [texts, a.findings.texts.length > 5 ? 2 : 1], [functions, a.findings.sbpf === b.findings.sbpf ? 3 : 0.5]] as const
  let sum = 0
  let weight = 0
  for (const [v, w] of parts)
    if (v !== null) {
      sum += v * w
      weight += w
    }
  return weight ? sum / weight : 0
}
