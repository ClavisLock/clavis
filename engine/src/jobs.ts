import { NodeError } from './chain/node.ts'
import { type Db, now } from './db.ts'
import { log, reason } from './log.ts'

export type JobKind = 'save' | 'event' | 'history' | 'rebuild' | 'compare' | 'replay' | 'explain' | 'holder' | 'sources' | 'upload' | 'handover' | 'keymove' | 'wallet' | 'capture' | 'test' | 'settings' | 'settings-tx'

/** Work that survives a restart. Lower priority numbers go first. The same job is kept once. */
export class Jobs {
  private running = new Set<string>()
  private stopped = false
  private wake = new Map<JobKind, () => void>()
  constructor(private readonly db: Db) {
    // jobs that were running when the engine stopped
    db.prepare('update jobs set not_before = 0 where not_before > ?').run(now() + 1800)
  }

  add(kind: JobKind, key: string, priority = 5, delaySeconds = 0) {
    this.db
      .prepare(
        `insert into jobs (kind, key, priority, not_before, added_at) values (?, ?, ?, ?, ?)
         on conflict (kind, key) do update set priority = min(priority, excluded.priority), not_before = min(not_before, excluded.not_before)`,
      )
      .run(kind, key, priority, now() + delaySeconds, now())
    this.wake.get(kind)?.()
  }

  count(): Record<string, number> {
    return Object.fromEntries((this.db.prepare('select kind, count(*) n from jobs group by kind').all() as { kind: string; n: number }[]).map(r => [r.kind, r.n]))
  }

  /** Runs jobs of one kind one after another until stopped. A failed job is tried again later, then dropped. */
  async work(kind: JobKind, run: (key: string) => Promise<void>, options: { tries?: number; pauseMs?: number } = {}) {
    const tries = options.tries ?? 4
    while (!this.stopped) {
      const job = this.db.prepare('select key, tries from jobs where kind = ? and not_before <= ? order by priority, added_at desc limit 5').all(kind, now()) as { key: string; tries: number }[]
      const next = job.find(j => !this.running.has(`${kind}:${j.key}`))
      if (!next) {
        await new Promise<void>(r => {
          const t = setTimeout(r, 3000)
          this.wake.set(kind, () => {
            clearTimeout(t)
            r()
          })
        })
        continue
      }
      const id = `${kind}:${next.key}`
      this.running.add(id)
      // Taken for an hour. If the engine stops halfway the job comes back. If the job is added again while it runs, it runs again.
      const lease = now() + 3600 + Math.floor(Math.random() * 600)
      this.db.prepare('update jobs set not_before = ? where kind = ? and key = ?').run(lease, kind, next.key)
      try {
        await run(next.key)
        this.db.prepare('delete from jobs where kind = ? and key = ? and not_before = ?').run(kind, next.key, lease)
      } catch (e) {
        if (e instanceof NodeError && (e.code === undefined || e.code > 0)) {
          // the node had a problem, not this job
          this.db.prepare('update jobs set not_before = ? where kind = ? and key = ?').run(now() + 60, kind, next.key)
          await new Promise(r => setTimeout(r, 1000))
        } else if (next.tries + 1 >= tries) {
          this.db.prepare('delete from jobs where kind = ? and key = ?').run(kind, next.key)
          log('warn', 'job dropped', { kind, key: next.key, why: reason(e) })
        } else {
          this.db.prepare('update jobs set tries = tries + 1, not_before = ? where kind = ? and key = ?').run(now() + 30 * 4 ** next.tries, kind, next.key)
        }
      } finally {
        this.running.delete(id)
      }
      if (options.pauseMs) await new Promise(r => setTimeout(r, options.pauseMs))
    }
  }

  stop() {
    this.stopped = true
    for (const w of this.wake.values()) w()
  }
}
