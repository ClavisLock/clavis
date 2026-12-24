import { type AppLock } from './approvals.js'
import { equalBytes, isAddress, toHex, u32le, view } from './bytes.js'
import { accountCheck, clockSlotCheck, clockTimeCheck, decodeCheck, type DecodedCheck, programDataCheck } from './lighthouse.js'
import { programDataAddress } from './loader.js'
import { isSigned, MAX_INSTRUCTIONS, type ParsedTransaction, parseTransaction, serializeTransaction, SIZE_LIMIT } from './message.js'
import { COMPUTE_BUDGET, LIGHTHOUSE } from './programs.js'
import type { SettingsCheck } from './settings.js'

export interface LockOptions {
  /** Contents of the lookup tables the transaction uses. Needed to notice apps that are listed only there. */
  tables?: Record<string, string[]>
}

export type LockResult =
  | {
      ok: true
      transaction: Uint8Array
      /** Apps whose checks are now in the transaction. */
      locked: string[]
      /** Settings accounts whose approved values are now checked by the transaction. */
      settings: string[]
      addedBytes: number
      size: number
      sizeLimit: number
    }
  | { ok: false; code: 'already-signed' }
  | { ok: false; code: 'too-big'; size: number; sizeLimit: number; missingBytes: number }
  | { ok: false; code: 'too-many'; what: 'accounts' | 'instructions'; limit: number }
  | { ok: false; code: 'nothing-to-lock' }
  | { ok: false; code: 'unreadable'; reason: string }

export const COMPUTE_PER_APP = 2_500
export const COMPUTE_PER_CLOCK = 1_500
export const COMPUTE_PER_SETTINGS = 4_000
const LIGHTHOUSE_LOADED_BYTES = 500_000
const UNKNOWN_APP_BYTES = 10_485_760
const MAX_COMPUTE = 1_400_000
const MAX_LOADED = 67_108_864
/** Accounts one transaction may use, whatever its version. */
export const MAX_ACCOUNTS = 64

/**
 * Adds the checks to a transaction that nobody has signed. Works on the wire bytes, so it fits every Solana library.
 * It never leaves a check out: either all of them are in the result or there is no result.
 */
export function lockTransaction(input: Uint8Array | ParsedTransaction, locks: AppLock[], options: LockOptions = {}): LockResult {
  let tx: ParsedTransaction
  try {
    tx = input instanceof Uint8Array ? parseTransaction(input) : input
  } catch (e) {
    return { ok: false, code: 'unreadable', reason: e instanceof Error ? e.message : 'could not read the transaction' }
  }
  if (!locks.length) return { ok: false, code: 'nothing-to-lock' }
  for (const l of locks) if (!isAddress(l.program)) return { ok: false, code: 'unreadable', reason: 'a lock names something that is not an app' }

  const before = serializeTransaction(tx).length
  const merged = mergeLocks(locks)
  const wanted: { account: string | null; data: Uint8Array }[] = merged.apps.map(l => ({
    account: programDataAddress(l.program),
    data: programDataCheck({ ...(l.slot !== undefined ? { slot: l.slot } : {}), ...(l.authority !== undefined ? { authority: l.authority } : {}) }),
  }))
  // Two approvals that contradict each other (own and team) both go in, and the transaction fails, which is what the stricter one asks for.
  if (merged.notBeforeSlot !== undefined) wanted.push({ account: null, data: clockSlotCheck(merged.notBeforeSlot) })
  if (merged.notAfter !== undefined) wanted.push({ account: null, data: clockTimeCheck(merged.notAfter) })

  // Settings are read by the app from accounts of this transaction. One that is not in it cannot matter to it.
  const inside = new Set([...tx.accounts, ...tx.lookups.flatMap(l => [...l.writable, ...l.readonly].map(i => options.tables?.[l.table]?.[i] ?? ''))])
  const used = merged.settings.filter(s => inside.has(s.account))
  for (const s of used) for (const data of accountCheck(s.spans)) wanted.push({ account: s.account, data })
  const settings = [...new Set(used.map(s => s.account))]

  // Only accounts written in the transaction itself count. What a lookup table holds is known from a node, and a node can lie.
  const existing = tx.instructions.filter(i => tx.accounts[i.program] === LIGHTHOUSE)
  const missing = wanted.filter(
    w => !existing.some(i => equalBytes(i.data, w.data) && (w.account === null ? true : i.accounts.length === 1 && tx.accounts[i.accounts[0]!] === w.account)),
  )
  const locked = [...new Set(merged.apps.map(l => l.program))]
  const limit = SIZE_LIMIT[tx.version]
  if (!missing.length) {
    const bytes = input instanceof Uint8Array ? input : serializeTransaction(tx)
    return { ok: true, transaction: bytes, locked, settings, addedBytes: 0, size: bytes.length, sizeLimit: limit }
  }
  if (isSigned(tx)) return { ok: false, code: 'already-signed' }

  // What a lookup table holds can only be told by a node. So a settings account is written into the transaction itself: then the app
  // reads exactly the account that is checked, whatever the node said.
  const open = settings.reduce((t, account) => pullFromTable(t, account, options.tables ?? {}), tx)
  const next = appendReadonly(open, [LIGHTHOUSE, ...missing.flatMap(m => (m.account ? [m.account] : []))])
  const lighthouse = next.accounts.indexOf(LIGHTHOUSE)
  next.instructions.push(...missing.map(m => ({ program: lighthouse, accounts: m.account ? [next.accounts.indexOf(m.account)] : [], data: m.data })))

  const clocks = missing.filter(m => m.account === null).length
  const accountChecks = missing.filter(m => m.account !== null && settings.includes(m.account)).length
  const loaded = merged.apps.reduce((n, l) => n + (l.size ?? UNKNOWN_APP_BYTES) + 128, 0)
  raiseLimits(next, (missing.length - clocks - accountChecks) * COMPUTE_PER_APP + clocks * COMPUTE_PER_CLOCK + accountChecks * COMPUTE_PER_SETTINGS, loaded + LIGHTHOUSE_LOADED_BYTES)

  const total = next.accounts.length + next.lookups.reduce((n, l) => n + l.writable.length + l.readonly.length, 0)
  if (total > MAX_ACCOUNTS) return { ok: false, code: 'too-many', what: 'accounts', limit: MAX_ACCOUNTS }
  if (next.instructions.length > MAX_INSTRUCTIONS) return { ok: false, code: 'too-many', what: 'instructions', limit: MAX_INSTRUCTIONS }
  const bytes = serializeTransaction(next)
  if (bytes.length > limit) return { ok: false, code: 'too-big', size: bytes.length, sizeLimit: limit, missingBytes: bytes.length - limit }
  return { ok: true, transaction: bytes, locked, settings, addedBytes: bytes.length - before, size: bytes.length, sizeLimit: limit }
}

function mergeLocks(locks: AppLock[]) {
  const seen = new Set<string>()
  const apps: AppLock[] = []
  const settings: SettingsCheck[] = []
  const checks = new Set<string>()
  let notBeforeSlot: number | undefined
  let notAfter: number | undefined
  for (const l of locks) {
    if (l.notBeforeSlot !== undefined) notBeforeSlot = Math.max(notBeforeSlot ?? 0, l.notBeforeSlot)
    if (l.notAfter !== undefined) notAfter = Math.min(notAfter ?? Infinity, l.notAfter)
    if (l.slot === undefined && l.authority === undefined) throw new Error('a lock must check the code or the key')
    for (const s of l.settings ?? []) {
      const key = `${s.account}:${s.spans.map(x => `${x.at}=${toHex(x.data)}`).join()}`
      if (!checks.has(key)) settings.push(s)
      checks.add(key)
    }
    const id = `${l.program}:${l.slot}:${l.authority}`
    if (!seen.has(id)) {
      seen.add(id)
      apps.push(l)
    }
  }
  return { apps, settings, notBeforeSlot, notAfter }
}

function accountAt(tx: ParsedTransaction, index: number, tables: Record<string, string[]> = {}): string | undefined {
  if (index < tx.accounts.length) return tx.accounts[index]
  let at = index - tx.accounts.length
  for (const kind of ['writable', 'readonly'] as const)
    for (const l of tx.lookups) {
      if (at < l[kind].length) return tables[l.table]?.[l[kind][at]!]
      at -= l[kind].length
    }
  return undefined
}

/** Moves one account out of a lookup table into the transaction itself. Its place among the writable or read only accounts stays right. */
function pullFromTable(tx: ParsedTransaction, account: string, tables: Record<string, string[]>): ParsedTransaction {
  if (tx.accounts.includes(account)) return tx
  const fixed = tx.accounts.length
  let at = fixed
  for (const kind of ['writable', 'readonly'] as const)
    for (const [n, l] of tx.lookups.entries())
      for (const [i, index] of l[kind].entries()) {
        const old = at++
        if (tables[l.table]?.[index] !== account) continue
        const place = kind === 'writable' ? fixed - tx.readonlyOthers : fixed
        // everything from its new place up to its old one moves back by one
        const move = (x: number) => (x === old ? place : x >= place && x < old ? x + 1 : x)
        return {
          ...tx,
          accounts: [...tx.accounts.slice(0, place), account, ...tx.accounts.slice(place)],
          readonlyOthers: tx.readonlyOthers + (kind === 'readonly' ? 1 : 0),
          instructions: tx.instructions.map(x => ({ program: move(x.program), accounts: x.accounts.map(move), data: x.data })),
          lookups: tx.lookups.map((x, k) => (k === n ? { ...x, [kind]: x[kind].filter((_, j) => j !== i) } : x)).filter(x => x.writable.length + x.readonly.length > 0),
        }
      }
  return tx
}

/** Adds read only accounts after the listed ones and moves every index that points behind them. */
function appendReadonly(tx: ParsedTransaction, wanted: string[]): ParsedTransaction {
  const add = [...new Set(wanted)].filter(a => !tx.accounts.includes(a))
  const old = tx.accounts.length
  const move = (i: number) => (i >= old ? i + add.length : i)
  return {
    ...tx,
    accounts: [...tx.accounts, ...add],
    readonlyOthers: tx.readonlyOthers + add.length,
    instructions: tx.instructions.map(i => ({ program: i.program, accounts: i.accounts.map(move), data: i.data })),
    signatures: tx.signatures.map(s => new Uint8Array(s)),
    config: { ...tx.config },
  }
}

/** Raises limits the transaction sets itself. Limits it does not set already grow with each instruction. */
function raiseLimits(tx: ParsedTransaction, compute: number, loaded: number) {
  if (tx.version === 1) {
    if (tx.config.computeUnitLimit !== undefined) tx.config.computeUnitLimit = Math.min(MAX_COMPUTE, tx.config.computeUnitLimit + compute)
    if (tx.config.loadedDataLimit !== undefined) tx.config.loadedDataLimit = Math.min(MAX_LOADED, tx.config.loadedDataLimit + loaded)
    return
  }
  for (const ix of tx.instructions) {
    if (tx.accounts[ix.program] !== COMPUTE_BUDGET || ix.data.length !== 5) continue
    const value = view(ix.data).getUint32(1, true)
    const next = ix.data[0] === 2 ? Math.min(MAX_COMPUTE, value + compute) : ix.data[0] === 4 ? Math.min(MAX_LOADED, value + loaded) : null
    if (next !== null) ix.data = new Uint8Array([ix.data[0]!, ...u32le(Math.max(value, next))])
  }
}

export interface FoundCheck {
  programData: string | null
  check: DecodedCheck
}

/** The checks that are already in a transaction. */
export function readChecks(tx: ParsedTransaction, tables: Record<string, string[]> = {}): FoundCheck[] {
  return tx.instructions.flatMap(i => {
    if (tx.accounts[i.program] !== LIGHTHOUSE) return []
    const check = decodeCheck(i.data)
    if (!check) return []
    return [{ check, programData: i.accounts.length ? (accountAt(tx, i.accounts[0]!, tables) ?? null) : null }]
  })
}

/** True when the transaction holds exactly the checks these locks ask for. Used before telling anyone that something is locked. */
export function hasLocks(input: Uint8Array | ParsedTransaction, locks: AppLock[], options: LockOptions = {}): boolean {
  const result = lockTransaction(input, locks, options)
  return result.ok && result.addedBytes === 0
}

/**
 * Rewrites a legacy or v0 transaction as v1, which has room for 4,096 bytes. For wallets that accept v1, when the lock does not fit.
 * v1 has no lookup tables and at most 64 accounts, so some transactions cannot be moved.
 */
export function convertToV1(tx: ParsedTransaction, tables: Record<string, string[]> = {}): ParsedTransaction | null {
  if (tx.version === 1) return tx
  if (isSigned(tx)) return null
  const pick = (kind: 'writable' | 'readonly') => tx.lookups.flatMap(l => l[kind].map(i => tables[l.table]?.[i]))
  const w = pick('writable')
  const r = pick('readonly')
  if ([...w, ...r].some(a => !a)) return null
  const writableEnd = tx.accounts.length - tx.readonlyOthers
  const order = [...tx.accounts.slice(0, writableEnd), ...(w as string[]), ...tx.accounts.slice(writableEnd), ...(r as string[])]
  if (order.length > MAX_ACCOUNTS || new Set(order).size !== order.length) return null
  const wire = [...tx.accounts, ...(w as string[]), ...(r as string[])]
  const move = (i: number) => order.indexOf(wire[i]!)
  const instructions = tx.instructions.map(i => ({ program: move(i.program), accounts: i.accounts.map(move), data: i.data }))
  const config: ParsedTransaction['config'] = {}
  let price = 0n
  let others = 0
  for (const i of tx.instructions) {
    if (tx.accounts[i.program] !== COMPUTE_BUDGET) {
      others++
      continue
    }
    const v = view(i.data)
    if (i.data[0] === 1 && i.data.length === 5) config.heapSize = v.getUint32(1, true)
    if (i.data[0] === 2 && i.data.length === 5) config.computeUnitLimit = v.getUint32(1, true)
    if (i.data[0] === 3 && i.data.length === 9) price = v.getBigUint64(1, true)
    if (i.data[0] === 4 && i.data.length === 5) config.loadedDataLimit = v.getUint32(1, true)
  }
  config.computeUnitLimit ??= Math.min(MAX_COMPUTE, others * 200_000)
  config.loadedDataLimit ??= MAX_LOADED
  if (price) config.priorityFee = (price * BigInt(config.computeUnitLimit) + 999_999n) / 1_000_000n
  return { ...tx, version: 1, accounts: order, readonlyOthers: tx.readonlyOthers + r.length, instructions, lookups: [], config }
}
