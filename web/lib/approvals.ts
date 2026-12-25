'use client'
import { type Approval, type LockRule, makeApproval, parseApproval, parseLockFile, type ApprovedSettings, readCodeFromTwo, readSettings, Rpc, type TeamPin, writeLockFile } from 'clavis-sdk'
import { useSyncExternalStore } from 'react'
import { api, nodes } from './client'

/**
 * Approvals live in this browser, in the same form as `clavis.lock`. The server never gets them. What cannot be read is kept
 * aside, never guessed.
 */
const KEY = 'clavis-approvals'
const TEAMS = 'clavis-teams'
const NONE: Approval[] = []
let cache: { text: string | null; list: Approval[]; broken: boolean } = { text: null, list: NONE, broken: false }
const listeners = new Set<() => void>()

function current() {
  const text = localStorage.getItem(KEY)
  if (text !== cache.text) {
    try {
      cache = { text, list: text ? parseLockFile(text).apps : NONE, broken: false }
    } catch {
      cache = { text, list: NONE, broken: true }
    }
  }
  return cache
}
export const approvals = (): Approval[] => current().list

function save(list: Approval[]) {
  if (current().broken) localStorage.setItem(`${KEY}-unreadable`, localStorage.getItem(KEY) ?? '')
  localStorage.setItem(KEY, writeLockFile({ apps: list }))
  listeners.forEach(l => l())
}
/** Is there a list that cannot be read? Then nothing is shared or replaced. */
export const listBroken = (): boolean => current().broken
/** The whole list at once, after it was brought together with the one on another device. */
export const replaceApprovals = (list: Approval[]) => save(list)
export function subscribe(f: () => void) {
  listeners.add(f)
  const other = (e: StorageEvent) => (e.key === KEY || e.key === TEAMS || e.key === null) && f()
  addEventListener('storage', other)
  return () => {
    listeners.delete(f)
    removeEventListener('storage', other)
  }
}
/** null until the browser's own list was read. */
export const useApprovals = (): Approval[] | null => useSyncExternalStore(subscribe, approvals, () => null)

export const useApprovalsBroken = (): boolean => useSyncExternalStore(subscribe, () => current().broken, () => false)

/** What an app is set to now, read from two Solana nodes. The engine only says where the settings are. null: it has none that can be read. */
async function settingsNow(program: string, tries: number): Promise<ApprovedSettings | null> {
  for (let i = 0; i < tries; i++) {
    const map = await api.settings(program)
    if (map.state === 'none') return null
    if (map.state === 'ready') {
      const [first, second] = nodes()
      const [a, b] = await Promise.all([readSettings(new Rpc(first!, { retries: 2 }), program, map), second === first ? null : readSettings(new Rpc(second!, { retries: 2 }), program, map).catch(() => null)])
      if (a && b && JSON.stringify(a) !== JSON.stringify(b)) throw new Error('Two Solana nodes do not agree on the settings of this app. Try again in a moment.')
      return a
    }
    await new Promise(r => setTimeout(r, 2000))
  }
  throw new Error('The settings of this app are still being read. Try again in a minute, or approve the code alone in the rules.')
}

/** Approves an app as it is now. `shown` is the version the person saw. When it changed since, nothing is approved. */
export async function approveApp(program: string, shown: { slot: number | null }, options: { name?: string | null; rule?: LockRule; expiresAt?: number; /** Its settings too. On unless somebody says no. */ settings?: boolean } = {}): Promise<Approval> {
  const [first, second] = nodes()
  const app = await readCodeFromTwo(new Rpc(first!, { retries: 2 }), new Rpc(second!, { retries: 2 }), program)
  if (shown.slot !== null && app.slot !== shown.slot) throw new Error('This app changed a moment ago. Look at the new version first.')
  const had = approvals().find(x => x.program === program)
  const settings = options.settings === false ? null : await settingsNow(program, had?.settings || options.settings ? 10 : 3).catch(e => {
    // without an answer from the engine the code can still be approved, and the card says that the settings are not in it
    if (had?.settings || options.settings) throw e
    return null
  })
  const a = makeApproval(app, { settings, ...(options.rule ? { rule: options.rule } : {}), ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}), ...(options.name ? { name: options.name } : {}) })
  save([...approvals().filter(x => x.program !== program), a])
  return a
}
export async function changeRule(program: string, rule: LockRule, expiresAt?: number, withSettings?: boolean) {
  const had = approvals().find(a => a.program === program)?.settings
  const settings = withSettings === false ? null : withSettings && !had ? await settingsNow(program, 10) : (had ?? null)
  if (withSettings && !settings) throw new Error('This app has no settings that can be read, so they cannot be locked.')
  save(approvals().map(a => {
    if (a.program !== program) return a
    const { expiresAt: _, settings: __, ...rest } = a
    return parseApproval({ ...rest, rule, ...(settings ? { settings } : {}), ...(expiresAt ? { expiresAt } : {}) })
  }))
}
export const removeApproval = (program: string) => save(approvals().filter(a => a.program !== program))
export const exportApprovals = () => writeLockFile({ apps: approvals() })
/** Adds the approvals of a file. An app that is on both lists takes the one from the file. */
export function importApprovals(text: string): number {
  const { apps } = parseLockFile(text)
  const names = new Set(apps.map(a => a.program))
  save([...approvals().filter(a => !names.has(a.program)), ...apps])
  return apps.length
}

export interface FollowedTeam {
  id: string
  name: string
  pin: TeamPin
}
let teamCache: { text: string | null; list: FollowedTeam[] } = { text: null, list: [] }
const noTeams: FollowedTeam[] = []
export function teams(): FollowedTeam[] {
  const text = localStorage.getItem(TEAMS)
  if (text !== teamCache.text) {
    let list: FollowedTeam[] = noTeams
    try {
      const raw = JSON.parse(text ?? '[]') as FollowedTeam[]
      list = raw.filter(t => /^[0-9a-f]{64}$/.test(t?.id) && t.pin?.team === t.id && Number.isSafeInteger(t.pin.seq))
    } catch {
      /* an unreadable list is an empty list, the links bring the teams back */
    }
    teamCache = { text, list }
  }
  return teamCache.list
}
export const useTeams = (): FollowedTeam[] | null => useSyncExternalStore(subscribe, teams, () => null)
export function followTeam(t: FollowedTeam) {
  localStorage.setItem(TEAMS, JSON.stringify([...teams().filter(x => x.id !== t.id), t]))
  listeners.forEach(l => l())
}
export function forgetTeam(id: string) {
  localStorage.setItem(TEAMS, JSON.stringify(teams().filter(x => x.id !== id)))
  listeners.forEach(l => l())
}
