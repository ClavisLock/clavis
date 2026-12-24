import type { WalletSwap, WatchedWallet } from '@clavis/core'
import { keysOf, type NodeTransaction } from '../chain/loader-tx.ts'
import { type Db, now } from '../db.ts'
import type { Jobs } from '../jobs.ts'
import type { Pipeline } from '../pipeline.ts'
import { type Trials, WHY } from '../trials.ts'
import { callsIn } from '../usage.ts'
import { isSwap, realMoves } from './coins.ts'
import type { Members } from './members.ts'
import { BOLT, LATCH } from './table.ts'

/** Transactions read when a wallet is new here, and at most each time after that. */
const FIRST = 40
const AGAIN = 10
/** Transactions of a wallet that are kept to be tried on new code. */
export const KEEP = 12
/** Seconds between two looks at a watched wallet, and at a wallet that only gets a weekly report. More wallets make it longer. */
const PACE = { watched: 300, report: 6 * 3600, each: 3 }

export interface TrackedApp {
  program: string
  times: number
  first_at: number
  last_at: number
}
interface SwapBody {
  real: WalletSwap['real'] extends (infer M)[] ? (Omit<M, 'symbol'> & { owner: string })[] : never
  why: string | null
}

/** Reads the public transactions of watched wallets: which apps they use, and their last swaps with everything needed to run them again. */
export class Wallets {
  /** Transactions that were just read and are about to be kept. */
  private hand = new Map<string, NodeTransaction>()
  /** Told once when the first look at a wallet is done. */
  onFirst: (wallet: string) => void = () => {}
  /** Told when a watched wallet used an app for the first time since it is watched. */
  onApp: (wallet: string, program: string) => void = () => {}

  /** Told when a transaction is kept and runs. */
  onSwap: (signature: string) => void = () => {}

  constructor(private readonly db: Db, private readonly jobs: Jobs, private readonly pipeline: Pipeline, private readonly trials: Trials, private readonly members: Members) {}

  /** The watched wallets of a member, oldest first. As many are active as the level allows. The rest waits, and nothing is lost. */
  list(member: string): (Pick<WatchedWallet, 'label' | 'own' | 'active'> & { wallet: string })[] {
    const level = this.members.rank(member)
    const room = level ? this.members.table[level - 1]!.wallets : 0
    return (this.db.prepare('select wallet, label from watched where member = ? order by wallet <> member, added_at, rowid').all(member) as { wallet: string; label: string | null }[]).map((w, i) => ({ ...w, own: w.wallet === member, active: i < room }))
  }

  /** Every wallet that is looked at, with the highest level behind it. */
  tracked(): Map<string, { level: number; watched: boolean }> {
    const out = new Map<string, { level: number; watched: boolean }>()
    for (const m of this.db.prepare('select wallet, level from members where level >= ?').all(LATCH) as { wallet: string; level: number }[]) {
      const active = m.level >= BOLT ? this.list(m.wallet).filter(w => w.active) : []
      if (!active.some(w => w.own)) out.set(m.wallet, { level: Math.max(m.level, out.get(m.wallet)?.level ?? 0), watched: out.get(m.wallet)?.watched ?? false })
      for (const w of active) out.set(w.wallet, { level: Math.max(m.level, out.get(w.wallet)?.level ?? 0), watched: true })
    }
    return out
  }

  /** Members with an active watch on one of these wallets, and which of the wallets it is. */
  watchers(wallets: string[]): Map<string, string[]> {
    const out = new Map<string, string[]>()
    if (!wallets.length) return out
    const rows = this.db.prepare(`select w.member, w.wallet from watched w join members m on m.wallet = w.member where m.level >= ${BOLT} and w.wallet in (select value from json_each(?))`).all(JSON.stringify(wallets)) as { member: string; wallet: string }[]
    for (const r of rows) if (this.list(r.member).some(w => w.wallet === r.wallet && w.active)) out.set(r.member, [...(out.get(r.member) ?? []), r.wallet])
    return out
  }
  /** Members whose active wallets used this app, with those wallets. */
  usersOf(program: string): Map<string, string[]> {
    return this.watchers((this.db.prepare('select wallet from tracked_apps where program = ?').all(program) as { wallet: string }[]).map(r => r.wallet))
  }

  apps(wallet: string): TrackedApp[] {
    return this.db.prepare('select program, times, first_at, last_at from tracked_apps where wallet = ? order by times desc, last_at desc').all(wallet) as TrackedApp[]
  }

  /** Puts wallets in line whose turn it is. Called every half minute. */
  plan() {
    const t = now()
    const all = this.tracked()
    const fast = [...all.values()].filter(w => w.watched).length
    const put = this.db.prepare('insert or ignore into tracked (wallet) values (?)')
    const get = this.db.prepare('select last, read_at, next_at from tracked where wallet = ?')
    const next = this.db.prepare('update tracked set next_at = ? where wallet = ?')
    for (const [wallet, w] of all) {
      put.run(wallet)
      const row = get.get(wallet) as { last: string | null; read_at: number | null; next_at: number }
      if (row.next_at > t) continue
      next.run(t + Math.max(w.watched ? PACE.watched : PACE.report, fast * PACE.each), wallet)
      this.jobs.add('wallet', wallet, row.read_at === null ? (w.watched ? 0 : 2) : w.watched ? 3 : 5)
    }
  }

  /** Somebody added a wallet or asks for a new look. */
  soon(wallet: string) {
    this.db.prepare('insert into tracked (wallet) values (?) on conflict (wallet) do nothing').run(wallet)
    this.jobs.add('wallet', wallet, 0)
  }

  /** Reads a wallet from the start, because it was only looked at for a report until now and its swaps were not kept. */
  restart(wallet: string) {
    this.db.prepare('delete from tracked_apps where wallet = ?').run(wallet)
    this.db.prepare('delete from tracked where wallet = ?').run(wallet)
    this.soon(wallet)
  }

  /** Reads what a wallet did since the last look. */
  async read(wallet: string) {
    const who = this.tracked().get(wallet)
    const row = this.db.prepare('select last, read_at from tracked where wallet = ?').get(wallet) as { last: string | null; read_at: number | null } | undefined
    if (!who || !row) return
    const first = row.read_at === null
    const list = await this.pipeline.signatures(wallet, { limit: first ? 60 : 50, ...(row.last ? { until: row.last } : {}) }, first ? 1 : 2)
    const good = list.filter(s => !s.err).slice(0, first ? FIRST : AGAIN)
    const waiting = this.db.prepare('update tracked set waiting = ? where wallet = ?')
    waiting.run(good.length, wallet)
    const fresh: string[] = []
    let left = good.length
    // oldest first, so that a stop halfway leaves no hole: the mark only moves over what was read
    for (const s of [...good].reverse()) {
      const tx = await this.pipeline.tx(s.signature, first ? 1 : 2)
      if (tx) fresh.push(...this.take(wallet, tx, who.watched, first))
      this.db.prepare('update tracked set last = ? where wallet = ?').run(s.signature, wallet)
      waiting.run(--left, wallet)
    }
    this.db.prepare('update tracked set last = coalesce(?, last), read_at = ?, waiting = 0, failed = null where wallet = ?').run(list[0]?.signature ?? null, now(), wallet)
    if (who.watched) this.queue(wallet)
    if (first) this.onFirst(wallet)
    else for (const p of new Set(fresh)) this.onApp(wallet, p)
  }

  /** Writes down the apps of one transaction, and the transaction itself when something was paid or received. Returns apps that are new for this wallet. */
  private take(wallet: string, tx: NodeTransaction, watched: boolean, first: boolean): string[] {
    const at = tx.blockTime ?? now()
    const isApp = this.db.prepare('select authority from programs where program = ? and closed = 0')
    const keys = keysOf(tx)
    const ran = callsIn(tx.meta.logMessages ?? []).apps
    // a long transaction loses its last log lines, so the instructions count too
    for (const i of [...tx.transaction.message.instructions, ...(tx.meta.innerInstructions ?? []).flatMap(g => g.instructions)]) if (keys[i.programIdIndex]) ran.add(keys[i.programIdIndex]!)
    const apps = [...ran].filter(p => isApp.get(p))
    // somebody else can send a wallet things. Only what the wallet signed is something it did.
    const signed = keys.slice(0, tx.transaction.message.header.numRequiredSignatures).includes(wallet)
    if (!signed || !apps.length) return []
    const known = new Set(this.apps(wallet).map(a => a.program))
    const put = this.db.prepare('insert into tracked_apps (wallet, program, times, first_at, last_at) values (?, ?, 1, ?, ?) on conflict (wallet, program) do update set times = times + 1, last_at = max(last_at, excluded.last_at)')
    this.db.transaction(() => apps.forEach(p => put.run(wallet, p, at, at)))()
    if (watched) {
      const real = realMoves(tx, wallet)
      const changeable = apps.filter(p => (isApp.get(p) as { authority: string | null }).authority !== null)
      const top = tx.transaction.message.instructions.map(i => keys[i.programIdIndex]!).find(p => changeable.includes(p)) ?? changeable[0]
      if (top && real.length) {
        const signature = tx.transaction.signatures[0]!
        const swap = isSwap(real)
        this.db.prepare('insert or ignore into swaps (wallet, signature, slot, time, program, swap, body) values (?, ?, ?, ?, ?, ?, ?)').run(wallet, signature, tx.slot, at, top, swap ? 1 : 0, JSON.stringify({ real, why: null } satisfies SwapBody))
        this.hand.set(signature, tx)
        if (this.hand.size > 200) this.hand.delete(this.hand.keys().next().value!)
      }
    }
    return first ? [] : apps.filter(p => !known.has(p))
  }

  /** The newest swaps stay, and other payments fill the rest. A few that already ran on new code stay as well, or a busy wallet would lose its results within the hour. */
  private queue(wallet: string) {
    this.db.prepare(`delete from swaps where wallet = ? and signature not in (select signature from swaps where wallet = ? order by swap desc, slot desc limit ?)
       and signature not in (select s.signature from swaps s where s.wallet = ? and s.time > ? and exists (select 1 from runs r where r.signature = s.signature and r.from_hash <> r.to_hash and json_extract(r.body, '$.result.before.ok') = 1) order by s.swap desc, s.slot desc limit ?)`).run(wallet, wallet, KEEP, wallet, now() - 14 * 86_400, KEEP / 2)
    for (const s of this.db.prepare("select signature from swaps where wallet = ? and state = 'waiting' order by slot desc").all(wallet) as { signature: string }[]) this.jobs.add('capture', `${wallet}|${s.signature}`, 1)
  }

  /** Keeps a transaction with all its accounts, and tries it on the code that is live, so that only those that work are used later. */
  async capture(key: string) {
    const [wallet, signature] = key.split('|') as [string, string]
    const row = this.db.prepare('select * from swaps where wallet = ? and signature = ?').get(wallet, signature) as { program: string; state: string; body: string } | undefined
    if (!row || row.state !== 'waiting') return
    const tx = this.trials.kept(signature)?.tx ?? this.hand.get(signature) ?? (await this.pipeline.tx(signature, 2))
    const body = JSON.parse(row.body) as SwapBody
    const end = (state: 'ready' | 'cannot', why: string | null) => this.db.prepare('update swaps set state = ?, body = ? where wallet = ? and signature = ?').run(state, JSON.stringify({ ...body, why }), wallet, signature)
    if (!tx) return void end('cannot', 'The Solana nodes do not have this transaction any more.')
    const no = await this.trials.keep(tx)
    if (no) return void end('cannot', WHY[no])
    this.hand.delete(signature)
    const code = this.db.prepare('select hash from capture_codes where signature = ? and program = ?').get(signature, row.program) as { hash: string } | undefined
    if (!code) return void end('cannot', WHY.accounts)
    const r = await this.trials.one(row.program, code.hash, code.hash, tx)
    if (r.result?.before.ok) {
      end('ready', null)
      this.onSwap(signature)
    }
    else end('cannot', WHY[r.why ?? 'refused'])
  }
}
export type { SwapBody }
