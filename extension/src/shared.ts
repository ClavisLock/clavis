import type { Approval, AppStatus, ChangeLevel, KeyHolder, SettingChange, TeamPin } from 'clavis-sdk'

/** Set at build time, see scripts/build.mjs. */
declare const __API__: string
declare const __SITE__: string
declare const __NODES__: string[]
/** Solana nodes named when it was built. Empty: the public ones. */
export const NODES: string[] = __NODES__
export const API: string = __API__
export const SITE: string = __SITE__

/** What the script in the page sends, by way of the bridge. The origin is never taken from here, Chrome names it. */
export interface PageAsk {
  type: 'lock'
  id: string
  /** Whole transactions in base64. */
  transactions: string[]
  /** What the site calls the network, when it says so. */
  chain?: string
}
export type PageAnswer = { ok: true; transactions: (string | null)[] } | { ok: false; message: string }

export type Case = 'changed' | 'new' | 'signed' | 'no-room' | 'unreadable' | 'other-network' | 'no-answer'

/** One app in the extension's window. */
export interface AppLine {
  program: string
  name: string | null
  state: 'new' | 'changed' | 'same'
  message: string | null
  status: AppStatus['status'] | null
  /** Deploy slot that is live now. This is what gets approved. */
  slot: number | null
  authority: string | null
  approval: Approval | null
  /** Settings that are not what was approved, and how many settings accounts of the app were never approved. */
  changes: SettingChange[]
  fresh: number
  /** The approval comes from this team list, so only a member can renew it there. */
  team: { id: string; name: string } | null
}
export interface Finding {
  case: Case
  origin: string
  /** Text for the cases that are not about apps. */
  detail: string | null
  apps: AppLine[]
  count: number
  /** The lock on the code fits, only the one on the settings does not. */
  codeFits?: boolean
  /** The same question again: same site, same case, same versions. */
  key: string
}

export type SiteMode = 'lock' | 'warn' | 'off'
export interface Settings {
  node: string
  sites: Record<string, SiteMode>
  /** Questions the person does not want to see again. */
  quiet: string[]
}
export interface SavedTeam {
  id: string
  name: string
  pin: TeamPin
  approvals: Approval[]
  readAt: number
  closed: boolean
}
export type Handover = { kind: 'approvals'; lockFile: string } | { kind: 'team'; id: string } | { kind: 'sync'; code: string }

export type Answer = 'again' | 'without' | 'without-quiet' | 'code-only' | 'code-only-quiet' | 'stop'

export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`
export const holderText = (h: KeyHolder | null): string => h?.text ?? 'being read'
export const LEVEL: Record<ChangeLevel, string> = { same: 'Same code', control: 'Control changed', interface: 'Instructions changed', behaviour: 'Behaviour changed', logic: 'Logic changed', rebuild: 'Rebuilt', unknown: 'Not compared' }

export const toBase64 = (b: Uint8Array): string => {
  let s = ''
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
  return btoa(s)
}
export const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0))
