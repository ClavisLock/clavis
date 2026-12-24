import { existsSync, readdirSync, rmSync, statfsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { type Db, now, setMeta } from './db.ts'
import { log } from './log.ts'
import type { CodeStore } from './store.ts'

/** How full the disk may be: above `start` room is made until `goal`, above `tight` files of apps nobody uses are no longer saved. */
export const DISK = { start: 0.7, goal: 0.55, tight: 0.92 }
const DAY = 86_400

/** The share of the disk that is used, asked from the system each time, so a larger disk is noticed on its own. */
export function used(dir: string): number | null {
  try {
    const s = statfsSync(dir)
    const total = Number(s.blocks) * Number(s.bsize)
    return total ? 1 - (Number(s.bavail) * Number(s.bsize)) / total : null
  } catch {
    return null
  }
}

export interface Cleaned {
  dropped: number
  packed: number
  freed: number
}

/**
 * Makes room before the disk is full.
 *
 * Always: files nothing points at (half uploads, uploads that were taken away), and results and kept transactions that are old.
 * When the disk fills up: old versions are packed as the difference to the next one, oldest first. Nothing is lost by that.
 * When that is not enough: versions of apps nobody uses, but only when no event shows them and they are not live.
 * A version that an event, a lock or a report can point at is never deleted.
 */
export async function clean(db: Db, store: CodeStore, dir: string, share: () => number | null = () => used(dir), budgetMs = 600_000): Promise<Cleaned> {
  const out: Cleaned = { dropped: 0, packed: 0, freed: 0 }
  const t = now()
  const end = Date.now() + budgetMs
  const free = (bytes: number, what: 'dropped' | 'packed') => {
    if (!bytes) return
    out[what]++
    out.freed += bytes
  }

  db.prepare('delete from runs where made_at < ? and not exists (select 1 from versions v where v.program = runs.program and v.hash = runs.to_hash) and not exists (select 1 from uploads u where u.hash = runs.to_hash and u.gone = 0)').run(t - 14 * DAY)
  db.prepare('delete from early where made_at < ? and upload in (select address from uploads where gone > 0)').run(t - 30 * DAY)
  db.prepare('delete from capture_codes where signature in (select signature from captures where signature not in (select signature from swaps))').run()
  db.prepare('delete from captures where signature not in (select signature from swaps)').run()

  const alone = db
    .prepare(
      `select hash from codes c where not exists (select 1 from versions v where v.hash = c.hash) and not exists (select 1 from uploads u where u.hash = c.hash and u.gone = 0)
       and not exists (select 1 from capture_codes k where k.hash = c.hash) and not exists (select 1 from packed p where p.base = c.hash)`,
    )
    .all() as { hash: string }[]
  for (const c of alone) {
    await breath()
    // a file that was written a moment ago may belong to work that is not finished
    if (store.age(c.hash) < 3600) continue
    free(store.drop(c.hash), 'dropped')
  }
  strays(db, dir, t)

  const full = () => (share() ?? 0) > DISK.start
  if (full()) {
    const goal = () => (share() ?? 0) <= DISK.goal || Date.now() > end
    const old = db
      .prepare(
        `select v.hash, (select n.hash from versions n where n.program = v.program and n.slot > v.slot and n.hash <> v.hash order by n.slot limit 1) base from versions v join programs p on p.program = v.program join codes c on c.hash = v.hash
         where v.slot < p.slot and not exists (select 1 from packed k where k.hash = v.hash) and not exists (select 1 from versions l join programs q on q.program = l.program and q.slot = l.slot where l.hash = v.hash) and coalesce(c.back_at, 0) < ? order by v.saved_at`,
      )
      .iterate(t - 2 * DAY) as Iterable<{ hash: string; base: string | null }>
    for (const v of [...old]) {
      if (goal()) break
      await breath()
      if (v.base) free(store.pack(v.hash, v.base), 'packed')
    }
    if (!goal()) {
      const unused = db
        .prepare(
          `select v.program, v.slot, v.hash from versions v join programs p on p.program = v.program where p.used = 0 and p.asked_at is null and (v.slot <> p.slot or p.closed = 1)
           and not exists (select 1 from events e where e.program = v.program and (e.slot = v.slot or e.from_slot = v.slot))
           and not exists (select 1 from comparisons x where x.from_hash = v.hash or x.to_hash = v.hash) and not exists (select 1 from pairs y where y.from_hash = v.hash or y.to_hash = v.hash) order by v.saved_at`,
        )
        .all() as { program: string; slot: number; hash: string }[]
      for (const v of unused) {
        if (goal()) break
        await breath()
        db.prepare('delete from versions where program = ? and slot = ?').run(v.program, v.slot)
        free(store.drop(v.hash), 'dropped')
      }
    }
  }
  const after = share()
  store.tight = after !== null && after > DISK.tight
  if (store.tight) log('error', 'the disk is nearly full, only apps people use are saved now', { used: Math.round(after! * 100) })
  setMeta(db, 'cleaned_at', t)
  if (out.freed) log('info', 'room was made', { ...out, used: after === null ? null : Math.round(after * 100) })
  return out
}

/** Everything else goes on between two files. */
const breath = () => new Promise<void>(r => setImmediate(r))

/** Files that were being written when the engine stopped, and files the database does not know. */
function strays(db: Db, dir: string, t: number) {
  const known = db.prepare('select 1 from codes where hash = ?')
  for (const d of existsSync(dir) ? readdirSync(dir) : []) {
    if (!/^[0-9a-f]{2}$/.test(d)) continue
    for (const f of readdirSync(join(dir, d))) {
      const m = /^([0-9a-f]{64})\.(zst|diff|part|zst\.part)$/.exec(f)
      if (!m || (m[2] !== 'part' && m[2] !== 'zst.part' && known.get(m[1]))) continue
      const path = join(dir, d, f)
      try {
        if (t - statSync(path).mtimeMs / 1000 > DAY) rmSync(path)
      } catch {
        // somebody else was faster
      }
    }
  }
}
