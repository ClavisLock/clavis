import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { base58encode, cleanText } from '@clavis/core'
import { type ProgramFile, readProgram } from './elf.ts'
import { type Disassembly, disassemble } from './sbpf.ts'

/** How an instruction name was found. `code`: the program's own log text. `idl`: the interface file the team put on chain. */
export interface InstructionFinding {
  name: string
  source: 'code' | 'idl'
  /** True when the 8 byte tag of an Anchor instruction with this name is in the code. */
  tag: boolean
}

export interface SecurityText {
  name?: string
  project_url?: string
  source_code?: string
  source_revision?: string
  auditors?: string
  policy?: string
}

export interface Findings {
  v: 1
  size: number
  sbpf: number
  instructions: InstructionFinding[]
  functionCount: number
  codeSize: number
  syscalls: string[]
  texts: string[]
  /** Compiler marks found in the file: the Rust commit and the tool folder. */
  compiler: string[]
  anchor: boolean
  security: SecurityText | null
  /** Apps whose address is written into the program. */
  mentions: string[]
}

export const snake = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()

export const anchorTag = (name: string): bigint => createHash('sha256').update(`global:${snake(name)}`).digest().readBigUInt64LE(0)

const MAX_TEXTS = 6000

/** Text that comes from the Rust standard library or common crates and says nothing about the app. */
const LIBRARY_TEXT =
  /(\/rustc\/|\.cargo\/|\/library\/(core|alloc|std)\/|panicked at|called `(Result|Option)::|index out of bounds|attempt to (add|subtract|multiply|divide|calculate)|already (mutably )?borrowed|capacity overflow|memory allocation failed|slice index|range (start|end) index|assertion `|internal error: entered unreachable|LayoutError|TryFromIntError|Utf8Error|BorrowMutError|BorrowError|out of range for slice|byte index|library\/|failed to fill whole buffer|not a char boundary|SizeLimit|InvalidTagEncoding|^assertion failed: |^a (Display|formatting trait) implementation|^failed to write whole buffer|^division by zero|^(newtype|tuple|struct|unit) (variant|struct)|DeserializeAnyNotSupported|InvalidBoolEncoding|InvalidCharEncoding|SequenceMustHaveLength|^Unexpected length of input|^(None|Some|Ok|Err|Error|Custom|Kind|Left: ?|Right: ?|true|false|kind|message|code|NaN|inf|null)$|^Accounts data allocations exceeded|^an array of length|^(Accessed|Tried to) |^n slicing|^(Error: )?(I|U|Unknown|Arithmetic|Borsh|Builtin|Illegal|Immutable|Incorrect|Insufficient|Invalid|Max|Missing|NotEnough|Unsupported|Uninitialized|Account(s)?)[A-Za-z]*$|^[\w./-]+\.rs$|^Integer overflow when casting|AddressError|^(IO Error|IoError))/

export const isLibraryText = (text: string): boolean => LIBRARY_TEXT.test(text)

export function readSecurityText(code: Uint8Array): SecurityText | null {
  const raw = Buffer.from(code.buffer, code.byteOffset, code.byteLength)
  const start = raw.indexOf('=======BEGIN SECURITY.TXT V1=======\0')
  if (start < 0) return null
  const end = raw.indexOf('=======END SECURITY.TXT V1=======\0', start)
  if (end < 0 || end - start > 20_000) return null
  const parts = raw.subarray(start + 36, end).toString('utf8').split('\0')
  const all: Record<string, string> = {}
  for (let i = 0; i + 1 < parts.length; i += 2) all[parts[i]!.trim()] = parts[i + 1]!
  const out: SecurityText = {}
  // Contact lines are left out on purpose: they can hold personal addresses.
  for (const k of ['name', 'project_url', 'source_code', 'source_revision', 'auditors', 'policy'] as const) if (all[k]) out[k] = cleanText(all[k]!, 300)
  return Object.keys(out).length ? out : null
}

/** Names behind "Instruction: ", the line Anchor programs log first. */
function instructionNames(texts: string[], raw: Buffer): string[] {
  const out = new Set<string>()
  for (const t of texts) {
    const m = /^(?:IX|Instruction): ?([A-Za-z][A-Za-z0-9_ ]{1,60})$/.exec(t.trim())
    if (m) out.add(m[1]!.trim())
  }
  if (!out.size) {
    // older files: texts lie next to each other, so cut at the next capital "Instruction: "
    const text = raw.toString('latin1')
    for (const m of text.matchAll(/Instruction: ([A-Z][A-Za-z0-9]{1,60}?)(?=Instruction: |[^A-Za-z0-9])/g)) out.add(m[1]!)
  }
  return [...out]
}

export interface Analysis {
  raw: Buffer
  file: ProgramFile
  asm: Disassembly
  findings: Findings
}

export function analyse(code: Uint8Array, known?: Set<string>): Analysis {
  const file = readProgram(code)
  const asm = disassemble(file)
  const raw = Buffer.from(code.buffer, code.byteOffset, code.byteLength)
  const exact = [...new Set(asm.texts.map(t => t.text))]
  const names = instructionNames(exact, raw)
  const hasTag = (name: string) => {
    const tag = anchorTag(name)
    const b = Buffer.alloc(8)
    b.writeBigUInt64LE(tag)
    return asm.wide.has(tag) || raw.includes(b)
  }
  const instructions: InstructionFinding[] = names.sort().map(name => ({ name: cleanText(name, 64), source: 'code', tag: hasTag(name) }))
  const texts = exact
    .filter(t => !isLibraryText(t) && !/^(IX|Instruction): /.test(t))
    .map(t => cleanText(t, 300))
    .filter(t => t.length >= 4)
  const compiler = new Set<string>()
  for (const m of raw.toString('latin1').matchAll(/\/rustc\/([0-9a-f]{40})|platform-tools\/(v?[0-9.]+)|(?:solana|agave)-?(?:tools|platform)[/-]v?([0-9.]+)/g)) {
    if (m[1]) compiler.add(`rust ${m[1].slice(0, 10)}`)
    else if (m[2] ?? m[3]) compiler.add(`tools ${m[2] ?? m[3]}`)
    if (compiler.size > 6) break
  }
  const mentions: string[] = []
  if (known?.size)
    for (const region of file.regions) {
      const d = region.data
      for (let at = 0; at + 32 <= d.length && mentions.length < 60; at++) {
        if (d[at] === 0 && d[at + 1] === 0) continue
        if (!KNOWN_FIRST.get(known)!.has((d[at]! << 16) | (d[at + 1]! << 8) | d[at + 2]!)) continue
        const a = base58encode(d.subarray(at, at + 32))
        if (known.has(a) && !mentions.includes(a)) mentions.push(a)
      }
    }
  return {
    raw,
    file,
    asm,
    findings: {
      v: 1,
      size: code.length,
      sbpf: file.sbpf,
      instructions,
      functionCount: asm.functions.length,
      codeSize: file.text.length,
      syscalls: asm.syscalls,
      texts: [...new Set(texts)].sort().slice(0, MAX_TEXTS),
      compiler: [...compiler].sort(),
      anchor: instructions.some(i => i.tag) || raw.includes('AnchorError'),
      security: readSecurityText(code),
      mentions,
    },
  }
}

/** Which of these names the program logs. Longest match wins, so "Swap" is not found inside "SwapExactOut". */
export function loggedNames(raw: Buffer, candidates: string[]): Set<string> {
  const byLength = [...candidates].sort((a, b) => b.length - a.length)
  const out = new Set<string>()
  for (const mark of ['Instruction: ', 'IX: '])
    for (let at = raw.indexOf(mark); at >= 0; at = raw.indexOf(mark, at + 1)) {
      const next = raw.subarray(at + mark.length, at + mark.length + 80).toString('latin1')
      const hit = byLength.find(n => next.startsWith(n))
      if (hit) out.add(hit)
    }
  return out
}

const KNOWN_FIRST = new WeakMap<Set<string>, Set<number>>()
/** Prepares the list of app addresses that `mentions` looks for. */
export function indexKnown(addresses: Map<string, Uint8Array>): Set<string> {
  const known = new Set(addresses.keys())
  KNOWN_FIRST.set(known, new Set([...addresses.values()].map(b => (b[0]! << 16) | (b[1]! << 8) | b[2]!)))
  return known
}

export interface IdlInstruction {
  name: string
  accounts: string[]
  args: string[]
}
export interface IdlSummary {
  name?: string
  version?: string
  instructions: IdlInstruction[]
}

const MAX_IDL = 4_000_000

/** Unpacks an interface file and keeps only names, in both Anchor formats and the Codama format. */
export function readIdl(packed: Uint8Array): IdlSummary | null {
  const text = unpackIdl(packed)
  return text === null ? null : summariseIdl(text)
}

export function unpackIdl(packed: Uint8Array): string | null {
  let raw: Buffer
  try {
    raw = packed[0] === 0x78 || (packed[0] === 0x1f && packed[1] === 0x8b) ? inflateSync(packed, { maxOutputLength: MAX_IDL }) : Buffer.from(packed)
  } catch {
    return null
  }
  return raw.toString('utf8')
}

const typeText = (t: unknown, depth = 0): string => {
  if (typeof t === 'string') return t
  if (!t || typeof t !== 'object' || depth > 4) return '?'
  const [k, v] = Object.entries(t)[0] ?? ['?', null]
  if (k === 'defined') return typeof v === 'string' ? v : String((v as { name?: string })?.name ?? '?')
  if (k === 'array' && Array.isArray(v)) return `[${typeText(v[0], depth + 1)}; ${String(typeof v[1] === 'object' ? '?' : v[1])}]`
  return `${k}<${typeText(v, depth + 1)}>`
}

export function summariseIdl(text: string): IdlSummary | null {
  let j: any
  try {
    j = JSON.parse(text)
  } catch {
    return null
  }
  if (!j || typeof j !== 'object') return null
  const root = j.kind === 'rootNode' ? j.program : j
  const list = Array.isArray(root?.instructions) ? root.instructions.slice(0, 1000) : null
  if (!list) return null
  const s = (x: unknown, max = 80) => cleanText(typeof x === 'string' ? x : '', max)
  const accountNames = (a: any, prefix = ''): string[] => (Array.isArray(a) ? a.slice(0, 200).flatMap((x: any) => (Array.isArray(x?.accounts) ? accountNames(x.accounts, `${prefix}${s(x.name)}.`) : [`${prefix}${s(x?.name)}`])) : [])
  const instructions = list.map((i: any) => ({
    name: s(i?.name),
    accounts: accountNames(i?.accounts),
    args: (Array.isArray(i?.args) ? i.args : Array.isArray(i?.arguments) ? i.arguments : []).slice(0, 100).filter((a: any) => a?.name !== 'discriminator').map((a: any) => `${s(a?.name)}: ${s(typeText(a?.type ?? '?'), 120)}`),
  })).filter((i: IdlInstruction) => i.name)
  const out: IdlSummary = { instructions }
  const name = s(root?.metadata?.name ?? root?.name, 60)
  const version = s(root?.metadata?.version ?? root?.version, 20)
  if (name) out.name = name
  if (version) out.version = version
  return out
}
