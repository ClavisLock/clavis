import { programDataAddress } from '@clavis/core'
import { allHeaders, allPrograms, type DataHeader, deployedInWindow, openUploads, programOf, type UploadHeader, WINDOW } from './chain/lists.ts'
import type { SolanaNode } from './chain/node.ts'
import { type Db, getMeta, now, setMeta } from './db.ts'
import type { Jobs } from './jobs.ts'
import { log, reason } from './log.ts'

export type EventKind = 'change' | 'new' | 'key' | 'frozen' | 'closed' | 'upload' | 'settings'
export interface EventRow {
  id: number
  kind: EventKind
  program: string
  slot: number
  time: number
  time_exact: number
  seen: number
  live: number
  from_slot: number | null
  from_key: string | null
  to_key: string | null
  signature: string | null
  upload: string | null
  upload_from: number | null
  handed_at: number | null
  level: string | null
  facts: string | null
  proven: number | null
}

interface Known {
  program: string
  slot: number
  authority: string | null
  closed: number
}

/** Finds every code change, key change, closed app and open upload by asking for lists and comparing them. */
export class Watcher {
  private known = new Map<string, Known>()
  private slot = 0
  private slotAt = 0
  slotMs = 215
  private stopped = false
  readonly pace = { news: 15_000, uploads: 20_000, all: 600_000, programs: 6 * 3600_000 }
  /** When each question was last answered, for the status page. */
  readonly answered: Record<string, number> = {}

  constructor(private readonly db: Db, private readonly node: SolanaNode, private readonly jobs: Jobs, private readonly onEvent: (e: EventRow) => void = () => {}) {
    for (const r of db.prepare('select pda, program, slot, authority, closed from programs').iterate() as Iterable<Known & { pda: string }>) this.known.set(r.pda, { program: r.program, slot: r.slot, authority: r.authority, closed: r.closed })
  }

  get apps() {
    return this.known.size
  }

  currentSlot(): number {
    return this.slot ? this.slot + Math.floor((Date.now() - this.slotAt) / this.slotMs) : 0
  }

  timeOfSlot(slot: number): number {
    return Math.floor((this.slotAt - (this.slot - slot) * this.slotMs) / 1000)
  }

  setSlot(slot: number, at = Date.now()) {
    if (slot > this.slot) {
      this.slot = slot
      this.slotAt = at
    }
  }

  async readClock() {
    this.setSlot(await this.node.call<number>('getSlot', [{ commitment: 'confirmed' }], 1))
    const samples = await this.node.call<{ numSlots: number; samplePeriodSecs: number }[]>('getRecentPerformanceSamples', [30], 1).catch(() => [])
    const slots = samples.reduce((n, s) => n + s.numSlots, 0)
    if (slots) this.slotMs = (samples.reduce((n, s) => n + s.samplePeriodSecs, 0) * 1000) / slots
  }

  /** First run: reads every app once. Later runs: catches up with whatever happened while the engine was off. */
  async start() {
    await this.readClock()
    const first = this.known.size === 0
    const headers = await allHeaders(this.node)
    const missing = headers.filter(h => !this.known.has(h.pda))
    if (first || missing.length > 50) {
      const names = await allPrograms(this.node)
      const insert = this.insertProgram()
      this.db.transaction(() => {
        for (const h of missing) {
          const program = names.get(h.pda)
          // The address book comes from the chain, and the pair is checked: a program's code account can only be this one.
          if (!program || programDataAddressFast(program) !== h.pda) continue
          if (first) {
            insert.run(program, h.pda, h.slot, h.authority, now())
            this.known.set(h.pda, { program, slot: h.slot, authority: h.authority, closed: 0 })
          }
        }
      })()
      this.answered.programs = now()
      if (first) {
        setMeta(this.db, 'started_at', now())
        log('info', 'first list read', { apps: this.known.size })
      } else for (const h of missing) await this.header(h, names.get(h.pda))
    }
    if (!first) await this.takeHeaders(headers, true)
    this.answered.all = now()
    void this.loop('news', this.pace.news, () => this.news())
    void this.loop('uploads', this.pace.uploads, () => this.uploads())
    void this.loop('all', this.pace.all, async () => this.takeHeaders(await allHeaders(this.node), true), this.pace.all)
    void this.loop('clock', 60_000, () => this.readClock(), 60_000)
  }

  stop() {
    this.stopped = true
  }

  private async loop(name: string, every: number, run: () => Promise<void>, first = 0) {
    if (first) await sleep(first)
    while (!this.stopped) {
      const t = Date.now()
      try {
        await run()
        this.answered[name] = now()
      } catch (e) {
        log('warn', 'watch question failed', { name, why: reason(e) })
      }
      await sleep(Math.max(1000, every - (Date.now() - t)))
    }
  }

  private async news() {
    this.setSlot(await this.node.call<number>('getSlot', [{ commitment: 'confirmed' }], 1))
    const window = Math.floor(this.slot / WINDOW)
    const found = await deployedInWindow(this.node, window)
    // the window before is only asked for a while after it ended
    if (this.slot % WINDOW < 2000) found.push(...(await deployedInWindow(this.node, window - 1)))
    await this.takeHeaders(found, false)
  }

  async takeHeaders(headers: DataHeader[], complete: boolean) {
    const seen = new Set<string>()
    for (const h of headers) {
      seen.add(h.pda)
      const k = this.known.get(h.pda)
      if (!k || k.slot !== h.slot || k.authority !== h.authority || k.closed) await this.header(h)
    }
    // A short list means a bad answer, not thousands of closed apps.
    if (complete && headers.length > this.known.size * 0.9)
      for (const [pda, k] of this.known) if (!k.closed && !seen.has(pda)) this.closed(pda, k)
  }

  private insertProgram() {
    return this.db.prepare('insert or ignore into programs (program, pda, slot, authority, first_seen) values (?, ?, ?, ?, ?)')
  }

  private async header(h: DataHeader, name?: string) {
    const k = this.known.get(h.pda)
    if (!k) {
      const program = name ?? (await programOf(this.node, h.pda))
      if (!program || programDataAddressFast(program) !== h.pda) return
      this.insertProgram().run(program, h.pda, h.slot, h.authority, now())
      this.known.set(h.pda, { program, slot: h.slot, authority: h.authority, closed: 0 })
      this.emit({ kind: 'new', program, slot: h.slot, to_key: h.authority })
      return
    }
    if (h.slot < k.slot) return // an answer from a node that is behind
    const before = { ...k }
    k.slot = h.slot
    k.authority = h.authority
    k.closed = 0
    this.db.prepare('update programs set slot = ?, authority = ?, closed = 0 where pda = ?').run(h.slot, h.authority, h.pda)
    if (h.slot > before.slot) this.emit({ kind: 'change', program: k.program, slot: h.slot, from_slot: before.slot, from_key: before.authority, to_key: h.authority })
    if (h.authority !== before.authority) {
      const slot = this.currentSlot() || h.slot
      this.emit({ kind: h.authority === null ? 'frozen' : 'key', program: k.program, slot, from_key: before.authority, to_key: h.authority })
    }
  }

  private closed(pda: string, k: Known) {
    k.closed = 1
    this.db.prepare('update programs set closed = 1 where pda = ?').run(pda)
    this.emit({ kind: 'closed', program: k.program, slot: this.currentSlot() || k.slot, from_key: k.authority })
  }

  private emit(e: Partial<EventRow> & { kind: EventKind; program: string; slot: number }) {
    const r = this.db
      .prepare('insert or ignore into events (kind, program, slot, time, seen, live, from_slot, from_key, to_key) values (?, ?, ?, ?, ?, 1, ?, ?, ?)')
      .run(e.kind, e.program, e.slot, this.timeOfSlot(e.slot), now(), e.from_slot ?? null, e.from_key ?? null, e.to_key ?? null)
    if (!r.changes) return
    const row = this.db.prepare('select * from events where id = ?').get(r.lastInsertRowid) as EventRow
    if (e.kind === 'change' || e.kind === 'new') {
      this.jobs.add('save', e.program, e.kind === 'change' ? 1 : 6)
      this.jobs.add('event', String(row.id), e.kind === 'change' ? 1 : 6, 5)
    }
    this.onEvent(row)
  }

  private async uploads() {
    this.takeUploads(await openUploads(this.node))
  }

  /** Compares the list of open uploads with the one before. Only uploads whose key holds an app are looked at further. */
  takeUploads(list: UploadHeader[]) {
    const t = now()
    const before = new Map((this.db.prepare('select address, authority, gone from uploads').all() as { address: string; authority: string | null; gone: number }[]).map(r => [r.address, r]))
    const firstTime = getMeta(this.db, 'uploads_read') === null
    const put = this.db.prepare('insert into uploads (address, authority, size, first_seen, last_seen) values (?, ?, ?, ?, ?) on conflict (address) do update set authority = excluded.authority, size = excluded.size, last_seen = excluded.last_seen, gone = 0')
    const handed = this.db.prepare('update uploads set handed_at = ?, handed_from = ? where address = ?')
    const holds = this.db.prepare('select 1 from programs where authority = ? and closed = 0 limit 1')
    const fresh: { address: string; authority: string }[] = []
    this.db.transaction(() => {
      for (const u of list) {
        const b = before.get(u.address)
        // an upload that was already there when the engine started has no known start time
        put.run(u.address, u.authority, u.size, firstTime ? 0 : t, t)
        const moved = b && !b.gone && b.authority !== u.authority
        if (moved) handed.run(t, b.authority, u.address)
        if (u.authority && (!b || moved) && holds.get(u.authority)) fresh.push({ address: u.address, authority: u.authority })
      }
      const open = new Set(list.map(u => u.address))
      if (list.length > before.size * 0.3 || before.size < 50) {
        const gone = this.db.prepare('update uploads set gone = ? where address = ?')
        for (const [a, b] of before) if (!b.gone && !open.has(a)) gone.run(t, a)
      }
    })()
    if (firstTime) setMeta(this.db, 'uploads_read', t)
    // Uploads that were there before the first run are only looked at for apps people use, see planUsed.
    // many uploads for one key at once wait behind those for other keys
    const per = new Map<string, number>()
    if (!firstTime)
      for (const a of fresh) {
        const n = (per.get(a.authority) ?? 0) + 1
        per.set(a.authority, n)
        this.jobs.add('upload', a.address, n <= 3 ? 1 : 6, 20)
      }
  }
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
export const programDataAddressFast = (program: string): string => {
  try {
    return programDataAddress(program)
  } catch {
    return ''
  }
}
