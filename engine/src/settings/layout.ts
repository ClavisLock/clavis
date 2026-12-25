import { cleanText, MAX_SETTING_DATA, MAX_SETTING_FIELDS, MAX_SETTING_SPANS, SETTING_BYTES, type SettingField, type SettingKind, type SettingsType } from '@clavis/core'
import { createHash } from 'node:crypto'
import { snake } from '../program/findings.ts'

/*
 * Finds the settings of an app in the interface file its team put on chain: which kinds of account hold them, and at which byte each
 * one sits. Only places that are the same in every account count. After the first part with a changing length nothing is certain
 * any more, so reading stops there.
 */

const MAX_FIELDS = 4000
/** Room between two settings that is compared along with them, when nothing in it moves. */
const GAP = 72

/** Accounts of one person: an order, a position, a stake. What stands in them is not a setting of the app. */
const PERSONAL = /(^|_)(user|position|order|orders|ticket|receipt|request|escrow|claim|claimer|member|player|proposal|vote|voter|delegate|delegation|buffer|idl|obligation|referral|referrer|deposit|withdrawal|stats|metrics|history|observation|oracle|tick|bin|queue|event|nonce|session|offer|listing|bid|loan|note|round|entry|participant|contributor|profile|openorders|open_orders|record|trade|swap_state|spending|bitmap|tracker|marker)(_|$)/
const SHARED = /(^|_)(config|configuration|configs|global|globals|setting|settings|param|params|parameters|controller|fee|fees|admin|authority|authorities|state|platform|protocol|program|programme|market|pool|pair|vault|bank|reserve|group|exchange|amm|curve|main|registry|factory|treasury|manager|hub|bridge|farm|launchpad|lending|whirlpool|core|clmm|lb|staking|stake_pool|app|data)(_|$)/
/** One of these for every pool, market or vault. The app has many of them, and each belongs to somebody else. */
const ONE_OF_MANY = /(^|_)(pool|pair|whirlpool|market|vault|reserve|curve|bank|farm|strategy|tree|launch|token|mint|bonding|sharing|collection|campaign|pot|lottery|raffle|auction|game|room|table|list|partner|integrator|creator)(_|$)/
const WHOLE_APP = /(^|_)(global|program|protocol|main)(_|$)/
/** Money that was collected, not a rate. */
const COLLECTED = /(^|_)fees?_(token|mint|amount|x|y|a|b|0|1|base|quote|sol|usdc?|lamports|balance)(_|$|\d)|_(a|b|x|y|base|quote)_fees?$|(^|_)amount_(x|y|a|b|0|1)$|(^|_)(protocol|fund|creator|lp|admin|platform|referral|partner|trading|swap)_fees$/
/** Numbers that move by themselves, with every trade or with time. */
const MOVES = /(^|_)(total|cumulative|accrued|accumulated|accumulator|collected|growth|last|latest|previous|volume|volumes|owed|pending|paid|claimed|earned|current|timestamp|slot|epoch|nonce|bump|bumps|padding|pad|unused|count|counter|counts|index|idx|id|liquidity|supply|balance|outstanding|available|borrowed|deposited|staked|unclaimed|uncollected|remaining|used|usage|spent|sequence|seq|next|started|updated|update|created|sum|realized|unrealized|stored|snapshot|checkpoint|historical|ema|twap|price|vol|volatility|sqrt|tick|won|won_by|lost|received|distributed|minted|burned|net|debt|shares|share_price)(_|$)/
/** The books of an app: what it owes, what is left over from a division. A smallest or largest amount next to them is a setting again. */
const BOOKS = /(^|_)(ledgers?|accruals?|accounting|remainders?|residuals?|residue|leftovers?|dust|unpaid|payables?|claimables?|liability|liabilities)(_|$)|(^|_)(reserves?(_(a|b|x|y|base|quote|\d))?|sold|sold_rate_per_[a-z]+|fraction_q\d+)$/
const BOUND = /(^|_)(max|maximum|min|minimum|threshold|limit|cap)(_|$)/
/** What one token is worth in another one. It follows the market. */
const EXCHANGE = /(^|_)(conversion|exchange)_rates?(_|$)/
/** An account that is a list of such rates. Its other big numbers are worked out from them. */
const RATE_LIST = /(^|_)(rates|prices|quotes)$/
const RESERVED = /^(_|reserved(_|\d|$)|__|padding|pad\d|unused|extra_space|future|space)/
const FEE = /(^|_)(fee|fees|bps|rate|rates|royalty|royalties|tax|taxes|commission|spread|toll|cut|take|rake|penalty|charge|charges|basis_points|cashback)(_|$|s$)/
const LIMIT = /(^|_)(max|maximum|min|minimum|cap|limit|limits|threshold|ceiling|floor|allowed|ltv|leverage|cooldown|delay|duration|lockup|period|timelock|f[a]ctor|weight|ratio|slippage|deviation|staleness|max_age|age|tolerance)(_|$)/
const SWITCH = /(^|_)(paused?|is_paused|pausing|frozen|freeze|halted|halt|disabled?|enabled?|is_enabled|active|is_active|status|allow|whitelist|whitelisted|permissionless|permissioned|locked|kill|flags?)(_|$)|(^|_)(enable|disable|allow|pause)/
const ADMIN = /(^|_)(admin|admins|authority|authorities|owner|operator|operators|governance|governor|manager|guardian|pauser|keeper|creator|controller|multisig|signer|signers|super|council|dao|recipient|recipients|receiver|treasury|collector|destination|beneficiary|fee_account|fee_wallet|fee_receiver|deployer|upgrader|curator|minter|crank|cranker|delegate|updater|backend|cosigner|executor|withdrawer)(_|$|\d)/
const PRICE = /(^|_)(oracle|oracles|price|feed|feeds|pyth|switchboard|chainlink|scope|aggregator|price_account|price_feed)(_|$|\d)/

export function kindOfField(path: string, type: string): SettingKind | null {
  const name = path.split('.').at(-1)!.replace(/\[\d+\]/g, '')
  const all = path.replace(/\[\d+\]/g, '').replace(/\./g, '_')
  if (RESERVED.test(name)) return null
  if (type === 'pubkey') return PRICE.test(all) ? 'price' : ADMIN.test(name) || ADMIN.test(all) ? 'admin' : null
  if (type === 'bool') return SWITCH.test(name) || /^(is|has|can|allow|enable|disable|require|use)_/.test(name) ? 'switch' : FEE.test(name) ? 'fee' : null
  if (MOVES.test(name) || EXCHANGE.test(name) || (BOOKS.test(all) && !BOUND.test(name))) return null
  if (COLLECTED.test(name) && /^[ui](64|128|256)$/.test(type)) return null
  if (FEE.test(name)) return 'fee'
  if (LIMIT.test(name)) return 'limit'
  if (type === 'u8' && SWITCH.test(name)) return 'switch'
  // a plain number inside a group that is all about fees
  return FEE.test(all) && !MOVES.test(all) ? 'fee' : null
}

interface Place {
  path: string
  at: number
  type: string
  len: number
}

/** Walks through a type from a place on. Returns the place behind it, or null when its length is not the same everywhere. */
function walk(type: any, at: number, path: string, types: Map<string, any>, out: Place[], depth = 0): number | null {
  if (depth > 8 || out.length > MAX_FIELDS) return null
  if (typeof type === 'string') {
    const len = (Object.hasOwn(SETTING_BYTES, type) ? SETTING_BYTES[type] : type === 'publicKey' ? 32 : 0)
    if (!len) return null
    out.push({ path, at, type: type === 'publicKey' ? 'pubkey' : type, len })
    return at + len
  }
  if (!type || typeof type !== 'object') return null
  if (Array.isArray(type.array)) {
    const [inner, count] = type.array
    if (!Number.isSafeInteger(count) || count < 0 || count > 100_000) return null
    if (inner === 'u8') {
      if (count) out.push({ path, at, type: 'bytes', len: count })
      return at + count
    }
    let next: number | null = at
    for (let i = 0; i < count; i++) {
      // long lists are only measured, their parts are not settings anybody could read
      if (i === 32) {
        const one: number = (next! - at) / 32
        return at + one * count
      }
      next = walk(inner, next!, `${path}[${i}]`, types, out, depth + 1)
      if (next === null) return null
    }
    return next
  }
  if (type.defined !== undefined) {
    const name = typeof type.defined === 'string' ? type.defined : type.defined?.name
    const d = types.get(String(name))
    if (type.defined?.generics?.length) return null
    return d ? body(d, at, path, types, out, depth + 1) : null
  }
  return null
}

function body(d: any, at: number, path: string, types: Map<string, any>, out: Place[], depth: number): number | null {
  if (d?.kind === 'struct') {
    if (!Array.isArray(d.fields)) return d.fields === undefined ? at : null
    let next: number | null = at
    for (const [i, f] of d.fields.entries()) {
      const name = typeof f === 'object' && f && typeof f.name === 'string' ? cleanText(snake(f.name), 60) : String(i)
      next = walk(typeof f === 'object' && f && 'type' in f ? f.type : f, next!, path ? `${path}.${name}` : name, types, out, depth)
      if (next === null) return null
    }
    return next
  }
  if (d?.kind === 'enum' && Array.isArray(d.variants) && d.variants.every((v: any) => !v?.fields || !v.fields.length)) {
    out.push({ path, at, type: 'u8', len: 1 })
    return at + 1
  }
  if (d?.kind === 'type' || d?.kind === 'alias') return walk(d.alias ?? d.value, at, path, types, out, depth)
  return null
}

/**
 * Can this be something that moves by itself? An address or a switch never is: somebody changed it, however often it happens. Were it
 * left out after a few changes, moving it back and forth would be enough to make it disappear from every lock.
 */
export const canMove = (f: Pick<SettingField, 'type'> & { kind: SettingKind | null }): boolean => f.type !== 'pubkey' && f.type !== 'bool' && f.kind !== 'switch' && f.kind !== 'admin' && f.kind !== 'price'
/** Numbers of up to four bytes hold rates and limits. Balances and totals do not fit in there. */
export const isSmall = (type: string): boolean => (SETTING_BYTES[type] ?? 0) <= 4

const hex = (list: number[]) => Buffer.from(list).toString('hex')
const RANK: Record<SettingKind, number> = { fee: 0, admin: 1, price: 2, switch: 3, limit: 4 }

/** A kind of account with settings, and what the engine needs to know about it besides. */
export interface FoundType extends SettingsType {
  /** One account for the whole app, or a few. Not one for every pool or market. */
  wide: boolean
}

/**
 * Which bytes are compared. Settings that lie side by side are taken together, also with addresses and filling between them. A number
 * that is not a setting is never taken along, because it may move with every trade.
 */
export function spansOf(fields: SettingField[], places: Place[]): { spans: [number, number][]; fields: SettingField[] } {
  const bytes = (f: SettingField) => SETTING_BYTES[f.type]!
  const chosen = new Set(fields.map(f => f.at))
  /** Known, and not a number: safe to take along. */
  const calm = (from: number, to: number) => {
    let at = from
    for (const p of places) {
      if (p.at + p.len <= from || p.at >= to || chosen.has(p.at)) continue
      if (p.at > at || !(p.type === 'pubkey' || p.type === 'bool' || /(^|[._])(bump|bumps|padding|pad|reserved|unused|version|_+)\d*(\[\d+\])?$/.test(p.path))) return false
      at = p.at + p.len
    }
    return at >= to
  }
  let kept = [...fields]
  for (;;) {
    kept.sort((a, b) => a.at - b.at)
    const groups: { from: number; to: number; fields: SettingField[] }[] = []
    for (const f of kept) {
      const last = groups.at(-1)
      if (last && (f.at <= last.to || (f.at - last.to <= GAP && calm(last.to, f.at)))) {
        last.to = Math.max(last.to, f.at + bytes(f))
        last.fields.push(f)
      } else groups.push({ from: f.at, to: f.at + bytes(f), fields: [f] })
    }
    const total = groups.reduce((n, g) => n + g.to - g.from, 0)
    if (groups.length <= MAX_SETTING_SPANS && total <= MAX_SETTING_DATA) return { spans: groups.map(g => [g.from, g.to - g.from]), fields: kept }
    // too scattered: the group that says least goes first
    const weight = (g: (typeof groups)[number]) => Math.min(...g.fields.map(f => RANK[f.kind])) * 100 - g.fields.length
    const drop = groups.reduce((a, b) => (weight(b) >= weight(a) ? b : a))
    kept = kept.filter(f => !drop.fields.includes(f))
    if (!kept.length) return { spans: [], fields: [] }
  }
}

/** The kinds of account that hold settings, from an Anchor interface file (both forms). `moving` names settings that were seen moving by themselves. */
export function settingsTypes(idl: any, moving: ReadonlySet<string> = new Set()): FoundType[] {
  if (!idl || typeof idl !== 'object' || !Array.isArray(idl.accounts)) return []
  const types = new Map<string, any>()
  for (const t of [...(Array.isArray(idl.types) ? idl.types : []), ...idl.accounts]) if (typeof t?.name === 'string' && t.type) types.set(t.name, t.type)
  const out: FoundType[] = []
  for (const a of idl.accounts.slice(0, 200)) {
    if (typeof a?.name !== 'string') continue
    const label = cleanText(a.name.split('::').at(-1)!, 60)
    const name = snake(label)
    if (!label || PERSONAL.test(name) || !SHARED.test(name)) continue
    const d = types.get(a.name)
    if (!d) continue
    const tag = Array.isArray(a.discriminator) ? (a.discriminator.length === 8 && a.discriminator.every((x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 256) ? hex(a.discriminator) : null) : createHash('sha256').update(`account:${a.name}`).digest('hex').slice(0, 16)
    if (!tag || out.some(t => t.tag === tag)) continue
    const places: Place[] = []
    body(d, 8, '', types, places, 0)
    const rates = RATE_LIST.test(name) && places.some(p => EXCHANGE.test(p.path))
    const found: SettingField[] = places.flatMap(p => {
      const kind = p.type === 'bytes' || p.path.length > 80 || !p.path ? null : kindOfField(p.path, p.type)
      return kind && !(canMove({ type: p.type, kind }) && (moving.has(`${label}.${p.path}`) || (rates && !isSmall(p.type)))) ? [{ name: p.path, kind, at: p.at, type: p.type }] : []
    })
    const few = found.length > MAX_SETTING_FIELDS ? [...found].sort((x, y) => RANK[x.kind] - RANK[y.kind] || x.at - y.at).slice(0, MAX_SETTING_FIELDS) : found
    const { spans, fields } = spansOf(few, places)
    if (!fields.length) continue
    out.push({ name: label, tag, fields, spans, wide: WHOLE_APP.test(name) || !ONE_OF_MANY.test(name) })
  }
  return out
}
