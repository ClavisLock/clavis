import { type AppState, type Approval, type SettingsState, type AppStatus, compareApproval } from './approvals.js'
import { base58encode, fromBase64, isAddress, view } from './bytes.js'
import { hashCode, parseLoaderAccount, PROGRAM_DATA_HEADER, programDataAddress, trimCode } from './loader.js'
import { allAccounts, type ParsedTransaction } from './message.js'
import { LOADER_V1, LOADER_V2, LOADER_V4, NATIVE_LOADER, UPGRADEABLE_LOADER } from './programs.js'
import type { Rpc } from './rpc.js'
import { type ApprovedSettings, compareSettings, copyOf, hasTag, MAX_SETTING_ACCOUNTS, parseSettingsType, readSpans, type SettingsMap, tagOf } from './settings.js'

interface RawAccount {
  data: [string, string]
  owner: string
  executable: boolean
  space?: number
  lamports: number
}

const CHUNK = 100

export async function getAccounts(rpc: Rpc, addresses: string[], slice?: { offset: number; length: number }): Promise<(RawAccount | null)[]> {
  const out: (RawAccount | null)[] = []
  for (let i = 0; i < addresses.length; i += CHUNK) {
    const part = addresses.slice(i, i + CHUNK)
    const r = await rpc.call<{ value: (RawAccount | null)[] }>('getMultipleAccounts', [part, { encoding: 'base64', commitment: 'confirmed', ...(slice ? { dataSlice: slice } : {}) }])
    if (!Array.isArray(r?.value) || r.value.length !== part.length) throw new Error('the node sent an unknown answer')
    out.push(...r.value)
  }
  return out
}

/**
 * What kind of app an address is.
 * - `upgradeable`: runs on the upgradeable loader, so its code can be swapped while somebody holds the key
 * - `permanent`: no key can change it, because it was removed, or because the app runs on an old loader or is part of Solana
 * - `other-loader`: a loader this version of Clavis cannot lock
 */
export type AppKind = 'upgradeable' | 'permanent' | 'other-loader' | 'not-an-app'

export function kindOf(account: { owner: string; executable: boolean } | null): AppKind {
  if (!account) return 'not-an-app'
  if (account.owner === UPGRADEABLE_LOADER) return account.executable ? 'upgradeable' : 'not-an-app'
  if (!account.executable) return 'not-an-app'
  if ([LOADER_V1, LOADER_V2, NATIVE_LOADER].includes(account.owner)) return 'permanent'
  return 'other-loader'
}

/** Current deploy slot and key of several apps. An app without ProgramData has slot null. */
export async function readStates(rpc: Rpc, programs: string[]): Promise<Map<string, AppState>> {
  const accounts = await getAccounts(rpc, programs.map(programDataAddress), { offset: 0, length: PROGRAM_DATA_HEADER })
  return new Map(programs.map((program, i) => [program, stateFrom(program, accounts[i] ?? null)]))
}

function stateFrom(program: string, account: RawAccount | null): AppState {
  const head = account?.owner === UPGRADEABLE_LOADER ? parseLoaderAccount(fromBase64(account.data[0])) : null
  if (head?.kind !== 'programData') return { program, slot: null, authority: null }
  return { program, slot: head.slot, authority: head.authority, ...(account?.space ? { size: account.space } : {}) }
}

export interface AppCode {
  program: string
  slot: number
  authority: string | null
  codeHash: string
  /** The program file without the zero bytes at its end. */
  code: Uint8Array
  size: number
}

export class AppError extends Error {
  override name = 'AppError'
}

/** Reads the whole code of an app and hashes it. This is what an approval is made from. */
export async function readCode(rpc: Rpc, program: string): Promise<AppCode> {
  if (!isAddress(program)) throw new AppError('That is not a Solana address.')
  const r = await rpc.call<{ value: RawAccount | null }>('getAccountInfo', [programDataAddress(program), { encoding: 'base64', commitment: 'confirmed' }])
  if (!r?.value || r.value.owner !== UPGRADEABLE_LOADER) {
    const own = await rpc.call<{ value: RawAccount | null }>('getAccountInfo', [program, { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 0 } }])
    const kind = kindOf(own?.value ?? null)
    if (kind === 'permanent') throw new AppError('No key can change this app, so there is nothing to lock.')
    if (kind === 'other-loader') throw new AppError('This app runs on a loader that Clavis cannot lock.')
    if (kind === 'upgradeable') throw new AppError('This app was closed.')
    throw new AppError('There is no app at this address.')
  }
  const data = fromBase64(r.value.data[0])
  const head = parseLoaderAccount(data)
  if (head?.kind !== 'programData') throw new AppError('This app was closed.')
  const code = trimCode(data.subarray(PROGRAM_DATA_HEADER))
  return { program, slot: head.slot, authority: head.authority, codeHash: hashCode(code), code: new Uint8Array(code), size: data.length }
}

/**
 * Reads an app from one node and holds the version and the key against a second one. Meant for the moment somebody approves.
 * The version is what the lock checks, so the second node does not have to send the whole code again.
 */
export async function readCodeFromTwo(first: Rpc, second: Rpc, program: string): Promise<AppCode> {
  const [a, b] = await Promise.all([readCode(first, program), readStates(second, [program])])
  const other = b.get(program)
  if (other?.slot !== a.slot || other.authority !== a.authority) throw new AppError('Two Solana nodes gave different answers about this app. It may have changed a moment ago. Try again.')
  return a
}

/** The addresses inside the lookup tables a transaction uses. */
export async function loadTables(rpc: Rpc, tx: ParsedTransaction): Promise<Record<string, string[]>> {
  const names = [...new Set(tx.lookups.map(l => l.table))]
  if (!names.length) return {}
  const accounts = await getAccounts(rpc, names)
  const out: Record<string, string[]> = {}
  names.forEach((name, i) => {
    const raw = accounts[i]
    if (!raw) return
    const data = fromBase64(raw.data[0])
    if (data.length < 56 || view(data).getUint32(0, true) !== 1) return
    const list: string[] = []
    for (let at = 56; at + 32 <= data.length; at += 32) list.push(base58encode(data.subarray(at, at + 32)))
    out[name] = list
  })
  return out
}

export interface ReachableApp {
  program: string
  kind: AppKind
  /** True when an instruction names it, false when it is only listed so that another app can call it. */
  direct: boolean
}

/**
 * Every app the transaction can reach. Solana refuses calls to programs that are not listed in the transaction, so the
 * list of accounts is enough and nothing has to be guessed from logs.
 */
export async function reachableApps(rpc: Rpc, tx: ParsedTransaction, tables?: Record<string, string[]>): Promise<ReachableApp[]> {
  return (await look(rpc, tx, tables ?? (await loadTables(rpc, tx)))).apps
}

/** The apps, and for every account of the transaction who owns it and how it starts. */
async function look(rpc: Rpc, tx: ParsedTransaction, tables: Record<string, string[]>) {
  const { accounts, missingTables } = allAccounts(tx, tables)
  if (missingTables.length) throw new AppError('A lookup table of this transaction could not be read.')
  const direct = new Set(tx.instructions.map(i => accounts[i.program]!))
  const list = [...new Set(accounts)]
  const infos = await getAccounts(rpc, list, { offset: 0, length: 8 })
  const apps = list.flatMap((program, i): ReachableApp[] => {
    const kind = kindOf(infos[i] ?? null)
    return kind === 'not-an-app' ? [] : [{ program, kind, direct: direct.has(program) }]
  })
  const starts = list.flatMap((address, i) => (infos[i] ? [{ address, owner: infos[i].owner, tag: tagOf(fromBase64(infos[i].data[0])) }] : []))
  return { apps, starts }
}

export interface CheckedApp extends ReachableApp {
  approval?: Approval
  /** Missing when the app is not approved. */
  status?: AppStatus
  state?: AppState
}

export interface TransactionReport {
  apps: CheckedApp[]
  tables: Record<string, string[]>
  /** Approvals that cover an app in this transaction. */
  approvals: Approval[]
  /** Upgradeable apps in the transaction that the user has not approved. */
  unapproved: string[]
  /** Approved apps that would make the transaction fail right now. */
  stopped: CheckedApp[]
  slot: number
}

/** Compares everything a transaction can reach with the user's approvals. */
export async function checkTransaction(rpc: Rpc, tx: ParsedTransaction, approvals: Approval[], options: { slotMs?: number; time?: number } = {}): Promise<TransactionReport> {
  const tables = await loadTables(rpc, tx)
  const listed = new Set(allAccounts(tx, tables).accounts)
  const mine = approvals.filter(a => listed.has(a.program))
  const { apps: reachable, starts } = await look(rpc, tx, tables)
  // An approved app is always kept, even if the node says there is no app at that address.
  for (const a of mine)
    if (!reachable.some(r => r.program === a.program && r.kind === 'upgradeable')) {
      const i = reachable.findIndex(r => r.program === a.program)
      const entry = { program: a.program, kind: 'upgradeable' as const, direct: i >= 0 ? reachable[i]!.direct : false }
      if (i >= 0) reachable[i] = entry
      else reachable.push(entry)
    }
  const upgradeable = reachable.filter(r => r.kind === 'upgradeable').map(r => r.program)
  const [states, slot, settings] = await Promise.all([readStates(rpc, upgradeable), rpc.call<number>('getSlot', [{ commitment: 'confirmed' }]), compareAllSettings(rpc, mine, listed)])
  const clock = { slot, ...(options.time !== undefined ? { time: options.time } : {}), ...(options.slotMs !== undefined ? { slotMs: options.slotMs } : {}) }
  const apps: CheckedApp[] = reachable.flatMap((r): CheckedApp[] => {
    const state = states.get(r.program)
    const own = mine.filter(a => a.program === r.program)
    // without an upgrade key the code can never change, so there is nothing to approve
    if (!own.length) return [{ ...r, ...(state?.slot && state.authority === null ? { kind: 'permanent' as const } : {}), ...(state ? { state } : {}) }]
    return own.map(approval => {
      const found = settings.get(approval)
      const types = approval.settings?.types ?? []
      const known = new Set(approval.settings?.accounts.map(a => a.address))
      const fresh = starts.flatMap(s => (s.owner === r.program && !known.has(s.address) ? types.filter(t => t.tag === s.tag).map(t => ({ account: s.address, of: t.name })) : []))
      const full: AppState = { ...state!, ...(found ? { settings: { changes: found.changes, fresh } } : {}) }
      return { ...r, state: full, approval, status: compareApproval(approval, full, clock) }
    })
  })
  return {
    apps,
    tables,
    approvals: mine,
    unapproved: apps.filter(a => a.kind === 'upgradeable' && !a.approval).map(a => a.program),
    stopped: apps.filter(a => a.status && a.status.status !== 'same' && a.status.status !== 'accepted'),
    slot,
  }
}

/** Holds approved settings against the chain. With `only`, just the accounts in that list. Approvals without settings are left out. */
export async function compareAllSettings(rpc: Rpc, approvals: Approval[], only?: Set<string>): Promise<Map<Approval, SettingsState>> {
  const out = new Map<Approval, SettingsState>()
  const wanted = approvals.flatMap(a => (a.settings ? a.settings.accounts.filter(s => !only || only.has(s.address)).map(s => ({ approval: a, account: s, type: a.settings!.types[s.type]! })) : []))
  for (const a of approvals) if (a.settings) out.set(a, { changes: [], fresh: [] })
  if (!wanted.length) return out
  const now = await getAccounts(rpc, wanted.map(w => w.account.address))
  wanted.forEach((w, i) => {
    const raw = now[i]
    const spans = raw && raw.owner === w.approval.program ? readSpans(w.type, fromBase64(raw.data[0])) : null
    out.get(w.approval)!.changes.push(...compareSettings(w.type, w.account.address, fromBase64(w.account.data), spans))
  })
  return out
}

/**
 * Reads the settings of an app as they are right now, for an approval. The map says where they are. The values come from the node.
 * null when the app has no settings that can be read.
 */
export async function readSettings(rpc: Rpc, program: string, map: SettingsMap): Promise<ApprovedSettings | null> {
  const types = map.types.map(parseSettingsType)
  const list = map.accounts.filter(a => isAddress(a.address) && types[a.type]).slice(0, MAX_SETTING_ACCOUNTS)
  if (!list.length) return null
  const now = await getAccounts(rpc, list.map(a => a.address))
  const accounts = list.flatMap((a, i) => {
    const raw = now[i]
    if (!raw || raw.owner !== program) return []
    const bytes = fromBase64(raw.data[0])
    const data = hasTag(types[a.type]!, bytes) ? copyOf(types[a.type]!, bytes) : null
    return data === null ? [] : [{ address: a.address, type: a.type, data }]
  })
  return accounts.length ? { types, accounts } : null
}

/** Average time per slot over the last measurements, or undefined when the node does not say. */
export async function measureSlotMs(rpc: Rpc): Promise<number | undefined> {
  try {
    const list = await rpc.call<{ numSlots: number; samplePeriodSecs: number }[]>('getRecentPerformanceSamples', [10])
    const slots = list.reduce((n, s) => n + s.numSlots, 0)
    return slots ? (list.reduce((n, s) => n + s.samplePeriodSecs, 0) * 1000) / slots : undefined
  } catch {
    return undefined
  }
}
