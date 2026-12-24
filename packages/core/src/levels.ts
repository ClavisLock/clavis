import type { AppLabel, AppSummary, FeedEvent, KeyHolder, OpenUpload } from './api-types.js'

/** What the engine answers about levels for people who hold $CLAVIS. */

export type LevelName = 'latch' | 'bolt' | 'gate' | 'keystone'
export const LEVEL_NAMES: readonly LevelName[] = ['latch', 'bolt', 'gate', 'keystone']

export interface HolderLevel {
  level: LevelName
  title: string
  /** Whole tokens a wallet has to hold. */
  amount: string
  /** How many times more requests than everybody else. */
  room: number
  /** Wallets that are watched, with alerts. */
  wallets: number
  /** Apps whose new code gets deep tests. */
  picks: number
  /** How much one vote counts. */
  votes: number
}

export interface VoteRound {
  /** Unix seconds of the count. Balances are read at this moment. */
  at: number
  voters: number
  apps: { app: AppLabel; votes: number; voters: number }[]
}

export interface LevelsInfo {
  on: boolean
  /** The site whose name stands in the text a wallet signs. */
  site: string
  levels: HolderLevel[]
  round: VoteRound | null
  /** Unix seconds of the next count. */
  nextRound: number | null
  wall: WallEntry[]
  /** The last public changes whose real transactions ran on both versions. Anybody can open them. */
  tested: { event: number; app: AppLabel; time: number; ran: number; same: number }[]
}

export interface WallEntry {
  name: string
  card: string | null
  /** Unix seconds since the wallet holds a level here. */
  since: number
}

export interface HolderCard {
  id: string
  level: LevelName
  title: string
  name: string | null
  since: number
}

/** A new app, or code that is not an app yet, from a key that holds an app people know. */
export interface RadarItem {
  id: string
  /** `launch`: that key deployed the new app itself. `handed`: a new app was given to that key. `code`: new code waits with that key and looks like none of its apps. */
  kind: 'launch' | 'handed' | 'code'
  time: number
  key: KeyHolder
  /** Named apps people use that the same key holds. This is how the team is known. */
  known: AppLabel[]
  /** The new apps, newest first. Many deploys of one key within a day are one entry. */
  apps: { app: AppLabel; time: number; signature: string | null }[]
  count: number
  upload: OpenUpload | null
}

export interface KeyWatchItem {
  id: string
  /** `moved`, `removed`: the upgrade key of an app. `rules`: a team wallet that holds apps changed how many people have to sign, or who they are. */
  kind: 'moved' | 'removed' | 'rules'
  time: number
  from: KeyHolder | null
  to: KeyHolder | null
  /** The people changed, not only the numbers. */
  people: boolean
  apps: AppLabel[]
  count: number
  event: number | null
}

export interface TeamRadar {
  /** Seconds the public view is behind what Gate and Keystone see. 0 with a pass of that level. */
  delay: number
  /** Keys that count as a known team right now, and the apps they hold. */
  keys: number
  items: RadarItem[]
}
export interface KeyWatch {
  delay: number
  /** Team wallets whose rules are read again and again. */
  teams: number
  items: KeyWatchItem[]
}

export interface MoneyMove {
  mint: string
  /** Only for a few coins whose addresses are known for certain. */
  symbol: string | null
  decimals: number
  /** Smallest unit. Below zero was paid, above zero was received. */
  amount: string
}
export interface RunSide {
  ok: boolean
  error: string | null
  compute: number
  moves: MoneyMove[]
}
/** One real transaction on two versions of an app. */
export interface CodeTest {
  signature: string
  instruction: string | null
  /** false: it could not be run on the code that is live, so there is no result. `why` says it in plain words. */
  ran: boolean
  why: string | null
  /** `whole`: everything the transaction did. `part`: only what this app did in it. */
  mode: 'whole' | 'part' | null
  /** The pools were set back to what they held right before the transaction. */
  rewound: boolean
  before: RunSide | null
  after: RunSide | null
  same: boolean | null
}

export interface TestedCode {
  /** `live`: the new code runs already. `waiting`: it is uploaded and not live yet. */
  state: 'live' | 'waiting' | 'gone'
  event: number | null
  upload: string | null
  /** Unix seconds when it went live, or when it was first seen as an upload. */
  time: number
}
export interface WalletSwap {
  signature: string
  time: number
  app: AppLabel
  /** Something was paid and something else was received. */
  swap: boolean
  /** What really happened on chain. */
  real: MoneyMove[]
  /** `waiting`: being prepared. `ready`: it runs on the code that is live, and is tried on new code as soon as there is some. `cannot`: see `why`. */
  state: 'waiting' | 'ready' | 'cannot'
  why: string | null
  tests: (CodeTest & { app: AppLabel; code: TestedCode })[]
}

export interface EarlyTest {
  upload: OpenUpload
  code: TestedCode
  app: AppLabel
  done: boolean
  /** How many real transactions were tried, ran on the live code, and gave the same on the new code. */
  tried: number
  ran: number
  same: number
  failed: number
  tests: CodeTest[]
}
export interface DeepTest {
  id: number
  app: AppLabel
  /** `change`: new code went live. `week`: the weekly round with fresh transactions. */
  kind: 'change' | 'week'
  event: number | null
  at: number
  done: boolean
  planned: number
  tried: number
  ran: number
  same: number
  differs: number
  failed: number
  /** The code before and after are the same file, so this only shows which transactions run today. */
  base: boolean
  instructions: { name: string; ran: number; same: number; differs: number; failed: number }[]
  /** Those that did not give the same, first ones first. */
  tests: CodeTest[]
}
export interface HolderTests {
  early: EarlyTest[]
  /** New code with a known key that could not be matched to one app. */
  open: OpenUpload[]
  deep: DeepTest[]
  waiting: number
}

export interface WatchedWallet {
  address: string
  label: string | null
  own: boolean
  /** false: the level allows fewer wallets right now. It is kept and goes on when there is room. */
  active: boolean
  readAt: number | null
  reading: boolean
  apps: number
  changeable: number
  changedWeek: number
}
export interface WatchedWalletDetail extends WatchedWallet {
  used: { app: AppSummary; times: number; last: number }[]
  swaps: WalletSwap[]
}

export type HolderTopic = 'wallet' | 'radar' | 'keys' | 'tests' | 'reports'
export const HOLDER_TOPICS: readonly HolderTopic[] = ['wallet', 'radar', 'keys', 'tests', 'reports']
export interface HolderAlert {
  id: string
  kind: 'push' | 'webhook'
  url: string | null
  topics: HolderTopic[]
  active: boolean
  lastOk: number | null
}

export interface ReportHead {
  id: number
  kind: 'week' | 'app'
  app: AppLabel | null
  from: number
  to: number
  headline: string
}
export interface WeeklyReport extends ReportHead {
  apps: { app: AppLabel; times: number; key: KeyHolder; deployedAt: number | null; openUploads: number; changes: FeedEvent[] }[]
  /** For a report about one app: its deep tests of the week. */
  deep: DeepTest[]
  /** Everything else that happened to these apps. */
  events: FeedEvent[]
  numbers: { apps: number; changeable: number; changed: number; keys: number; uploads: number; fixed: number }
}

export interface HolderHome {
  wallet: string
  /** Unix seconds until this pass works. */
  until: number
  level: LevelName | null
  title: string | null
  /** Whole tokens, rounded down. */
  held: string
  checkedAt: number | null
  next: { level: LevelName; title: string; amount: string; missing: string } | null
  room: number
  card: HolderCard | null
  name: string | null
  vote: { app: AppLabel; at: number; weight: number } | null
  picks: AppLabel[]
  focus: AppLabel | null
  wallets: WatchedWallet[]
  alerts: HolderAlert[]
  reports: ReportHead[]
  limits: { wallets: number; picks: number }
}

/** The text a wallet signs to use its level. It says everything that happens, and nothing on chain comes from it. */
export const holderSignIn = (wallet: string, at: number, site: string): string =>
  [
    'Clavis holder sign-in',
    '',
    `Site: ${site}`,
    `Wallet: ${wallet}`,
    `Time: ${at}`,
    '',
    'This proves that the wallet is yours, for one day.',
    'Clavis reads how much $CLAVIS it holds, now and again later, and keeps your settings until you remove them.',
    'It moves nothing and approves nothing. Do not sign it on any other site.',
  ].join('\n')
