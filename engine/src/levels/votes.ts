import type { VoteRound } from '@clavis/core'
import { type Db, getMeta, now, setMeta } from '../db.ts'
import type { Pipeline } from '../pipeline.ts'
import type { View } from '../view.ts'
import type { Members } from './members.ts'
import { LATCH, rankOf } from './table.ts'

export const EVERY = 6 * 3600
/** This many apps from the top of the last count are read before everything else. */
export const FIRST = 10
interface Kept {
  at: number
  voters: number
  apps: { program: string; votes: number; voters: number }[]
}

/** Holders vote for the app that should be read first. A vote counts what the wallet holds when votes are counted, not when it was given. */
export class Votes {
  constructor(private readonly db: Db, private readonly pipeline: Pipeline, private readonly members: Members) {
    this.lead(this.last())
  }

  private last(): Kept | null {
    const r = this.db.prepare('select body from rounds order by at desc limit 1').get() as { body: string } | undefined
    return r ? (JSON.parse(r.body) as Kept) : null
  }
  private lead(k: Kept | null) {
    this.pipeline.first = new Set((k?.apps ?? []).slice(0, FIRST).map(a => a.program))
  }

  next(): number | null {
    const at = Number(getMeta(this.db, 'votes_at') ?? 0)
    return at ? at + EVERY : null
  }

  /** Called every minute. A vote can only count again after the next count, so nothing is gained by voting often. */
  async round(force = false): Promise<Kept | null> {
    const t = now()
    if (!force && t < (this.next() ?? 0)) return null
    const votes = this.db.prepare(`select wallet, vote, decimals from members where vote is not null and level >= ${LATCH}`).all() as { wallet: string; vote: string; decimals: number }[]
    const held = votes.length ? await this.members.together(votes.map(v => v.wallet)) : new Map<string, bigint>()
    // nobody could be asked: the last count stays, and it is tried again in a while
    if (!held) {
      setMeta(this.db, 'votes_at', t - EVERY + 600)
      return null
    }
    const apps = new Map<string, { votes: number; voters: number }>()
    let voters = 0
    for (const v of votes) {
      const level = rankOf(this.members.amounts, held.get(v.wallet) ?? 0n, v.decimals)
      if (!level) continue
      voters++
      const a = apps.get(v.vote) ?? { votes: 0, voters: 0 }
      apps.set(v.vote, { votes: a.votes + this.members.table[level - 1]!.votes, voters: a.voters + 1 })
    }
    const kept: Kept = { at: t, voters, apps: [...apps].map(([program, a]) => ({ program, ...a })).sort((a, b) => b.votes - a.votes || b.voters - a.voters || (a.program < b.program ? -1 : 1)).slice(0, 50) }
    this.db.prepare('insert or replace into rounds (at, body) values (?, ?)').run(t, JSON.stringify(kept))
    this.db.prepare('delete from rounds where at not in (select at from rounds order by at desc limit 60)').run()
    setMeta(this.db, 'votes_at', t)
    this.lead(kept)
    for (const p of this.pipeline.first) await this.pipeline.asked(p, true)
    return kept
  }

  shown(view: View): VoteRound | null {
    const k = this.last()
    return k ? { at: k.at, voters: k.voters, apps: k.apps.slice(0, 20).map(a => ({ app: view.label(a.program), votes: a.votes, voters: a.voters })) } : null
  }
}
