import { keccak_256 } from '@noble/hashes/sha3'
import { base58encode, concat, equalBytes, fromBase64, isAddress, toBase64 } from './bytes.js'
import { cleanText } from './text.js'

/**
 * Settings are numbers and addresses an app keeps in an account of its own: fees, limits, who may change them, which price feed is
 * read. A team can change them without new code. An approval can hold a copy, and the lock then compares the account with that copy
 * inside the transaction.
 */
export type SettingKind = 'fee' | 'limit' | 'switch' | 'admin' | 'price'
export const SETTING_KINDS: readonly SettingKind[] = ['fee', 'limit', 'switch', 'admin', 'price']

export interface SettingField {
  /** As the team calls it, with dots between groups. */
  name: string
  kind: SettingKind
  /** The first byte in the account. */
  at: number
  type: string
}

/** One kind of account that holds settings. */
export interface SettingsType {
  name: string
  /** The first eight bytes of every such account, in hex. */
  tag: string
  fields: SettingField[]
  /** The parts of the account that are compared: first byte and length. Every field lies in one of them. */
  spans: [at: number, length: number][]
}

export interface ApprovedAccount {
  address: string
  /** Place in the list of types. */
  type: number
  /** What the spans held when the settings were approved, one after another, in base64. */
  data: string
}
export interface ApprovedSettings {
  types: SettingsType[]
  accounts: ApprovedAccount[]
}

/** Where the settings of an app are. This is what the engine answers. The values are always read from a Solana node. */
export interface SettingsMap {
  types: SettingsType[]
  accounts: { address: string; type: number }[]
}

export interface SettingChange {
  account: string
  /** The kind of account, as the team calls it. */
  of: string
  name: string
  kind: SettingKind | null
  type: string
  from: string | null
  to: string | null
}

export const SETTING_BYTES: Record<string, number> = { bool: 1, u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, f32: 4, u64: 8, i64: 8, f64: 8, u128: 16, i128: 16, u256: 32, i256: 32, pubkey: 32 }
export const MAX_SETTING_TYPES = 12
export const MAX_SETTING_ACCOUNTS = 64
export const MAX_SETTING_FIELDS = 64
export const MAX_SETTING_SPANS = 8
/** Bytes of one account that can be compared. */
export const MAX_SETTING_DATA = 4096

const whole = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max
const only = (o: object, fields: string[], what: string) => {
  for (const k of Object.keys(o)) if (!fields.includes(k)) throw new Error(`unknown field "${what}.${k.slice(0, 40)}"`)
}
const record = (x: unknown, what: string): Record<string, unknown> => {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new Error(`${what} must be an object`)
  return x as Record<string, unknown>
}
const list = (x: unknown, max: number, what: string): unknown[] => {
  if (!Array.isArray(x) || x.length > max) throw new Error(`${what} must be a list of at most ${max}`)
  return x
}

/** Strict, like everything else in an approval. */
export function parseSettingsType(input: unknown): SettingsType {
  const t = record(input, 'a settings type')
  only(t, ['name', 'tag', 'fields', 'spans'], 'type')
  if (typeof t.name !== 'string' || !t.name || t.name.length > 60) throw new Error('the name of a settings type must be short text')
  if (typeof t.tag !== 'string' || !/^[0-9a-f]{16}$/.test(t.tag)) throw new Error('the tag of a settings type must be eight bytes in hex')
  let end = 8
  let total = 0
  const spans = list(t.spans, MAX_SETTING_SPANS, 'spans').map((s): [number, number] => {
    if (!Array.isArray(s) || s.length !== 2 || !whole(s[0], 10_000_000) || !whole(s[1], MAX_SETTING_DATA) || s[1] < 1 || s[0] < end) throw new Error('the spans of a settings type must follow each other')
    end = s[0] + s[1]
    total += s[1]
    return [s[0], s[1]]
  })
  if (!spans.length || total > MAX_SETTING_DATA) throw new Error(`a settings type compares between 1 and ${MAX_SETTING_DATA} bytes`)
  const fields = list(t.fields, MAX_SETTING_FIELDS, 'fields').map((x): SettingField => {
    const f = record(x, 'a setting')
    only(f, ['name', 'kind', 'at', 'type'], 'setting')
    if (typeof f.name !== 'string' || !f.name || f.name.length > 80) throw new Error('the name of a setting must be short text')
    if (!SETTING_KINDS.includes(f.kind as SettingKind)) throw new Error('unknown kind of setting')
    const bytes = typeof f.type === 'string' && Object.hasOwn(SETTING_BYTES, f.type) ? SETTING_BYTES[f.type]! : 0
    if (!bytes || !whole(f.at, 10_000_000) || !spans.some(([at, n]) => (f.at as number) >= at && (f.at as number) + bytes <= at + n)) throw new Error('a setting lies outside of what is compared')
    return { name: cleanText(f.name, 80), kind: f.kind as SettingKind, at: f.at, type: f.type as string }
  })
  if (!fields.length) throw new Error('a settings type without settings')
  return { name: cleanText(t.name, 60), tag: t.tag, fields, spans }
}

export function parseSettings(input: unknown): ApprovedSettings {
  const s = record(input, 'settings')
  only(s, ['types', 'accounts'], 'settings')
  const types = list(s.types, MAX_SETTING_TYPES, 'settings.types').map(parseSettingsType)
  const seen = new Set<string>()
  const accounts = list(s.accounts, MAX_SETTING_ACCOUNTS, 'settings.accounts').map((x): ApprovedAccount => {
    const a = record(x, 'a settings account')
    only(a, ['address', 'type', 'data'], 'settings account')
    if (!isAddress(a.address) || seen.has(a.address)) throw new Error('a settings account must be an address that is listed once')
    seen.add(a.address)
    const type = whole(a.type, MAX_SETTING_TYPES) ? types[a.type] : undefined
    if (!type) throw new Error('a settings account names a type that is not listed')
    if (typeof a.data !== 'string' || a.data.length > MAX_SETTING_DATA * 2 || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.data)) throw new Error('the copy of a settings account must be base64')
    if (fromBase64(a.data).length !== spanBytes(type)) throw new Error('the copy of a settings account has another length than its type')
    return { address: a.address, type: a.type as number, data: a.data }
  })
  if (!types.length || !accounts.length) throw new Error('settings without an account')
  return { types, accounts }
}

const spanBytes = (t: SettingsType) => t.spans.reduce((n, [, l]) => n + l, 0)

/** The compared parts of an account, one after another. null when the account is not of this type any more. */
export function readSpans(type: SettingsType, account: Uint8Array): Uint8Array | null {
  if (!hasTag(type, account)) return null
  const last = type.spans.at(-1)!
  if (account.length < last[0] + last[1]) return null
  return concat(...type.spans.map(([at, n]) => account.subarray(at, at + n)))
}
export const hasTag = (type: SettingsType, account: Uint8Array): boolean => account.length >= 8 && tagOf(account) === type.tag
export const tagOf = (account: Uint8Array): string => [...account.subarray(0, 8)].map(b => b.toString(16).padStart(2, '0')).join('')

/** One setting as text: a whole number, true or false, or an address. */
export function settingValue(type: SettingsType, field: SettingField, spans: Uint8Array): string {
  let before = 0
  for (const [at, n] of type.spans) {
    if (field.at >= at && field.at < at + n) return valueOf(field.type, spans.subarray(before + field.at - at, before + field.at - at + SETTING_BYTES[field.type]!))
    before += n
  }
  throw new Error('a setting lies outside of what is compared')
}

function valueOf(type: string, b: Uint8Array): string {
  if (type === 'pubkey') return base58encode(b)
  if (type === 'bool') return b[0] ? 'true' : 'false'
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (type === 'f32') return String(v.getFloat32(0, true))
  if (type === 'f64') return String(v.getFloat64(0, true))
  let n = 0n
  for (let i = b.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(b[i]!)
  if (type[0] === 'i' && b[b.length - 1]! & 0x80) n -= 1n << BigInt(b.length * 8)
  return String(n)
}

/** What is different between an approved copy and the account now. `now` is null when the account is gone or became something else. */
export function compareSettings(type: SettingsType, account: string, approved: Uint8Array, now: Uint8Array | null): SettingChange[] {
  if (now && equalBytes(approved, now)) return []
  if (!now) return [{ account, of: type.name, name: '', kind: null, type: '', from: null, to: null }]
  const out: SettingChange[] = type.fields.flatMap(f => {
    const from = settingValue(type, f, approved)
    const to = settingValue(type, f, now)
    return from === to ? [] : [{ account, of: type.name, name: f.name, kind: f.kind, type: f.type, from, to }]
  })
  // something between the named settings
  return out.length ? out : [{ account, of: type.name, name: '', kind: null, type: '', from: '', to: '' }]
}

/** The name of a setting for people: "pool_fees.trade_fee_bps" becomes "trade fee". */
export function settingLabel(name: string): string {
  const parts = name.split('.')
  let last = parts.at(-1)!
  // a name that says nothing alone keeps its group
  if (/^(v|value|amount|numerator|denominator|bps|rate|address|key|status|enabled|authority|\d+)(\[\d+\])?$/.test(last) && parts.length > 1) last = `${parts.at(-2)} ${last === 'v' || last === 'value' ? '' : last}`
  return last
    .replace(/\[(\d+)\]/g, (_, n) => ` ${Number(n) + 1}`)
    .replace(/_?(basis_points|bps|pct|percent|percentage)(?=_|$| )/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || cleanText(name.replace(/_/g, ' '), 80)
}

const grouped = (n: string) => n.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** The value of a setting for people. A percent sign only where the name says what the number means. */
export function settingText(field: { name: string; type: string }, value: string | null): string {
  if (value === null || value === '') return 'not known'
  if (field.type === 'bool') return value === 'true' ? 'on' : 'off'
  if (field.type === 'pubkey') return value === '11111111111111111111111111111111' ? 'nobody' : value
  if (/^-?\d+$/.test(value) && value.length < 15) {
    const last = field.name.split('.').at(-1)!
    const n = Number(value)
    if (/(^|_)(bps|basis_points)(_|$)/.test(last)) return `${trim(n / 100)}%`
    if (/(^|_)(pct|percent|percentage)(_|$)/.test(last)) return `${trim(n)}%`
    if (/(_|^)(seconds|secs)$/.test(last) && n >= 60) return n % 86_400 === 0 ? plural(n / 86_400, 'day') : n % 3600 === 0 ? plural(n / 3600, 'hour') : n % 60 === 0 ? plural(n / 60, 'minute') : plural(n, 'second')
  }
  return /^-?\d+$/.test(value) ? grouped(value) : value
}
const trim = (n: number) => String(Number(n.toFixed(2)))
const plural = (n: number, one: string) => `${grouped(String(n))} ${one}${n === 1 ? '' : 's'}`

/** One comparison the transaction makes: these bytes of this account must be exactly the approved ones. */
export interface SettingsCheck {
  account: string
  spans: { at: number; data: Uint8Array }[]
}

export const checksFor = (s: ApprovedSettings): SettingsCheck[] =>
  s.accounts.map(a => {
    const all = fromBase64(a.data)
    let from = 0
    return { account: a.address, spans: s.types[a.type]!.spans.map(([at, n]) => ({ at, data: all.slice(from, (from += n)) })) }
  })

export const copyOf = (type: SettingsType, account: Uint8Array): string | null => {
  const s = readSpans(type, account)
  return s && toBase64(s)
}
export const spanHash = (data: Uint8Array): Uint8Array => keccak_256(data)
