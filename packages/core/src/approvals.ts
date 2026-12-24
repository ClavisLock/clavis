import { isAddress } from './bytes.js'
import { type ApprovedSettings, checksFor, parseSettings, type SettingChange, type SettingsCheck } from './settings.js'
import { cleanText } from './text.js'

/**
 * Which checks an approval puts into a transaction.
 * - `exact`: only the version that was approved.
 * - `wait`: the approved version, or a newer one that has been live for `waitSeconds`.
 * - `any`: every version. Only useful together with `key`.
 */
export type CodeRule = 'exact' | 'wait' | 'any'

export interface LockRule {
  code: CodeRule
  /** Also stop when the upgrade key is no longer the one that was approved. */
  key: boolean
  waitSeconds?: number
}

export interface Approval {
  v: 1
  program: string
  /** Deploy slot of the approved version. */
  slot: number
  /** SHA-256 of the approved code, without trailing zero bytes. */
  codeHash: string
  /** Who could change the app when it was approved. null means nobody. */
  authority: string | null
  rule: LockRule
  approvedAt: number
  expiresAt?: number
  /** Only a label for people. Never used by the lock. */
  name?: string
  /** A copy of the app's settings when it was approved. With it, the lock also stops when one of them is different. */
  settings?: ApprovedSettings
}

/** What the chain says about an app at this moment. */
export interface AppState {
  program: string
  /** null when the app was closed. */
  slot: number | null
  authority: string | null
  /** Bytes in the ProgramData account. */
  size?: number
  /** Only when the approval holds settings: how they differ from the approved ones. */
  settings?: SettingsState
}

export interface SettingsState {
  changes: SettingChange[]
  /** Settings accounts of the app in this transaction that the approval does not hold. */
  fresh: { account: string; of: string }[]
}

export const MAX_WAIT_SECONDS = 90 * 86400
export const MAX_NAME = 60

export class ApprovalError extends Error {
  override name = 'ApprovalError'
}

const FIELDS = new Set(['v', 'program', 'slot', 'codeHash', 'authority', 'rule', 'approvedAt', 'expiresAt', 'name', 'settings'])
const RULE_FIELDS = new Set(['code', 'key', 'waitSeconds'])
const whole = (n: unknown, max = Number.MAX_SAFE_INTEGER): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max

/** Strict: unknown fields, wrong types and impossible values are errors, not guesses. */
export function parseApproval(input: unknown): Approval {
  const bad = (why: string): never => {
    throw new ApprovalError(why)
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) bad('an approval must be an object')
  const a = input as Record<string, unknown>
  for (const k of Object.keys(a)) if (!FIELDS.has(k)) bad(`unknown field "${k.slice(0, 40)}"`)
  if (a.v !== 1) bad('unknown approval version')
  if (!isAddress(a.program)) bad('program is not an address')
  if (!whole(a.slot) || a.slot === 0) bad('slot must be a whole number')
  if (typeof a.codeHash !== 'string' || !/^[0-9a-f]{64}$/.test(a.codeHash)) bad('codeHash must be a SHA-256 in lower case hex')
  if (a.authority !== null && !isAddress(a.authority)) bad('authority must be an address or null')
  if (!whole(a.approvedAt, 1e11)) bad('approvedAt must be unix seconds')
  if (a.expiresAt !== undefined && !whole(a.expiresAt, 1e11)) bad('expiresAt must be unix seconds')
  if (a.name !== undefined && (typeof a.name !== 'string' || a.name.length > MAX_NAME)) bad(`name must be text of at most ${MAX_NAME} characters`)
  const rule = parseRule(a.rule)
  const out: Approval = {
    v: 1,
    program: a.program as string,
    slot: a.slot as number,
    codeHash: a.codeHash as string,
    authority: a.authority as string | null,
    rule,
    approvedAt: a.approvedAt as number,
  }
  if (a.expiresAt !== undefined) out.expiresAt = a.expiresAt as number
  if (a.name !== undefined) out.name = cleanText(a.name as string, MAX_NAME)
  if (a.settings !== undefined)
    try {
      out.settings = parseSettings(a.settings)
    } catch (e) {
      bad((e as Error).message)
    }
  return out
}

export function parseRule(input: unknown): LockRule {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new ApprovalError('rule must be an object')
  const r = input as Record<string, unknown>
  for (const k of Object.keys(r)) if (!RULE_FIELDS.has(k)) throw new ApprovalError(`unknown field "rule.${k.slice(0, 40)}"`)
  if (r.code !== 'exact' && r.code !== 'wait' && r.code !== 'any') throw new ApprovalError('rule.code must be exact, wait or any')
  if (typeof r.key !== 'boolean') throw new ApprovalError('rule.key must be true or false')
  if (r.code === 'any' && !r.key) throw new ApprovalError('a rule must check something: the code, the key, or both')
  if (r.code === 'wait') {
    if (!whole(r.waitSeconds, MAX_WAIT_SECONDS) || r.waitSeconds < 60) throw new ApprovalError('rule.waitSeconds must be between 60 seconds and 90 days')
    return { code: 'wait', key: r.key, waitSeconds: r.waitSeconds }
  }
  if (r.waitSeconds !== undefined) throw new ApprovalError('rule.waitSeconds only belongs to the wait rule')
  return { code: r.code, key: r.key }
}

export const EXACT: LockRule = { code: 'exact', key: false }

/** Makes an approval from what the user was shown. Call this only after the user has said yes. */
export function makeApproval(
  shown: { program: string; slot: number; codeHash: string; authority: string | null },
  options: { rule?: LockRule; expiresAt?: number; name?: string; now?: number; settings?: ApprovedSettings | null } = {},
): Approval {
  return parseApproval({
    v: 1,
    program: shown.program,
    slot: shown.slot,
    codeHash: shown.codeHash,
    authority: shown.authority,
    rule: options.rule ?? EXACT,
    approvedAt: options.now ?? Math.floor(Date.now() / 1000),
    ...(options.expiresAt !== undefined ? { expiresAt: options.expiresAt } : {}),
    ...(options.name ? { name: cleanText(options.name, MAX_NAME) } : {}),
    ...(options.settings ? { settings: options.settings } : {}),
  })
}

/** Slots take about 200 ms at the shortest. Using a value that is too large would make a wait too short, so it is capped. */
export const FASTEST_SLOT_MS = 200
export const slotsForWait = (seconds: number, measuredSlotMs = FASTEST_SLOT_MS): number =>
  Math.ceil((seconds * 1000) / Math.max(50, Math.min(FASTEST_SLOT_MS, measuredSlotMs)))

export type AppStatus =
  | { status: 'same' }
  | { status: 'accepted'; slot: number }
  | { status: 'changed'; approvedSlot: number; slot: number }
  | { status: 'waiting'; approvedSlot: number; slot: number; readyAtSlot: number }
  | { status: 'key-moved'; approved: string | null; now: string | null }
  | { status: 'expired'; at: number }
  /** The code is fine, but a setting is not the approved one, or the transaction uses a settings account nobody approved. */
  | { status: 'settings'; changes: SettingChange[]; fresh: { account: string; of: string }[] }
  | { status: 'closed' }

/** Compares an approval with the chain, so a person can be told before signing. The transaction itself does not rely on it. */
export function compareApproval(a: Approval, now: AppState, clock: { slot: number; time?: number; slotMs?: number }): AppStatus {
  if (now.program !== a.program) throw new Error('state belongs to another app')
  if (now.slot === null) return { status: 'closed' }
  if (a.expiresAt !== undefined && (clock.time ?? Date.now() / 1000) > a.expiresAt) return { status: 'expired', at: a.expiresAt }
  if (a.rule.key && now.authority !== a.authority) return { status: 'key-moved', approved: a.authority, now: now.authority }
  const s = a.settings ? now.settings : undefined
  const settings: AppStatus | null = s && (s.changes.length || s.fresh.length) ? { status: 'settings', ...s } : null
  if (now.slot === a.slot || a.rule.code === 'any') return settings ?? { status: 'same' }
  if (a.rule.code === 'wait' && now.slot > a.slot) {
    const readyAtSlot = now.slot + slotsForWait(a.rule.waitSeconds!, clock.slotMs)
    return clock.slot >= readyAtSlot ? (settings ?? { status: 'accepted', slot: now.slot }) : { status: 'waiting', approvedSlot: a.slot, slot: now.slot, readyAtSlot }
  }
  return { status: 'changed', approvedSlot: a.slot, slot: now.slot }
}

/** The checks one app gets inside a transaction. */
export interface AppLock {
  program: string
  slot?: number
  authority?: string | null
  /** The network must have reached this slot (the wait rule). */
  notBeforeSlot?: number
  /** Unix seconds after which the transaction must fail (a time limit). */
  notAfter?: number
  size?: number
  /** Accounts whose settings must be the approved ones. Only those the transaction uses are checked. */
  settings?: SettingsCheck[]
}

/**
 * Turns an approval into checks. The version always comes from the approval. `state` is only used by the wait rule, to name the
 * newer version, and then the chain itself checks that version's age.
 */
export function lockFor(a: Approval, state?: AppState, slotMs?: number): AppLock {
  const lock: AppLock = { program: a.program }
  if (state && state.program !== a.program) throw new Error('state belongs to another app')
  if (a.rule.code !== 'any') lock.slot = a.slot
  if (a.rule.code === 'wait' && state?.slot && state.slot > a.slot) {
    lock.slot = state.slot
    lock.notBeforeSlot = state.slot + slotsForWait(a.rule.waitSeconds!, slotMs)
  }
  if (a.rule.key) lock.authority = a.authority
  if (a.expiresAt !== undefined) lock.notAfter = a.expiresAt
  if (state?.size) lock.size = state.size
  if (a.settings) lock.settings = checksFor(a.settings)
  return lock
}
