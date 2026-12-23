// Takes the creator fees of the token, buys the token with them and burns what it bought. Buying and burning are one transaction,
// so nothing bought can stay behind. Without a key on the host it only reads the supply.
import { base58decode, base58encode, fromBase64, isAddress, type ParsedTransaction, serializeMessage, serializeTransaction, toBase64 } from '@clavis/core'
import { ed25519 } from '@noble/curves/ed25519.js'
import type { SolanaNode } from '../chain/node.ts'
import { type Db, getMeta, now, setMeta } from '../db.ts'
import { log, reason } from '../log.ts'
import * as P from './pump.ts'

/** Lamports kept back for the fees of the keeper's own transactions. */
const KEEP = 10_000_000n
/** One purchase uses at most this part of the SOL behind the price, so it hardly moves it. */
const SLICE = 100n
const UNITS = 400_000
const PRICE = 20_000

export interface KeeperOptions {
  mint: string
  /** Secret key of the wallet the creator fees belong to. Empty: only read. */
  key: string
  /** How much of the fees is used, in percent. Has no default on purpose. */
  share: number | null
  /** Smallest amount of SOL worth a transaction. */
  least: number
}

interface Sent {
  signature: string
  kind: 'claim' | 'buy'
  detail: string
  last_height: number
}
interface Account {
  owner: string
  lamports: bigint
  data: Uint8Array
}

export function readKey(text: string): Uint8Array {
  const t = text.trim()
  const raw = t.startsWith('[') ? Uint8Array.from(JSON.parse(t) as number[]) : base58decode(t)
  if (raw.length !== 64 && raw.length !== 32) throw new Error('The key of the keeper has the wrong length.')
  const seed = raw.slice(0, 32)
  if (raw.length === 64 && base58encode(ed25519.getPublicKey(seed)) !== base58encode(raw.slice(32))) throw new Error('The key of the keeper does not fit its own address.')
  return seed
}

/** Puts instructions into one transaction. The first account pays and is the only signer. */
export function compile(payer: string, steps: P.Step[], blockhash: string): ParsedTransaction {
  const use = new Map<string, boolean>([[payer, true]])
  for (const s of steps) {
    for (const a of s.accounts) {
      if (a.signer && a.address !== payer) throw new Error('The keeper signs with one key only.')
      use.set(a.address, (use.get(a.address) ?? false) || Boolean(a.writable))
    }
    use.set(s.program, use.get(s.program) ?? false)
  }
  const others = [...use].filter(([a]) => a !== payer)
  const accounts = [payer, ...others.filter(([, w]) => w).map(([a]) => a), ...others.filter(([, w]) => !w).map(([a]) => a)]
  return {
    version: 0, signatures: [new Uint8Array(64)], signerCount: 1, readonlySigners: 0, readonlyOthers: others.filter(([, w]) => !w).length, accounts, blockhash, lookups: [], config: {},
    instructions: steps.map(s => ({ program: accounts.indexOf(s.program), accounts: s.accounts.map(a => accounts.indexOf(a.address)), data: s.data })),
  }
}

/** A sum in base units as people write it, without losing digits. */
export function units(n: bigint, decimals: number): string {
  const t = n.toString().padStart(decimals + 1, '0')
  const cut = t.length - decimals
  const rest = t.slice(cut).replace(/0+$/, '')
  return t.slice(0, cut) + (rest ? `.${rest}` : '')
}

export class Keeper {
  readonly wallet: string | null
  private readonly seed: Uint8Array | null
  private busy = false
  private said = ''

  constructor(private readonly db: Db, private readonly node: SolanaNode, private readonly options: KeeperOptions) {
    if (!isAddress(options.mint)) throw new Error('CLAVIS_TOKEN_MINT is not an address.')
    db.exec('create table if not exists keeper_sent (signature text primary key, kind text not null, detail text not null, last_height integer not null, status text not null, at integer not null)')
    const share = options.share
    const ready = options.key !== '' && share !== null && share > 0 && share <= 100
    if (options.key !== '' && !ready) log('error', 'the keeper has a key but no share between 0 and 100, so it only reads')
    this.seed = ready ? readKey(options.key) : null
    this.wallet = this.seed ? base58encode(ed25519.getPublicKey(this.seed)) : null
  }

  get budget() {
    return BigInt(getMeta(this.db, 'keeper_budget') ?? '0')
  }

  /** Supply and what is gone from it. Read from Solana, not counted here. */
  async read(): Promise<void> {
    const [mint, curve] = await this.accounts([this.options.mint, P.curveOf(this.options.mint)])
    if (!mint) return
    const { supply, decimals } = this.mintOf(mint)
    setMeta(this.db, 'token_supply', units(supply, decimals))
    const first = curve ? P.readCurve(curve.data).supply : 0n
    if (first) setMeta(this.db, 'token_burned', units(first > supply ? first - supply : 0n, decimals))
  }

  /** One round. Does at most one claim per place and one purchase. */
  async round(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      if (this.seed && (await this.settle())) {
        await this.claim()
        await this.buy()
      }
      await this.read()
    } finally {
      this.busy = false
    }
  }

  private why(text: string) {
    if (text !== this.said) log('warn', 'keeper waits', { why: text })
    this.said = text
  }

  private async claim(): Promise<void> {
    const me = this.wallet!
    const mint = this.options.mint
    const poolAt = P.poolOf(mint)
    const [curveAccount, poolAccount, mine] = await this.accounts([P.curveOf(mint), poolAt, P.ata(me, P.WSOL, P.TOKEN)])
    if (!curveAccount) return this.why('this token has no curve on Pump.fun')
    const curve = P.readCurve(curveAccount.data)
    if (!curve.sol || curve.cashback || curve.holderReward) return this.why('the fees of this kind of coin do not go to a creator in SOL')
    const pool = poolAccount?.owner === P.PUMP_AMM ? P.readPool(poolAccount.data) : null
    const creator = pool?.creator ?? curve.creator
    const sharing = P.sharingOf(mint)
    const split = curve.creator === sharing
    if (!split && creator !== me && curve.creator !== me) return this.why('the creator fees belong to another wallet than the key')
    let receivers: string[] = []
    if (split) {
      const [list] = await this.accounts([sharing])
      receivers = list ? P.readSharing(list.data).map(x => x.address) : []
      if (!receivers.includes(me)) return this.why('the wallet of the key is not on the list of fee receivers')
    }
    const [curveVault, poolVault] = await this.accounts([P.curveVault(curve.creator), P.ata(P.poolVault(creator), P.WSOL, P.TOKEN)])
    const least = this.least()

    if (pool && (split || pool.creator === me)) {
      const there = (poolVault ? tokenAmount(poolVault.data) : 0n) + pool.waiting
      if (there >= least) {
        const steps = pool.waiting > 0n || !poolVault ? [P.sweepPool(me, poolAt, pool)] : []
        if (split) await this.send('claim', [...steps, P.poolToCurve(me, pool.creator)], {})
        else {
          // the wallet may hold wrapped SOL of its own, which comes loose too and is not a fee
          await this.send('claim', [...(mine ? [P.closeSol(me)] : []), ...steps, P.makeAta(me, me, P.WSOL, P.TOKEN), P.collectPool(me), P.closeSol(me)], { own: String(mine?.lamports ?? 0n) })
        }
      }
    }
    if (split || curve.creator === me) {
      const [vault] = split ? await this.accounts([P.curveVault(curve.creator)]) : [curveVault]
      const rent = await this.rentOfNothing()
      const there = (vault && vault.lamports > rent ? vault.lamports - rent : 0n) + curve.waiting
      if (there >= least) {
        const steps = curve.waiting > 0n ? [P.sweepCurve(me, mint, curve.creator)] : []
        await this.send('claim', [...steps, split ? P.distribute(me, mint, sharing, receivers) : P.collectCurve(me)], {})
      }
    }
  }

  private async buy(): Promise<void> {
    const me = this.wallet!
    const mint = this.options.mint
    const poolAt = P.poolOf(mint)
    const [mintAccount, curveAccount, poolAccount, global, wallet, mine] = await this.accounts([mint, P.curveOf(mint), poolAt, P.GLOBAL, me, P.ata(me, P.WSOL, P.TOKEN)])
    if (!mintAccount || !curveAccount || !global || !wallet) return
    const curve = P.readCurve(curveAccount.data)
    const pool = poolAccount?.owner === P.PUMP_AMM ? P.readPool(poolAccount.data) : null
    if (curve.complete && !pool) return this.why('the coin is on its way from the curve to the pool')
    if (!curve.sol || curve.cashback) return
    let tokens = curve.tokens
    let quote = curve.quote
    if (pool) {
      const [b, q] = await this.accounts([pool.baseVault, pool.quoteVault])
      if (!b || !q) return
      tokens = tokenAmount(b.data)
      quote = tokenAmount(q.data) + pool.extra
    }
    const most = [this.budget, wallet.lamports - KEEP, quote / SLICE].reduce((a, b) => (a < b ? a : b))
    if (most < this.least() && !(this.budget >= this.least() && most === quote / SLICE && most > 0n)) return
    const { decimals } = this.mintOf(mintAccount)
    const program = mintAccount.owner
    const buyers = P.buybackWallets(global.data)
    const buyback = buyers[Math.floor(Math.random() * buyers.length)]
    if (!buyback) return
    let last: unknown
    // The fee rate depends on the size of the coin. The amount starts close to the best possible and gives way in small steps.
    for (const cost of [130n, 180n, 250n, 350n, 500n, 800n]) {
      const net = (most * 10_000n) / (10_000n + cost)
      const amount = (((tokens * net) / (quote + net)) * 9_970n) / 10_000n
      if (amount <= 0n) return
      const take = P.makeAta(me, me, mint, program)
      const gone = P.burn(me, mint, program, amount, decimals)
      const steps = pool
        ? [...(mine ? [P.closeSol(me)] : []), take, P.makeAta(me, me, P.WSOL, P.TOKEN), P.sendSol(me, P.ata(me, P.WSOL, P.TOKEN), most), P.syncSol(P.ata(me, P.WSOL, P.TOKEN)), P.buyInPool(me, poolAt, pool, program, buyback, amount, most), gone, P.closeSol(me)]
        : [take, P.buyOnCurve(me, mint, program, buyback, amount, most), gone]
      try {
        await this.send('buy', steps, { amount: units(amount, decimals), own: String(pool ? (mine?.lamports ?? 0n) : 0n) })
        return
      } catch (e) {
        last = e
        if (!(e instanceof Refused)) throw e
      }
    }
    this.why(`no purchase went through the test run. ${reason(last)}`)
  }

  /** Tests a transaction on the node, writes it down, sends it and waits for it. Writing it down first means a restart cannot send it twice. */
  private async send(kind: Sent['kind'], steps: P.Step[], detail: { amount?: string; own?: string }): Promise<void> {
    const { value } = await this.node.call<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [{ commitment: 'confirmed' }], 0)
    const tx = compile(this.wallet!, [...P.compute(UNITS, PRICE), ...steps], value.blockhash)
    tx.signatures[0] = ed25519.sign(serializeMessage(tx), this.seed!)
    const wire = toBase64(serializeTransaction(tx))
    const test = await this.node.call<{ value: { err: unknown; logs: string[] | null } }>('simulateTransaction', [wire, { encoding: 'base64', commitment: 'confirmed', sigVerify: true }], 0)
    if (test.value.err) throw new Refused(`${JSON.stringify(test.value.err)} ${(test.value.logs ?? []).filter(l => /Error/.test(l)).join(' ')}`)
    const signature = base58encode(tx.signatures[0]!)
    this.db.prepare("insert into keeper_sent (signature, kind, detail, last_height, status, at) values (?, ?, ?, ?, 'sent', ?)").run(signature, kind, JSON.stringify(detail), value.lastValidBlockHeight, now())
    for (let i = 0; i < 20; i++) {
      if (i % 4 === 0) await this.node.call('sendTransaction', [wire, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }], 0).catch(e => log('warn', 'keeper could not send', { why: reason(e) }))
      await new Promise(done => setTimeout(done, i < 4 ? 700 : 2500))
      if (await this.settle()) return
    }
  }

  /** Books what was sent earlier. False while something is still open, then nothing new is sent. */
  private async settle(): Promise<boolean> {
    const open = this.db.prepare("select * from keeper_sent where status = 'sent'").all() as Sent[]
    for (const s of open) {
      const { value } = await this.node.call<{ value: ({ err: unknown; confirmationStatus: string } | null)[] }>('getSignatureStatuses', [[s.signature], { searchTransactionHistory: true }], 0)
      const state = value[0]
      const close = this.db.prepare('update keeper_sent set status = ? where signature = ?')
      if (!state) {
        // it can no longer land once the chain is past its last block. The margin covers nodes that lag.
        if ((await this.node.call<number>('getBlockHeight', [{ commitment: 'finalized' }], 0)) > s.last_height + 30) close.run('lost', s.signature)
        else return false
      } else if (state.confirmationStatus === 'processed') return false
      else if (state.err) close.run('failed', s.signature)
      else {
        const tx = await this.node.call<{ blockTime: number | null; meta: { fee: number; preBalances: number[]; postBalances: number[] } } | null>('getTransaction', [s.signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }], 0)
        if (!tx) return false
        const detail = JSON.parse(s.detail) as { amount?: string; own?: string }
        const change = BigInt(tx.meta.postBalances[0]!) - BigInt(tx.meta.preBalances[0]!) + BigInt(tx.meta.fee) - BigInt(detail.own ?? '0')
        const add = this.db.prepare("insert into keeper_actions (at, kind, amount, signature, status) values (?, ?, ?, ?, 'done')")
        const at = tx.blockTime ?? now()
        this.db.transaction(() => {
          if (s.kind === 'claim' && change > 0n) {
            add.run(at, 'claim', units(change, 9), s.signature)
            setMeta(this.db, 'keeper_budget', String(this.budget + (change * BigInt(Math.round(this.options.share! * 100))) / 10_000n))
          }
          if (s.kind === 'buy') {
            add.run(at, 'buy', detail.amount!, s.signature)
            add.run(at, 'burn', detail.amount!, s.signature)
            // the first purchase also pays for the accounts it needs. That is taken off the next one, so the share stays exact
            setMeta(this.db, 'keeper_budget', String(this.budget + change))
          }
          close.run('done', s.signature)
        })()
        this.said = ''
      }
    }
    return true
  }

  private least = () => BigInt(Math.round(this.options.least * 1e9))
  private rent: bigint | null = null
  private async rentOfNothing() {
    return (this.rent ??= BigInt(await this.node.call<number>('getMinimumBalanceForRentExemption', [0], 0)))
  }

  private mintOf(a: Account) {
    if (a.owner !== P.TOKEN && a.owner !== P.TOKEN_2022) throw new Error('The token address is not a token.')
    return { supply: new DataView(a.data.buffer, a.data.byteOffset).getBigUint64(36, true), decimals: a.data[44]! }
  }

  private async accounts(names: string[]): Promise<(Account | null)[]> {
    const r = await this.node.call<{ value: ({ owner: string; lamports: number; data: [string, string] } | null)[] }>('getMultipleAccounts', [names, { encoding: 'base64', commitment: 'confirmed' }], 0)
    return r.value.map(a => (a ? { owner: a.owner, lamports: BigInt(a.lamports), data: fromBase64(a.data[0]) } : null))
  }
}

class Refused extends Error {}
const tokenAmount = (d: Uint8Array) => (d.length >= 72 ? new DataView(d.buffer, d.byteOffset).getBigUint64(64, true) : 0n)
