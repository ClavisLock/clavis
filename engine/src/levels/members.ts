import { type HolderLevel, holderSignIn, isAddress, LEVEL_NAMES, verifySignature } from '@clavis/core'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { ApiError } from '../api/http.ts'
import { NodeError, type SolanaNode } from '../chain/node.ts'
import type { Config } from '../config.ts'
import { type Db, getMeta, now, setMeta } from '../db.ts'
import { log, reason } from '../log.ts'
import { ata, TOKEN, TOKEN_2022 } from '../token/pump.ts'
import { amountsOf, levelsOn, type Rank, rankOf, tableOf } from './table.ts'

const DAY = 86_400
/** A balance is read again after this long, and before anything that takes much work. */
export const REREAD = 4 * 3600
const FRESH = 600
/** A lower balance counts when it is read a second time, this much later. */
const SURE = 45
/** Somebody who holds nothing and saved nothing is forgotten. */
const FORGET = 30 * DAY

/** The text of passes before there were levels. Sites that are still open in a browser send it. */
export const oldMessage = (wallet: string, at: number) => `Clavis holder check\nWallet: ${wallet}\nTime: ${at}\nThis signs in for one day. It moves nothing.`

export interface Member {
  wallet: string
  held: string
  decimals: number
  accounts: string
  slot: number
  level: Rank
  lower_at: number | null
  checked_at: number
  tried_at: number
  created_at: number
  since: number | null
  seen_at: number
  card: string | null
  name: string | null
  name_key: string | null
  vote: string | null
  voted_at: number | null
  focus: string | null
  focus_at: number | null
  report_at: number | null
}
interface Reading {
  held: bigint
  decimals: number
  accounts: string[]
  slot: number
  /** Only the usual accounts were read, so the wallet may hold more than this. */
  part?: boolean
}
type TokenAccounts = { context?: { slot: number }; value: { pubkey?: string; account: { data: { parsed: { info: { tokenAmount: { amount: string; decimals: number } } } } } }[] }

/** People who signed in with a wallet that holds the token: their passes, and their levels, which follow the balance on their own. */
export class Members {
  private readonly secret: string
  readonly amounts: bigint[]
  readonly table: HolderLevel[]
  readonly site: string
  /** Told when a level changed. */
  onLevel: (wallet: string, from: Rank, to: Rank) => void = () => {}

  constructor(private readonly db: Db, private readonly node: SolanaNode, private readonly config: Config) {
    this.secret = getMeta(db, 'holder_secret') ?? randomBytes(32).toString('hex')
    setMeta(db, 'holder_secret', this.secret)
    this.amounts = amountsOf(config)
    this.table = tableOf(this.amounts)
    this.site = hostOf(config.siteUrl)
  }

  get on() {
    return levelsOn(this.config)
  }

  private mac = (text: string) => createHmac('sha256', this.secret).update(text).digest('hex')

  get(wallet: string): Member | undefined {
    return this.db.prepare('select * from members where wallet = ?').get(wallet) as Member | undefined
  }
  rank(wallet: string): Rank {
    return this.get(wallet)?.level ?? 0
  }

  async signIn(input: any): Promise<{ pass: string; until: number; level: HolderLevel['level'] | null }> {
    if (!this.on) throw new ApiError(404, 'not-found', 'There is nothing at this address.')
    const { wallet, at, signature } = input ?? {}
    if (!isAddress(wallet) || !Number.isSafeInteger(at) || Math.abs(now() - at) > 600 || typeof signature !== 'string') throw new ApiError(400, 'bad-request', 'Sign the message again.')
    if (![holderSignIn(wallet, at, this.site), oldMessage(wallet, at)].some(m => verifySignature(m, signature, wallet))) throw new ApiError(400, 'bad-signature', 'The signature does not fit this wallet.')
    // a text that was signed before everything was removed does not bring it back
    if (at <= this.removedAt(wallet)) throw new ApiError(400, 'bad-request', 'Sign the message again.')
    const r = await this.read(wallet, 0)
    const old = this.get(wallet)
    const level = rankOf(this.amounts, r.held, r.decimals)
    if (!level && !old && r.part) throw new ApiError(503, 'busy', 'Solana is busy and your balance could not be read. Try again in a minute.')
    if (!level && !old) throw new ApiError(403, 'not-enough', `This wallet holds less than ${this.amounts[0]!.toLocaleString('en-US')} $CLAVIS.`)
    if (!old) this.db.prepare('insert into members (wallet, created_at, seen_at) values (?, ?, ?)').run(wallet, now(), now())
    this.take(wallet, r)
    this.db.prepare('update members set seen_at = ? where wallet = ?').run(now(), wallet)
    const until = Math.max(now(), this.removedAt(wallet) + 1) + DAY
    return { pass: `${wallet}.${until}.${this.mac(`${wallet}.${until}`)}`, until, level: LEVEL_NAMES[this.rank(wallet) - 1] ?? null }
  }

  /** The wallet of a pass that was made by us, has not run out, and was not ended by its holder. */
  holder(pass: unknown): string | null {
    if (!this.on || typeof pass !== 'string' || pass.length > 200) return null
    const [wallet, until, mac, more] = pass.split('.')
    if (!wallet || !until || !mac || more !== undefined || !/^\d{1,12}$/.test(until) || Number(until) < now()) return null
    const a = Buffer.from(mac)
    const b = Buffer.from(this.mac(`${wallet}.${until}`))
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    if (Number(until) - DAY <= this.removedAt(wallet)) return null
    // A pass from before there were levels. It was given for the amount of Bolt, and the balance is read again right after.
    if (!this.get(wallet)) this.db.prepare('insert or ignore into members (wallet, level, since, created_at, seen_at) values (?, 2, ?, ?, ?)').run(wallet, now(), now(), now())
    return wallet
  }

  until = (pass: string): number => Number(pass.split('.')[1])

  private removedAt(wallet: string): number {
    return (this.db.prepare('select at from removed where who = ?').get(this.mac(`removed ${wallet}`)) as { at: number } | undefined)?.at ?? 0
  }

  /** Requests one holder may make, compared with everybody else. */
  room(wallet: string): number {
    const l = this.rank(wallet)
    return l ? this.table[l - 1]!.room : 1
  }

  private async read(wallet: string, priority: number): Promise<Reading> {
    let r: TokenAccounts
    try {
      r = await this.node.call<TokenAccounts>('getTokenAccountsByOwner', [wallet, { mint: this.config.tokenMint }, { encoding: 'jsonParsed', commitment: 'confirmed' }], priority)
    } catch (e) {
      if (!(e instanceof NodeError)) throw e
      return this.usual(wallet, priority)
    }
    if (!Array.isArray(r?.value)) throw new Error('the node sent no balance')
    const amounts = r.value.map(v => v.account.data.parsed.info.tokenAmount)
    return { held: amounts.reduce((n, a) => n + BigInt(a.amount), 0n), decimals: amounts[0]?.decimals ?? this.decimals(), accounts: r.value.flatMap(v => (v.pubkey ? [v.pubkey] : [])), slot: r.context?.slot ?? 0 }
  }
  /** Many free nodes do not search by owner. The account a wallet normally keeps the token in has a known address, and that one any node can read. */
  private async usual(wallet: string, priority: number): Promise<Reading> {
    const { tokenMint } = this.config
    const known = JSON.parse(this.get(wallet)?.accounts ?? '[]') as string[]
    const list = [...new Set([...known, ata(wallet, tokenMint, TOKEN_2022), ata(wallet, tokenMint, TOKEN)])].slice(0, 100)
    const r = await this.node.call<{ context?: { slot: number }; value: ({ data: { parsed?: { info?: { mint?: string; owner?: string; tokenAmount?: { amount: string; decimals: number } } } } } | null)[] }>('getMultipleAccounts', [list, { encoding: 'jsonParsed', commitment: 'confirmed' }], priority)
    if (!Array.isArray(r?.value)) throw new Error('the node sent no balance')
    const own = r.value.flatMap((a, i) => {
      const info = a?.data?.parsed?.info
      return info?.tokenAmount && info.mint === tokenMint && info.owner === wallet ? [{ address: list[i]!, ...info.tokenAmount }] : []
    })
    return { held: own.reduce((n, a) => n + BigInt(a.amount), 0n), decimals: own[0]?.decimals ?? this.decimals(), accounts: [...new Set([...known, ...own.map(a => a.address)])], slot: r.context?.slot ?? 0, part: true }
  }
  private decimals = () => (this.db.prepare('select max(decimals) n from members').get() as { n: number | null }).n ?? 6

  /** Writes down what a node answered. A lower balance has to be seen twice, because a node can be behind or wrong. */
  private take(wallet: string, r: Reading) {
    const m = this.get(wallet)
    if (!m) return
    const t = now()
    if (r.slot && r.slot < m.slot) return void this.db.prepare('update members set tried_at = ? where wallet = ?').run(t, wallet)
    const level = rankOf(this.amounts, r.held, r.decimals)
    // less was seen, but not everything was looked at
    if (r.part && level < m.level) return void this.db.prepare('update members set tried_at = ? where wallet = ?').run(t, wallet)
    const known = m.checked_at > 0
    if (known && level < m.level && (m.lower_at === null || t - m.lower_at < SURE)) {
      this.db.prepare('update members set lower_at = coalesce(lower_at, ?), tried_at = ? where wallet = ?').run(t, t, wallet)
      return
    }
    this.set(m, level, r, t)
  }

  private set(m: Member, level: Rank, r: Reading, t: number) {
    this.db
      .prepare('update members set held = ?, decimals = ?, accounts = ?, slot = max(slot, ?), level = ?, lower_at = null, checked_at = ?, tried_at = ?, since = case when ? = 0 then null when since is null or level = 0 then ? else since end where wallet = ?')
      .run(r.held.toString(), r.decimals, JSON.stringify(r.accounts), r.slot, level, t, t, level, t, m.wallet)
    if (level !== m.level || !m.checked_at) this.onLevel(m.wallet, m.level, level)
  }

  /** Reads one balance again. When no node answers, the level stays as it is. */
  async refresh(wallet: string, priority = 1): Promise<Rank> {
    try {
      this.take(wallet, await this.read(wallet, priority))
    } catch (e) {
      this.db.prepare('update members set tried_at = ? where wallet = ?').run(now(), wallet)
      log('info', 'a balance could not be read, the level stays', { why: reason(e) })
    }
    return this.rank(wallet)
  }

  /** The level right before work that takes a while. */
  async fresh(wallet: string): Promise<Rank> {
    const m = this.get(wallet)
    if (!m) return 0
    return now() - Math.max(m.checked_at, m.tried_at) < FRESH && m.lower_at === null ? m.level : this.refresh(wallet)
  }

  /** Called every minute: those whose balance was read longest ago. */
  async round(limit = 20) {
    const t = now()
    const due = this.db
      .prepare(
        `select wallet from members where (checked_at = 0 and tried_at < @soon) or (lower_at is not null and lower_at <= @sure) or (checked_at > 0 and lower_at is null and tried_at < @soon and checked_at < case when level > 0 then @reread else @day end)
         order by lower_at is null, checked_at limit @limit`,
      )
      .all({ soon: t - 300, sure: t - SURE, reread: t - REREAD, day: t - DAY, limit }) as { wallet: string }[]
    for (const m of due) await this.refresh(m.wallet)
    this.db.prepare('delete from removed where at < ?').run(t - DAY - 600)
    for (const m of this.db.prepare('select wallet from members where level = 0 and checked_at > 0 and seen_at < ?').all(t - FORGET) as { wallet: string }[]) this.forget(m.wallet)
  }

  /**
   * The balances of many members at one moment, for counting votes. Token accounts are read in as few questions as possible and
   * twice when one question is not enough, and the lower amount counts. So tokens that move from one wallet to another while
   * this runs are never counted for both.
   */
  async together(wallets: string[]): Promise<Map<string, bigint> | null> {
    const of = new Map<string, string>()
    for (const w of wallets) for (const a of JSON.parse(this.get(w)?.accounts ?? '[]') as string[]) of.set(a, w)
    const list = [...of.keys()]
    const chunks = Array.from({ length: Math.ceil(list.length / 100) }, (_, i) => list.slice(i * 100, i * 100 + 100))
    const once = async () => {
      const out = new Map<string, bigint>()
      const answers = await Promise.all(chunks.map(c => this.node.call<{ value: ({ data: { parsed?: { info?: { mint?: string; owner?: string; tokenAmount?: { amount: string } } } } } | null)[] }>('getMultipleAccounts', [c, { encoding: 'jsonParsed', commitment: 'confirmed' }], 1)))
      answers.forEach((r, n) => r.value.forEach((a, i) => {
        const address = chunks[n]![i]!
        const info = a?.data?.parsed?.info
        // an account can be handed to somebody else or be opened again for another token
        if (!info?.tokenAmount || info.mint !== this.config.tokenMint || info.owner !== of.get(address)) return
        out.set(address, BigInt(info.tokenAmount.amount))
      }))
      return out
    }
    try {
      const first = await once()
      const second = chunks.length > 1 ? await once() : first
      const sums = new Map<string, bigint>()
      for (const [a, w] of of) {
        const x = first.get(a) ?? 0n
        const y = second.get(a) ?? 0n
        sums.set(w, (sums.get(w) ?? 0n) + (x < y ? x : y))
      }
      return sums
    } catch (e) {
      log('info', 'balances could not be read together', { why: reason(e) })
      return null
    }
  }

  /** Everything about a member goes, and every pass that was given out ends. */
  forget(wallet: string) {
    this.db.transaction(() => {
      const subs = this.db.prepare('select id from subscriptions where member = ?').all(wallet) as { id: string }[]
      for (const s of subs) {
        this.db.prepare('delete from deliveries where subscription = ?').run(s.id)
        this.db.prepare('delete from subscriptions where id = ?').run(s.id)
      }
      for (const table of ['watched', 'picks', 'reports']) this.db.prepare(`delete from ${table} where member = ?`).run(wallet)
      this.db.prepare('delete from members where wallet = ?').run(wallet)
      sweepWallets(this.db)
      this.db.prepare('insert into removed (who, at) values (?, ?) on conflict (who) do update set at = excluded.at').run(this.mac(`removed ${wallet}`), now())
    })()
  }
}

/** Wallets nobody watches any more are forgotten, with everything that was read about them. */
export function sweepWallets(db: Db) {
  const alone = '(select wallet from tracked where wallet not in (select wallet from watched) and wallet not in (select wallet from members))'
  db.prepare(`delete from tracked_apps where wallet in ${alone}`).run()
  db.prepare(`delete from swaps where wallet in ${alone}`).run()
  db.prepare(`delete from jobs where kind = 'wallet' and key in ${alone}`).run()
  db.prepare(`delete from tracked where wallet in ${alone}`).run()
  db.prepare('delete from capture_codes where signature in (select signature from captures where signature not in (select signature from swaps))').run()
  db.prepare('delete from captures where signature not in (select signature from swaps)').run()
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return 'clavislock.app'
  }
}
