import 'server-only'
import { headers } from 'next/headers'
import type { AppDetail, AppSettings, AppSummary, BaseApp, ChangeDetail, EngineStatus, FeedEvent, HolderCard, KeyWatch, LevelsInfo, OpenUpload, TeamRadar, TokenState, VersionDifference } from 'clavis-sdk'
import { API } from './config'

const ADDRESS = (process.env.CLAVIS_API ?? API).replace(/\/+$/, '')
const kept = new Map<string, { at: number; value: unknown; tag: string | null }>()

/**
 * The engine counts requests by visitor. It hears whose page this is only together with the secret, uses it for that and forgets it.
 * The address is the entry our own proxy added, not what a visitor claims.
 */
async function whose(): Promise<Record<string, string>> {
  const secret = process.env.CLAVIS_SITE_SECRET
  if (!secret) return {}
  const proxies = Math.max(1, Number(process.env.CLAVIS_TRUSTED_PROXIES) || 1)
  const visitor = (await headers()).get('x-forwarded-for')?.split(',').at(-proxies)?.trim()
  return { 'x-clavis-site': secret, ...(visitor ? { 'x-clavis-visitor': visitor } : {}) }
}

export type Answer<T> = { ok: true; value: T } | { ok: false; status: number; message: string }

/**
 * Asks the engine. The last good answer is kept for a moment, and shown a little longer when the engine is not there, so a
 * restart of the engine does not empty the pages.
 */
export async function ask<T>(path: string, keep = 10): Promise<Answer<T>> {
  const hit = kept.get(path)
  const t = Date.now()
  if (hit && t - hit.at < keep * 1000) return { ok: true, value: hit.value as T }
  try {
    const res = await fetch(ADDRESS + path, {
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
      headers: { ...(await whose()), ...(hit?.tag ? { 'if-none-match': hit.tag } : {}) },
    })
    // nothing changed since the last time
    if (res.status === 304 && hit) {
      kept.set(path, { ...hit, at: t })
      return { ok: true, value: hit.value as T }
    }
    const body = (await res.json().catch(() => null)) as any
    if (!res.ok) return { ok: false, status: res.status, message: body?.error?.message ?? 'The engine could not answer.' }
    if (res.status === 200) {
      kept.set(path, { at: t, value: body, tag: res.headers.get('etag') })
      if (kept.size > 800) for (const k of [...kept.keys()].slice(0, 200)) kept.delete(k)
    }
    return { ok: true, value: body as T }
  } catch {
    if (hit && t - hit.at < 15 * 60_000) return { ok: true, value: hit.value as T }
    return { ok: false, status: 0, message: 'The Clavis engine does not answer right now. The lock itself does not need it and keeps working.' }
  }
}
const or = async <T, U>(a: Promise<Answer<T>>, f: (v: T) => U): Promise<U | null> => {
  const r = await a
  return r.ok ? f(r.value) : null
}

export const status = () => or(ask<EngineStatus>('/v1/status', 5), v => v)
export const feed = (query: string) => or(ask<{ events: FeedEvent[]; next: string | null }>(`/v1/feed?${query}`, 5), v => v)
export const popular = (limit: number) => or(ask<{ apps: AppSummary[] }>(`/v1/apps?limit=${limit}`, 20), v => v.apps)
export const summaries = (ids: readonly string[]) => or(ask<{ apps: AppSummary[] }>(`/v1/apps?ids=${ids.join(',')}`, 20), v => v.apps)
export const bases = (limit: number) => or(ask<{ apps: BaseApp[] }>(`/v1/bases?limit=${limit}`, 60), v => v.apps)
export const uploads = (limit: number, used: boolean) => or(ask<{ uploads: OpenUpload[] }>(`/v1/uploads?limit=${limit}&used=${used ? 1 : 0}`, 10), v => v.uploads)
export const token = () => or(ask<TokenState>('/v1/token', 15), v => v)
export const levels = () => or(ask<LevelsInfo>('/v1/levels', 15), v => v)
export const radar = () => or(ask<TeamRadar>('/v1/radar', 30), v => v)
export const keys = () => or(ask<KeyWatch>('/v1/keys', 30), v => v)
export const card = (id: string) => ask<HolderCard>(`/v1/cards/${encodeURIComponent(id)}`, 30)
export const app = (program: string) => ask<AppDetail>(`/v1/apps/${encodeURIComponent(program)}`, 5)
export const settings = (program: string) => or(ask<AppSettings>(`/v1/apps/${encodeURIComponent(program)}/settings`, 5), v => v)
export const change = (id: string) => ask<ChangeDetail>(`/v1/changes/${encodeURIComponent(id)}`, 5)
export const difference = (program: string, from: string, to: string | undefined) => ask<VersionDifference | { working: true }>(`/v1/apps/${encodeURIComponent(program)}/compare?from=${encodeURIComponent(from)}${to ? `&to=${encodeURIComponent(to)}` : ''}`, 30)
