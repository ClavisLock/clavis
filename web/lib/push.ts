'use client'
import { API } from './config'

/** Messages through the notification service of a browser. No account: an id and a secret stay in this browser. */
export const KINDS = [
  ['change', 'New code went live', 'As soon as it is noticed'],
  ['ready', 'The change is explained', 'Some minutes later, with what changed'],
  ['settings', 'A setting changed', 'A fee, limit, admin key or price feed'],
  ['upload', 'New code is uploaded', 'Before it is live, where there is time'],
  ['key', 'The upgrade key moved', 'Somebody else can change the app'],
  ['frozen', 'The key was removed', 'The code is final from then on'],
  ['closed', 'The app was closed', 'Transactions with it fail'],
] as const
export type Kind = (typeof KINDS)[number][0]
export const USUAL: Kind[] = ['change', 'ready', 'settings', 'upload', 'key']
export interface Sub {
  id: string
  secret: string
}
export interface Shown {
  active: boolean
  kinds: Kind[]
  programs: string[]
  lastOk: number | null
  url?: string
  deliveries: { id: string; tries: number; doneAt: number | null; status: string | null; nextAt: number | null }[]
}
export async function call<T>(path: string, method = 'GET', body?: unknown, secret?: string): Promise<T> {
  const res = await fetch(API + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }).catch(() => null)
  if (!res) throw new Error('The Clavis engine does not answer right now.')
  const j = await res.json().catch(() => null)
  if (!res.ok) throw Object.assign(new Error(j?.error?.message ?? 'That did not work.'), { status: res.status })
  return j as T
}
export const stored = <T,>(key: string, or: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? or
  } catch {
    return or
  }
}
export const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(x => b.includes(x))
const keyBytes = (k: string) => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))

/** The site and the phone app each have their own line, because they open different pages. */
export interface Line {
  /** Where the id and the secret are kept. */
  key: string
  worker: string
  scope: string
}
export const SITE_LINE: Line = { key: 'clavis-push', worker: '/sw.js', scope: '/' }
export const PHONE_LINE: Line = { key: 'clavis-push-app', worker: '/app/sw.js', scope: '/app/' }

export type Can = 'yes' | 'no' | 'phone' | 'denied'
export const canPush = (): Can => {
  const apple = /iphone|ipad|ipod/i.test(navigator.userAgent)
  return 'serviceWorker' in navigator && 'PushManager' in window ? (Notification.permission === 'denied' ? 'denied' : 'yes') : apple ? 'phone' : 'no'
}
/** undefined: the engine did not answer. null: there is no subscription. */
export async function lookUp(line: Line): Promise<{ sub: Sub; shown: Shown | undefined } | null> {
  const sub = stored<Sub | null>(line.key, null)
  if (!sub) return null
  const shown = await call<Shown>(`/v1/alerts/${sub.id}`, 'GET', undefined, sub.secret).catch(e => (e.status === 404 ? null : undefined))
  if (shown === null) {
    localStorage.removeItem(line.key)
    return null
  }
  return { sub, shown }
}
async function ready(line: Line): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register(line.worker, { scope: line.scope })
  const w = reg.active ?? reg.waiting ?? reg.installing
  if (w && w.state !== 'activated') await new Promise<void>(done => w.addEventListener('statechange', () => w.state === 'activated' && done()))
  return reg
}
export async function turnOn(line: Line, programs: string[], kinds: readonly Kind[]): Promise<{ sub: Sub; shown: Shown }> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are not allowed for Clavis. You can change that in the settings of your browser or phone.')
  const reg = await ready(line)
  const { key } = await call<{ key: string }>('/v1/alerts/key')
  const s = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }).catch(() => { throw new Error('Your browser could not reach its notification service.') }))
  const sub = await call<Sub>('/v1/alerts/push', 'POST', { subscription: s.toJSON(), programs, kinds })
  localStorage.setItem(line.key, JSON.stringify(sub))
  return { sub, shown: await call<Shown>(`/v1/alerts/${sub.id}`, 'GET', undefined, sub.secret) }
}
export const change = (sub: Sub, programs: string[], kinds: readonly Kind[]) => call<Shown>(`/v1/alerts/${sub.id}`, 'PUT', { programs, kinds }, sub.secret)
export async function turnOff(line: Line, sub: Sub) {
  await call(`/v1/alerts/${sub.id}`, 'DELETE', undefined, sub.secret).catch(e => { if (e.status !== 404) throw e })
  await (await navigator.serviceWorker.getRegistration(line.scope))?.pushManager.getSubscription().then(s => s?.unsubscribe())
  localStorage.removeItem(line.key)
}
