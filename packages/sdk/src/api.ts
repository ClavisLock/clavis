import { type SyncBox, type AppDetail, type AppSettings, type AppLabel, type AppSummary, type BaseApp, type ChangeDetail, type ChangeLevel, API_ADDRESS, type EngineStatus, type FeedEvent, type FeedKind, type OpenUpload, type TeamRevision, type VersionDifference, type HolderCard, type HolderHome, type HolderTests, type KeyWatch, type KeyWatchItem, type LevelsInfo, type RadarItem, type TeamRadar, type WatchedWalletDetail, type WeeklyReport } from '@clavis/core'

export interface FeedQuery {
  kinds?: FeedKind[]
  level?: ChangeLevel
  apps?: string[]
  /** Only apps that people were seen using. */
  used?: boolean
  /** Only changes that are already compared. */
  compared?: boolean
  /** Unix seconds. */
  since?: number
  /** `next` of the page before. */
  before?: string
  limit?: number
}

export class ApiError extends Error {
  override name = 'ApiError'
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message)
  }
}

export interface FollowOptions {
  /** Called each time the line opens. Read the feed here to get what happened before. */
  onOpen?(): void
  apps?: string[]
  /** `seen`: as soon as it is noticed. `ready`: when it is compared and explained. */
  onEvent(event: FeedEvent, stage: 'seen' | 'ready'): void
  onError?(error: Error): void
  signal?: AbortSignal
}

const as = (pass?: string): RequestInit => (pass ? { headers: { 'x-clavis-holder': pass } } : {})

/** The read API: what changed, in which app, with the evidence. The lock works without it. */
export class ClavisApi {
  readonly address: string
  constructor(address: string = API_ADDRESS, private readonly doFetch: typeof fetch = (...a) => globalThis.fetch(...a)) {
    this.address = address.replace(/\/+$/, '')
  }

  private async get<T>(path: string, init: RequestInit = {}): Promise<T> {
    let res: Response
    try {
      res = await this.doFetch(this.address + path, { signal: AbortSignal.timeout(30_000), ...init })
    } catch (e) {
      throw new ApiError(`The Clavis API at ${this.address} did not answer. ${e instanceof Error ? e.message : ''}`.trim(), 0, 'no-answer')
    }
    const body = (await res.json().catch(() => null)) as any
    if (!res.ok) throw new ApiError(body?.error?.message ?? `The Clavis API answered ${res.status}.`, res.status, body?.error?.code ?? 'failed')
    return body as T
  }

  status = () => this.get<EngineStatus>('/v1/status')
  app = (program: string) => this.get<AppDetail>(`/v1/apps/${encodeURIComponent(program)}`)
  /** Where the settings of an app are, and what the engine read there last. */
  settings = (program: string) => this.get<AppSettings>(`/v1/apps/${encodeURIComponent(program)}/settings`)
  apps = async (programs: string[]) => {
    const out: AppSummary[] = []
    for (let i = 0; i < programs.length; i += 100) out.push(...(await this.get<{ apps: AppSummary[] }>(`/v1/apps?ids=${programs.slice(i, i + 100).map(encodeURIComponent).join(',')}`)).apps)
    return out
  }
  popular = async (limit = 24) => (await this.get<{ apps: AppSummary[] }>(`/v1/apps?limit=${limit}`)).apps
  /** Apps that many others are built on. */
  bases = async (limit = 24) => (await this.get<{ apps: BaseApp[] }>(`/v1/bases?limit=${limit}`)).apps
  search = async (text: string) => (await this.get<{ apps: AppLabel[] }>(`/v1/search?q=${encodeURIComponent(text)}`)).apps
  change = (id: number) => this.get<ChangeDetail>(`/v1/changes/${Math.trunc(id)}`)
  uploads = async (query: { used?: boolean; limit?: number } = {}) => (await this.get<{ uploads: OpenUpload[] }>(`/v1/uploads?used=${query.used ? 1 : 0}&limit=${query.limit ?? 30}`)).uploads

  feed(q: FeedQuery = {}): Promise<{ events: FeedEvent[]; next: string | null }> {
    const p = new URLSearchParams()
    if (q.kinds?.length) p.set('kinds', q.kinds.join(','))
    if (q.level) p.set('level', q.level)
    if (q.apps?.length) p.set('apps', q.apps.join(','))
    if (q.used) p.set('used', '1')
    if (q.compared) p.set('compared', '1')
    if (q.since) p.set('since', String(q.since))
    if (q.before) p.set('before', q.before)
    if (q.limit) p.set('limit', String(q.limit))
    return this.get(`/v1/feed?${p}`)
  }

  /** What is different between two versions. Waits while the engine still has to read one of them, up to `waitSeconds`. */
  async compare(program: string, from: number, to?: number, waitSeconds = 0): Promise<VersionDifference | null> {
    const end = Date.now() + waitSeconds * 1000
    for (;;) {
      const r = await this.get<VersionDifference | { working: true }>(`/v1/apps/${encodeURIComponent(program)}/compare?from=${from}${to ? `&to=${to}` : ''}`)
      if (!('working' in r)) return r
      if (Date.now() > end) return null
      await new Promise(done => setTimeout(done, 3000))
    }
  }

  team = async (id: string) => (await this.get<{ revisions: TeamRevision[] }>(`/v1/teams/${encodeURIComponent(id)}`)).revisions
  addRevision = (id: string, revision: TeamRevision) => this.get<{ seq: number }>(`/v1/teams/${encodeURIComponent(id)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(revision) })

  /** The closed list one person shares between devices. Nobody without its code can open it, see `SyncKey`. */
  readSync = (id: string, after = 0): Promise<SyncBox | { seq: number } | null> =>
    this.get<SyncBox | { seq: number }>(`/v1/sync/${encodeURIComponent(id)}${after ? `?after=${after}` : ''}`).catch(e => {
      if (e instanceof ApiError && e.status === 404) return null
      throw e
    })
  /** false: another device saved first. */
  saveSync = (id: string, box: SyncBox): Promise<boolean> =>
    this.get(`/v1/sync/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(box) }).then(
      () => true,
      e => {
        if (e instanceof ApiError && e.status === 409) return false
        throw e
      },
    )

  // ---- for people who hold the token ----

  /** The four levels, the last count of votes and the wall. */
  levels = () => this.get<LevelsInfo>('/v1/levels')
  /** New apps from keys of teams people know. A day behind, and live with the pass of a Gate or Keystone holder. */
  radar = (pass?: string) => this.get<TeamRadar>('/v1/radar', as(pass))
  /** Moves of upgrade keys, and team wallets that changed their rules. */
  keys = (pass?: string) => this.get<KeyWatch>('/v1/keys', as(pass))
  card = (id: string) => this.get<HolderCard>(`/v1/cards/${encodeURIComponent(id)}`)
  /** Everything a holder sees about their own level. The pass comes from signing in on the site and lasts for a day. */
  holder = (pass: string) => this.get<HolderHome>('/v1/holder', as(pass))
  holderWallet = (pass: string, address: string) => this.get<WatchedWalletDetail>(`/v1/holder/wallets/${encodeURIComponent(address)}`, as(pass))
  holderTests = (pass: string) => this.get<HolderTests>('/v1/holder/tests', as(pass))
  holderReport = (pass: string, id: number) => this.get<WeeklyReport>(`/v1/holder/reports/${Math.trunc(id)}`, as(pass))
  /** The radar and the key watch the moment something happens, for Keystone holders. Returns a function that stops it. */
  followRadar(options: { pass: string; onRadar?(item: RadarItem): void; onKeys?(item: KeyWatchItem): void; onOpen?(): void; onError?(error: Error): void; signal?: AbortSignal }): () => void {
    return this.listen('/v1/holder/stream', { ...options, headers: { 'x-clavis-holder': options.pass } }, (name, data) => {
      if (name === 'radar') options.onRadar?.(data as RadarItem)
      if (name === 'keys') options.onKeys?.(data as KeyWatchItem)
    })
  }

  /** Tells you about every change as it happens, and connects again when the line drops. Returns a function that stops it. */
  follow(options: FollowOptions): () => void {
    const path = `/v1/stream${options.apps?.length ? `?apps=${options.apps.join(',')}` : ''}`
    return this.listen(path, options, (name, data) => {
      if (name === 'seen' || name === 'ready') options.onEvent(data as FeedEvent, name)
    })
  }

  private listen(path: string, options: { onOpen?(): void; onError?(error: Error): void; signal?: AbortSignal; headers?: Record<string, string> }, take: (name: string, data: unknown) => void): () => void {
    const stop = new AbortController()
    options.signal?.addEventListener('abort', () => stop.abort())
    void (async () => {
      let wait = 1000
      while (!stop.signal.aborted) {
        try {
          const res = await this.doFetch(this.address + path, { signal: stop.signal, headers: { accept: 'text/event-stream', ...options.headers } })
          if (!res.ok || !res.body) throw new ApiError(`The live feed answered ${res.status}.`, res.status, 'failed')
          wait = 1000
          options.onOpen?.()
          const reader = res.body.getReader()
          const text = new TextDecoder()
          let rest = ''
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            rest += text.decode(value, { stream: true })
            const parts = rest.split('\n\n')
            rest = parts.pop()!
            for (const part of parts) {
              const name = /^event: (\w+)$/m.exec(part)?.[1]
              const data = /^data: (.*)$/m.exec(part)?.[1]
              if (name && data) take(name, JSON.parse(data))
            }
          }
        } catch (e) {
          if (stop.signal.aborted) return
          options.onError?.(e instanceof Error ? e : new Error(String(e)))
        }
        await new Promise(done => setTimeout(done, wait))
        wait = Math.min(30_000, wait * 2)
      }
    })()
    return () => stop.abort()
  }
}
