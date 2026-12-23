import { addressBytes, base58encode, concat, Reader, shortLength, u32le, u64le } from './bytes.js'

export type TransactionVersion = 'legacy' | 0 | 1

export interface Instruction {
  program: number
  accounts: number[]
  data: Uint8Array
}

export interface TableLookup {
  table: string
  writable: number[]
  readonly: number[]
}

export interface V1Config {
  priorityFee?: bigint
  computeUnitLimit?: number
  loadedDataLimit?: number
  heapSize?: number
}

/** A transaction taken apart so that instructions can be added to it. Account indexes are the ones used on the wire. */
export interface ParsedTransaction {
  version: TransactionVersion
  signatures: Uint8Array[]
  signerCount: number
  readonlySigners: number
  readonlyOthers: number
  accounts: string[]
  blockhash: string
  instructions: Instruction[]
  lookups: TableLookup[]
  config: V1Config
}

export const SIZE_LIMIT = { legacy: 1232, 0: 1232, 1: 4096 } as const
export const MAX_INSTRUCTIONS = 64

export class TransactionFormatError extends Error {
  override name = 'TransactionFormatError'
}

export function parseTransaction(bytes: Uint8Array): ParsedTransaction {
  try {
    if (!bytes.length) throw new Error('empty transaction')
    return bytes[0]! & 128 ? parseV1(bytes) : parseSignaturesFirst(bytes)
  } catch (e) {
    throw new TransactionFormatError(e instanceof Error ? e.message : 'could not read the transaction')
  }
}

function parseSignaturesFirst(bytes: Uint8Array): ParsedTransaction {
  const r = new Reader(bytes)
  const n = r.short()
  const signatures = Array.from({ length: n }, () => r.take(64))
  const tx = readMessage(r)
  if (tx.signerCount !== n) throw new Error('number of signatures does not match the message')
  if (r.left) throw new Error('unexpected bytes after the transaction')
  return { ...tx, signatures }
}

/** Reads a legacy or v0 message without signatures (what `signTransaction` style APIs sometimes hand over). */
export function parseMessage(bytes: Uint8Array): ParsedTransaction {
  try {
    if (bytes[0] === 129) throw new Error('v1 messages are read as whole transactions')
    const r = new Reader(bytes)
    const tx = readMessage(r)
    if (r.left) throw new Error('unexpected bytes after the message')
    return { ...tx, signatures: Array.from({ length: tx.signerCount }, () => new Uint8Array(64)) }
  } catch (e) {
    throw new TransactionFormatError(e instanceof Error ? e.message : 'could not read the message')
  }
}

function checkShape(tx: Omit<ParsedTransaction, 'signatures'>, total: number) {
  const { signerCount, readonlySigners, readonlyOthers, accounts } = tx
  if (signerCount < 1 || signerCount > accounts.length) throw new Error('signer count is wrong')
  if (readonlySigners >= signerCount) throw new Error('the fee payer must be writable')
  if (readonlyOthers > accounts.length - signerCount) throw new Error('read only count is wrong')
  if (new Set(accounts).size !== accounts.length) throw new Error('an account is listed twice')
  for (const ix of tx.instructions) {
    if (ix.program === 0 || ix.program >= accounts.length) throw new Error('an instruction points to a missing app')
    if (ix.accounts.some(a => a >= total)) throw new Error('an instruction points to a missing account')
  }
}

function readMessage(r: Reader): Omit<ParsedTransaction, 'signatures'> {
  let first = r.u8()
  let version: TransactionVersion = 'legacy'
  if (first & 128) {
    if (first !== 128) throw new Error(`transaction version ${first & 127} is not supported here`)
    version = 0
    first = r.u8()
  }
  const signerCount = first
  const readonlySigners = r.u8()
  const readonlyOthers = r.u8()
  const accounts = Array.from({ length: r.short() }, () => base58encode(r.take(32)))
  const blockhash = base58encode(r.take(32))
  const instructions = Array.from({ length: r.short() }, () => {
    const program = r.u8()
    const list = [...r.take(r.short())]
    return { program, accounts: list, data: r.take(r.short()) }
  })
  const lookups: TableLookup[] =
    version === 0
      ? Array.from({ length: r.short() }, () => ({
          table: base58encode(r.take(32)),
          writable: [...r.take(r.short())],
          readonly: [...r.take(r.short())],
        }))
      : []
  const tx = { version, signerCount, readonlySigners, readonlyOthers, accounts, blockhash, instructions, lookups, config: {} }
  checkShape(tx, accounts.length + lookups.reduce((n, l) => n + l.writable.length + l.readonly.length, 0))
  return tx
}

function parseV1(bytes: Uint8Array): ParsedTransaction {
  const r = new Reader(bytes)
  const version = r.u8() & 127
  if (version !== 1) throw new Error(`transaction version ${version} is not supported`)
  const signerCount = r.u8()
  const readonlySigners = r.u8()
  const readonlyOthers = r.u8()
  const mask = r.u32()
  if (mask & ~31) throw new Error('unknown setting in a v1 transaction')
  const feeBits = mask & 3
  if (feeBits !== 0 && feeBits !== 3) throw new Error('v1 priority fee setting is broken')
  const blockhash = base58encode(r.take(32))
  const instructionCount = r.u8()
  const accountCount = r.u8()
  const accounts = Array.from({ length: accountCount }, () => base58encode(r.take(32)))
  const config: V1Config = {}
  if (feeBits) config.priorityFee = r.u64()
  if (mask & 4) config.computeUnitLimit = r.u32()
  if (mask & 8) config.loadedDataLimit = r.u32()
  if (mask & 16) config.heapSize = r.u32()
  const heads = Array.from({ length: instructionCount }, () => ({ program: r.u8(), accounts: r.u8(), data: r.u16() }))
  const instructions = heads.map(h => ({ program: h.program, accounts: [...r.take(h.accounts)], data: r.take(h.data) }))
  const signatures = Array.from({ length: signerCount }, () => r.take(64))
  if (r.left) throw new Error('unexpected bytes after the transaction')
  const tx = { version: 1 as const, signerCount, readonlySigners, readonlyOthers, accounts, blockhash, instructions, lookups: [], config }
  checkShape(tx, accounts.length)
  return { ...tx, signatures }
}

/** The bytes that signers sign. */
export function serializeMessage(tx: ParsedTransaction): Uint8Array {
  const u8 = (...n: number[]) => {
    if (n.some(x => !Number.isInteger(x) || x < 0 || x > 255)) throw new TransactionFormatError('too many accounts or instructions')
    return new Uint8Array(n)
  }
  const keys = tx.accounts.map(addressBytes)
  if (tx.version === 1) {
    const c = tx.config
    const mask =
      (c.priorityFee !== undefined ? 3 : 0) | (c.computeUnitLimit !== undefined ? 4 : 0) | (c.loadedDataLimit !== undefined ? 8 : 0) | (c.heapSize !== undefined ? 16 : 0)
    return concat(
      u8(129, tx.signerCount, tx.readonlySigners, tx.readonlyOthers),
      u32le(mask),
      addressBytes(tx.blockhash),
      u8(tx.instructions.length, keys.length),
      ...keys,
      ...(c.priorityFee !== undefined ? [u64le(c.priorityFee)] : []),
      ...[c.computeUnitLimit, c.loadedDataLimit, c.heapSize].filter(v => v !== undefined).map(v => u32le(v!)),
      ...tx.instructions.map(i => concat(u8(i.program, i.accounts.length), u8(i.data.length & 255, i.data.length >> 8))),
      ...tx.instructions.map(i => concat(u8(...i.accounts), i.data)),
    )
  }
  return concat(
    ...(tx.version === 0 ? [u8(128)] : []),
    u8(tx.signerCount, tx.readonlySigners, tx.readonlyOthers),
    shortLength(keys.length),
    ...keys,
    addressBytes(tx.blockhash),
    shortLength(tx.instructions.length),
    ...tx.instructions.map(i => concat(u8(i.program), shortLength(i.accounts.length), u8(...i.accounts), shortLength(i.data.length), i.data)),
    ...(tx.version === 0
      ? [
          shortLength(tx.lookups.length),
          ...tx.lookups.map(l =>
            concat(addressBytes(l.table), shortLength(l.writable.length), u8(...l.writable), shortLength(l.readonly.length), u8(...l.readonly)),
          ),
        ]
      : []),
  )
}

export function serializeTransaction(tx: ParsedTransaction): Uint8Array {
  const message = serializeMessage(tx)
  return tx.version === 1 ? concat(message, ...tx.signatures) : concat(shortLength(tx.signatures.length), ...tx.signatures, message)
}

export const isSigned = (tx: ParsedTransaction): boolean => tx.signatures.some(s => s.some(b => b !== 0))

/** Every account in wire order: the listed ones, then the writable and the read only ones from lookup tables. */
export function allAccounts(tx: ParsedTransaction, tables: Record<string, string[]>): { accounts: string[]; missingTables: string[] } {
  const missingTables: string[] = []
  const pick = (kind: 'writable' | 'readonly') =>
    tx.lookups.flatMap(l => {
      const content = tables[l.table]
      return l[kind].map(i => {
        const found = content?.[i]
        if (!found && !missingTables.includes(l.table)) missingTables.push(l.table)
        return found ?? ''
      })
    })
  return { accounts: [...tx.accounts, ...pick('writable'), ...pick('readonly')], missingTables }
}

export const isWritableIndex = (tx: ParsedTransaction, i: number): boolean => {
  if (i < tx.signerCount) return i < tx.signerCount - tx.readonlySigners
  if (i < tx.accounts.length) return i < tx.accounts.length - tx.readonlyOthers
  return i < tx.accounts.length + tx.lookups.reduce((n, l) => n + l.writable.length, 0)
}
