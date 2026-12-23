import { isAddress, verifySignature } from '@clavis/core'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { SolanaNode } from '../chain/node.ts'
import type { Config } from '../config.ts'
import { type Db, getMeta, now, setMeta } from '../db.ts'
import { ApiError } from './http.ts'

const DAY = 86_400
/** Holders may make this many times more requests, and their apps are read first. */
export const HOLDER_ROOM = 10

export const holderMessage = (wallet: string, at: number) => `Clavis holder check\nWallet: ${wallet}\nTime: ${at}\nThis signs in for one day. It moves nothing.`

/** Extra room for people who hold the token. Does not exist until a token address and an amount are set on the host. */
export class Perks {
  private readonly secret: string
  constructor(db: Db, private readonly node: SolanaNode, private readonly config: Config) {
    this.secret = getMeta(db, 'holder_secret') ?? randomBytes(32).toString('hex')
    setMeta(db, 'holder_secret', this.secret)
  }

  get on() {
    return isAddress(this.config.tokenMint) && /^[1-9]\d*$/.test(this.config.perkAmount)
  }

  private mac = (text: string) => createHmac('sha256', this.secret).update(text).digest('hex')

  async signIn(input: any): Promise<{ pass: string; until: number }> {
    if (!this.on) throw new ApiError(404, 'not-found', 'There is nothing at this address.')
    const { wallet, at, signature } = input ?? {}
    if (!isAddress(wallet) || !Number.isSafeInteger(at) || Math.abs(now() - at) > 600 || typeof signature !== 'string') throw new ApiError(400, 'bad-request', 'Sign the message again.')
    if (!verifySignature(holderMessage(wallet, at), signature, wallet)) throw new ApiError(400, 'bad-signature', 'The signature does not fit this wallet.')
    const r = await this.node.call<{ value: { account: { data: { parsed: { info: { tokenAmount: { amount: string; decimals: number } } } } } }[] }>('getTokenAccountsByOwner', [wallet, { mint: this.config.tokenMint }, { encoding: 'jsonParsed', commitment: 'confirmed' }], 0)
    const amounts = r.value.map(v => v.account.data.parsed.info.tokenAmount)
    const held = amounts.reduce((n, a) => n + BigInt(a.amount), 0n)
    const need = BigInt(this.config.perkAmount) * 10n ** BigInt(amounts[0]?.decimals ?? 0)
    if (!amounts.length || held < need) throw new ApiError(403, 'not-enough', `This wallet holds less than ${Number(this.config.perkAmount).toLocaleString('en-US')} $CLAVIS.`)
    const until = now() + DAY
    return { pass: `${wallet}.${until}.${this.mac(`${wallet}.${until}`)}`, until }
  }

  /** The wallet of a pass that was made by us and has not run out. */
  holder(pass: unknown): string | null {
    if (!this.on || typeof pass !== 'string') return null
    const [wallet, until, mac] = pass.split('.')
    if (!wallet || !until || !mac || Number(until) < now()) return null
    const a = Buffer.from(mac)
    const b = Buffer.from(this.mac(`${wallet}.${until}`))
    return a.length === b.length && timingSafeEqual(a, b) ? wallet : null
  }

  check = (pass: unknown): boolean => this.holder(pass) !== null
}
