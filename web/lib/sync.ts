'use client'
import { mergeApprovals, parseLockFile, sameApprovals, SyncError, SyncKey, syncApprovals, writeLockFile } from 'clavis-sdk'
import { useSyncExternalStore } from 'react'
import { approvals, listBroken, replaceApprovals, subscribe as onApprovals } from './approvals'
import { api } from './client'
import { SITE } from './config'

/**
 * Shares the list of this browser with the person's other devices. The code stays here and in the picture somebody scans. The server
 * gets a closed box. See `SyncKey` in the core package.
 */
const KEY = 'clavis-sync'
interface Saved {
  code: string
  /** The list as it was when this browser and the box last agreed, as a lock file. */
  base: string
  seq: number
  /** Unix seconds of the last round that worked. */
  at: number
}
const EMPTY = writeLockFile({ apps: [] })

export interface SyncView {
  on: boolean
  link: string
  code: string
  at: number
  busy: boolean
  error: string
  /** Another device ended it. */
  ended: boolean
}
const OFF: SyncView = { on: false, link: '', code: '', at: 0, busy: false, error: '', ended: false }
let view = OFF
let seen: string | null | undefined
let busy = false
let error = ''
let ended = false
const listeners = new Set<() => void>()

function read(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null
    if (!s) return null
    SyncKey.parse(s.code)
    parseLockFile(s.base)
    return Number.isSafeInteger(s.seq) && s.seq >= 0 ? s : null
  } catch {
    return null
  }
}
function write(s: Saved | null) {
  if (s) localStorage.setItem(KEY, JSON.stringify(s))
  else localStorage.removeItem(KEY)
}
function draw() {
  const s = read()
  view = { on: !!s, code: s?.code ?? '', link: s ? SyncKey.parse(s.code).link(SITE) : '', at: s?.at ?? 0, busy, error, ended: ended && !s }
  listeners.forEach(l => l())
}
const snapshot = () => {
  const text = localStorage.getItem(KEY)
  if (text !== seen) {
    seen = text
    const s = read()
    view = { ...view, on: !!s, code: s?.code ?? '', link: s ? SyncKey.parse(s.code).link(SITE) : '', at: s?.at ?? 0 }
  }
  return view
}
export const useSync = (): SyncView =>
  useSyncExternalStore(
    f => {
      listeners.add(f)
      addEventListener('storage', f)
      return () => {
        listeners.delete(f)
        removeEventListener('storage', f)
      }
    },
    snapshot,
    () => OFF,
  )

/** One round at a time, also when the site is open twice. */
const alone = (f: () => Promise<void>): Promise<void> => (navigator.locks ? navigator.locks.request(KEY, f) : f()) as Promise<void>

async function round() {
  for (let i = 0; i < 4; i++) {
    const s = read()
    if (!s || listBroken()) return
    const mine = approvals()
    const r = await syncApprovals(api, SyncKey.parse(s.code), { base: parseLockFile(s.base).apps, seq: s.seq }, mine)
    if (read()?.code !== s.code) return
    if (!r) {
      write(null)
      ended = true
      return
    }
    // somebody may have approved an app while this was on its way
    const now = approvals()
    const quiet = sameApprovals(now, mine)
    const next = quiet ? r.list : mergeApprovals(mine, now, r.list)
    write({ code: s.code, base: writeLockFile({ apps: r.base }), seq: r.seq, at: Math.floor(Date.now() / 1000) })
    if (!sameApprovals(next, now)) replaceApprovals(next)
    if (quiet) return
  }
}
async function run(f: () => Promise<void>): Promise<boolean> {
  busy = true
  error = ''
  draw()
  try {
    await alone(f)
    return true
  } catch (e) {
    error = e instanceof Error ? e.message : 'The shared list could not be reached.'
    return false
  } finally {
    busy = false
    draw()
  }
}
export const syncNow = () => run(round)

const thenKeep = (r: Promise<boolean>) => r.then(ok => (ok && keepInStep(), ok))

/** Starts sharing from this device, or shows the code again. */
export const share = () => thenKeep(run(async () => {
  ended = false
  if (!read()) write({ code: SyncKey.create().code, base: EMPTY, seq: 0, at: 0 })
  await round()
}))

/** Joins a list that another device started. */
export const join = (text: string) => thenKeep(run(async () => {
  const key = SyncKey.parse(text)
  if (read()?.code !== key.code) {
    const box = await api.readSync(key.id)
    if (!box || !('box' in box)) throw new SyncError('There is no shared list behind this code. Make a new one on your other device.')
    if (!(await key.open(box))) throw new SyncError('Sharing was ended for this code. Make a new one on your other device.')
    write({ code: key.code, base: EMPTY, seq: 0, at: 0 })
  }
  ended = false
  await round()
}))

/** Only this device leaves. Its list stays as it is. */
export function leave() {
  write(null)
  ended = false
  error = ''
  draw()
}
/** Every device leaves, and the box on the server is emptied. */
export const endForAll = () => run(async () => {
  const s = read()
  if (!s) return
  const key = SyncKey.parse(s.code)
  let seq = s.seq
  for (let i = 0; i < 5; i++) {
    if (await api.saveSync(key.id, key.end(seq + 1))) return write(null)
    seq = (await api.readSync(key.id))?.seq ?? seq
  }
  throw new SyncError('Another device is saving right now. Try again in a moment.')
})

let started = false
/** Keeps the list in step while a page is open: after every change here, when the page is looked at again, and once a minute. */
export function keepInStep() {
  if (started) return
  started = true
  let wait: ReturnType<typeof setTimeout> | undefined
  onApprovals(() => {
    const s = read()
    if (!s || sameApprovals(approvals(), parseLockFile(s.base).apps)) return
    clearTimeout(wait)
    wait = setTimeout(() => void syncNow(), 300)
  })
  const look = () => document.visibilityState === 'visible' && read() && void syncNow()
  document.addEventListener('visibilitychange', look)
  addEventListener('focus', look)
  addEventListener('online', look)
  setInterval(look, 60_000)
  look()
}
