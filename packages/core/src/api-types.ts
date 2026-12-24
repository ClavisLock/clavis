import type { HolderLevel } from './levels.js'
import type { SettingChange, SettingsType } from './settings.js'

/** What the Clavis read API answers. Shared by the engine, the SDK, the command line and the site. */

export type ChangeLevel = 'same' | 'control' | 'interface' | 'behaviour' | 'logic' | 'rebuild' | 'unknown'
export type FeedKind = 'change' | 'new' | 'key' | 'frozen' | 'closed' | 'upload' | 'settings'

export type KeyHolder =
  | { kind: 'nobody'; text: string }
  | { kind: 'wallet'; address: string; text: string }
  | { kind: 'team'; address: string; needed: number; members: number; delaySeconds: number; wallet: string; service: string; text: string }
  | { kind: 'program'; address: string; by?: string; text: string }

export interface AppLabel {
  program: string
  /** null when no public source names the app. Then only the address is shown. */
  name: string | null
  /** `list`: checked against the team's documentation. `security`: the app's own security.txt. `interface`: its interface file on chain. */
  nameFrom: 'list' | 'security' | 'interface' | null
}

export interface FeedEvent {
  id: number
  kind: FeedKind
  app: AppLabel & { calls: number }
  slot: number
  /** Unix seconds. */
  time: number
  timeExact: boolean
  /** When the engine noticed it, or null for changes read later from the app's history. */
  seen: number | null
  level: ChangeLevel | null
  headline: string
  /** The first sentences of the explanation, or a plain line when nothing is compared yet. */
  summary: string
  /** `ready`: compared and explained. `working`: the engine is on it. `none`: the older code is not saved and could not be put together. */
  state: 'ready' | 'working' | 'none'
  fromSlot: number | null
  signature: string | null
  key: { from: KeyHolder | null; to: KeyHolder | null }
  /** Unix seconds when the new code was first uploaded, and when it was handed to the app's key. */
  uploadedAt: number | null
  handedAt: number | null
  /** For kind `settings`: every setting that is different, with its value before and after. */
  settings?: SettingChange[]
}

/** The settings of an app, as the engine read them last. An approval reads the values again from a Solana node. */
export interface AppSettings {
  /** `reading`: ask again in a few seconds. `none`: the team put no interface file on chain, or it names no settings. */
  state: 'ready' | 'reading' | 'none'
  types: SettingsType[]
  accounts: { address: string; type: number; values: string[]; readAt: number }[]
  /** Unix seconds of the first look, so it is clear since when changes are known. */
  since: number | null
}

export interface EvidenceItem {
  id: string
  kind: string
  title: string
  detail: string[]
  where: string
}
export interface ExplainedChange {
  headline: string
  sentences: { text: string; evidence: string[] }[]
  evidence: EvidenceItem[]
  /** `rules`: written from the findings by fixed rules. `model`: written by a language model, every sentence checked against the evidence. */
  by: 'rules' | 'model'
}

export interface VersionInfo {
  slot: number
  hash: string
  size: number
  /** `chain`: saved while it was live. `rebuilt`: put together from its public upload transactions. */
  source: 'chain' | 'rebuilt' | 'upload'
}

export interface TransactionTest {
  signature: string
  instruction: string
  before: { ok: boolean; error: string | null; compute: number }
  after: { ok: boolean; error: string | null; compute: number }
  same: boolean | null
  differences: { account: string; mint: string; mine: boolean; before: string; after: string }[]
}

export interface CodeComparison {
  sameCode: boolean
  rebuilt: boolean
  size: { from: number; to: number }
  instructions: { added: string[]; removed: string[]; from: number; to: number; known: boolean }
  shape: { name: string; accounts?: { added: string[]; removed: string[] }; args?: { added: string[]; removed: string[] } }[]
  texts: { added: string[]; removed: string[] }
  /** `lines`: functions that differ only in numbers that look like line numbers of the source. They are not in `changed`. */
  functions: { same: number; changed: number; added: number; removed: number; from: number; to: number; lines?: number }
  /** Which instructions run the changed or added functions. `shared`: functions that many instructions run. */
  where?: { instructions: string[]; shared: number }
  numbers: { from: string; to: string; texts: string[] }[]
  constants: { from: string; to: string }[]
  syscalls: { added: string[]; removed: string[] }
  mentions: { added: AppLabel[]; removed: AppLabel[] }
  security: { field: string; from: string | null; to: string | null }[]
}

export interface ChangeDetail {
  event: FeedEvent
  explanation: ExplainedChange | null
  comparison: CodeComparison | null
  tests: TransactionTest[]
  from: VersionInfo | null
  to: VersionInfo | null
}

/** The difference between any two saved versions of one app, for somebody who approved an older one. */
export interface VersionDifference {
  app: AppLabel
  from: VersionInfo
  to: VersionInfo
  level: ChangeLevel
  explanation: ExplainedChange
  comparison: CodeComparison
  /** Deploys between the two. */
  between: number
}

export interface OpenUpload {
  address: string
  key: KeyHolder | null
  size: number
  /** Unix seconds, null when it was there before anybody looked. */
  firstSeen: number | null
  handedAt: number | null
  /** The app this code was matched with, by its texts and functions. */
  app: AppLabel | null
  likeness: number | null
  /** Every app the same key can change, when no match was possible. */
  oneOf: AppLabel[]
}

export interface AppSummary extends AppLabel {
  known: boolean
  closed: boolean
  slot: number | null
  /** Unix seconds of the last deploy, when known. */
  deployedAt: number | null
  key: KeyHolder | null
  openUploads: number
  /** Calls seen in the blocks the engine read. They fade, so this means used lately. */
  calls: number
  /** The newest change that is compared, or null. */
  last: FeedEvent | null
}

export interface AppDetail extends AppSummary {
  link: string | null
  codeHash: string | null
  size: number | null
  /** Program file format, 0 to 3. */
  format: number | null
  compiler: string[]
  instructions: { name: string; from: 'code' | 'interface' }[]
  source: { verified: { repo: string; commit: string; at: string } | null; claimed: { repo: string; commit: string } | null }
  /** The place among all apps by calls. */
  rank: number | null
  versions: VersionInfo[]
  uploads: OpenUpload[]
  /** Other apps the same key can change. */
  sameKey: { count: number; apps: AppLabel[] }
  history: FeedEvent[]
  team: TeamHistory | null
  uses: AppLink[]
  usedBy: AppLink[]
  /** What the engine is still reading for this page. */
  working: string[]
}

export interface AppLink {
  app: AppLabel
  /** Times seen calling in the blocks that were read. */
  seen: number
  /** The address is written into the program. */
  written: boolean
  /** null: the app is part of Solana or runs on a loader that has no upgrade key. */
  key: KeyHolder | null
  slot: number | null
}

/** An app that others are built on. */
export interface BaseApp extends AppSummary {
  /** Apps people use that were seen calling it or have its address written into them. */
  apps: number
}

/** Plain numbers about how an app was changed before. */
export interface TeamHistory {
  changes: number
  since: number
  keyMoves: number
  /** Middle value of the seconds between the first upload and the change going live. */
  noticeSeconds: number | null
  /** Changes this middle value rests on. */
  noticeFrom: number
}

export interface EngineStatus {
  ok: boolean
  startedAt: number | null
  slot: number
  apps: number
  appsWithNames: number
  changes: { day: number; week: number; total: number }
  /** Apps whose code went live in this time, updates and first deploys together. Read from the list of all apps. */
  freshCode: { day: number; week: number }
  compared: number
  /** Apps whose settings are read, the accounts they are in, and the changes that were seen. */
  settings?: { apps: number; accounts: number; changes: number }
  openUploads: number
  versions: { count: number; files: number; bytes: number; stored: number }
  blocksRead: number
  transactionsRead: number
  /** Seconds between a deploy and the engine noticing it, middle value of the last hundred. */
  noticeSeconds: number | null
  questions: { name: string; every: number; last: number | null; ok: boolean }[]
  nodes: { host: string; ok: boolean; lastOk: number | null; calls: number; failures: number; behind?: number | null }[]
  queue: Record<string, number>
  explanations: { rules: number; model: number }
  /** How full the disk of saved code is, 0 to 1. null when it cannot be read. */
  disk?: { used: number | null; packed: number }
}

export interface TokenState {
  live: boolean
  mint: string | null
  supply: string | null
  burned: string | null
  actions: { at: number; kind: 'claim' | 'buy' | 'burn'; amount: string; signature: string | null }[]
  perks: { amount: string } | null
  /** The four levels, when they are on. */
  levels?: HolderLevel[] | null
}
