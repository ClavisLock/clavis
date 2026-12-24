'use client'
import { type HolderHome, holderSignIn, type LevelName, type LevelsInfo } from 'clavis-sdk'
import { useEffect, useSyncExternalStore } from 'react'
import { API } from './config'
import type { Wallet } from './wallets'

/** The pass of somebody who holds $CLAVIS. It stays in this browser and runs out after a day. */
export interface Pass {
  pass: string
  until: number
}
const KEY = 'clavis-holder'

export function holderPass(): Pass | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Pass | null
    return p && typeof p.pass === 'string' && p.until > Date.now() / 1000 ? p : null
  } catch {
    return null
  }
}
function keepPass(p: Pass | null) {
  try {
    if (p) localStorage.setItem(KEY, JSON.stringify({ pass: p.pass, until: p.until }))
    else localStorage.removeItem(KEY)
  } catch {
    // a browser that keeps nothing asks again on the next page
  }
}

export interface HolderState {
  /** `new`: not looked yet, which is also what the server writes. `out`: signed out. `in`: signed in. */
  is: 'new' | 'out' | 'in'
  pass: Pass | null
  home: HolderHome | null
  /** The home could not be read just now. */
  error: string
}
const START: HolderState = { is: 'new', pass: null, home: null, error: '' }
let state = START
const listeners = new Set<() => void>()
const set = (next: Partial<HolderState>) => {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

export class HolderError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}
/** Asks the engine as this holder. An ended pass signs the browser out. */
export async function hold<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const pass = state.pass ?? holderPass()
  const res = await fetch(API + path, {
    method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(pass ? { 'x-clavis-holder': pass.pass } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => null)
  if (!res) throw new HolderError(0, 'The Clavis engine does not answer right now.')
  const j = await res.json().catch(() => null)
  if (res.status === 401) signOut()
  if (!res.ok) throw new HolderError(res.status, j?.error?.message ?? 'That did not work.')
  return j as T
}

let asking: Promise<void> | null = null
export function readHome(): Promise<void> {
  return (asking ??= hold<HolderHome>('/v1/holder')
    .then(home => set({ is: 'in', home, error: '' }), e => {
      if (state.pass) set({ is: 'in', error: e instanceof Error ? e.message : 'That did not work.' })
    })
    .finally(() => (asking = null)))
}
/** Changes a setting. The answer is the whole home, so everything on the page is right at once. */
export async function change(path: string, method: 'PUT' | 'POST' | 'DELETE', body?: unknown): Promise<HolderHome> {
  const home = await hold<HolderHome>(path, method, body)
  set({ home, error: '' })
  return home
}

export async function signIn(wallet: Wallet, address: string): Promise<LevelName | null> {
  const { site } = await hold<LevelsInfo>('/v1/levels')
  const at = Math.floor(Date.now() / 1000)
  const signature = await wallet.signText(holderSignIn(address, at, site))
  const pass = await hold<Pass & { level: LevelName | null }>('/v1/holder', 'POST', { wallet: address, at, signature })
  keepPass(pass)
  set({ is: 'in', pass, home: null, error: '' })
  await readHome()
  return pass.level
}
export function signOut() {
  keepPass(null)
  set({ is: 'out', pass: null, home: null, error: '' })
}
/** Takes away everything that is kept about this wallet, on the server and here. */
export async function removeAll() {
  await hold('/v1/holder', 'DELETE')
  signOut()
}

function look() {
  const pass = holderPass()
  if (pass?.pass === state.pass?.pass && state.is !== 'new') return
  if (!pass) return signOut()
  set({ is: 'in', pass, home: null, error: '' })
  void readHome()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** The holder who is signed in on this browser. */
export function useHolder(): HolderState {
  const s = useSyncExternalStore(subscribe, () => state, () => START)
  useEffect(() => {
    look()
    const other = (e: StorageEvent) => e.key === KEY && look()
    addEventListener('storage', other)
    return () => removeEventListener('storage', other)
  }, [])
  return s
}
const ORDER = ['latch', 'bolt', 'gate', 'keystone'] as const
export const atLeast = (home: Pick<HolderHome, 'level'> | null, level: LevelName) => !!home?.level && ORDER.indexOf(home.level) >= ORDER.indexOf(level)
