// A small Solana in memory that answers the same questions a node does. Deploys, uploads and key moves are made like the real tools make them.
import { zstdCompressSync } from 'node:zlib'
import { addressBytes, base58decode, base58encode, concat, programDataAddress, u32le, u64le, UPGRADEABLE_LOADER } from '@clavis/core'
import { ed25519 } from '@noble/curves/ed25519'
import { sha256 } from '@noble/hashes/sha256'
import { SolanaNode } from '../src/chain/node.ts'
import type { NodeTransaction } from '../src/chain/loader-tx.ts'
import { ata, TOKEN_2022 } from '../src/token/pump.ts'

const enc = new TextEncoder()
/** Same name, same address, every time. */
export const wallet = (name: string) => base58encode(ed25519.getPublicKey(sha256(enc.encode(`test wallet ${name}`))))
export const offCurve = (name: string) => {
  for (let i = 0; ; i++) {
    const b = sha256(enc.encode(`test program address ${name} ${i}`))
    try {
      ed25519.ExtendedPoint.fromHex(b, true)
    } catch {
      return base58encode(b)
    }
  }
}

interface Account {
  owner: string
  data: Uint8Array
  executable?: boolean
  lamports?: number
}
const PIECE = 900

export class FakeChain {
  slot = 400_000_000
  time = 1_800_000_000
  accounts = new Map<string, Account>()
  txs: NodeTransaction[] = []
  asked: Record<string, number> = {}
  /** The token of the tests: who holds how much of it, in the smallest unit. */
  mint = wallet('mint')
  tokens = new Map<string, bigint>()
  /** Answers every question with this instead, to play a broken node. */
  broken: ((method: string) => Response | null) | null = null
  private n = 0

  tick(seconds = 1) {
    this.time += seconds
    this.slot += Math.ceil(seconds * 4.6)
  }

  tx(program: string, accounts: string[], data: Uint8Array, more: Partial<NodeTransaction['meta']> = {}, signers = 1): string {
    this.tick(0.4)
    const keys = [...new Set([...accounts, program])]
    const signature = base58encode(concat(sha256(enc.encode(`sig ${++this.n}`)), sha256(enc.encode(`sig2 ${this.n}`))))
    this.txs.push({
      slot: this.slot,
      blockTime: Math.floor(this.time),
      transaction: {
        signatures: [signature],
        message: { accountKeys: keys, header: { numRequiredSignatures: signers, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 1 } as any, instructions: [{ programIdIndex: keys.indexOf(program), accounts: accounts.map(a => keys.indexOf(a)), data: base58encode(data) }] },
      },
      meta: { err: null, logMessages: [`Program ${program} invoke [1]`, `Program ${program} success`], innerInstructions: [], ...more },
    })
    return signature
  }

  upload(name: string, code: Uint8Array, authority: string, options: { skipZeros?: boolean } = {}): string {
    const address = wallet(`upload ${name}`)
    this.accounts.set(address, { owner: UPGRADEABLE_LOADER, data: concat(u32le(1), new Uint8Array([1]), addressBytes(authority), code) })
    this.tx(UPGRADEABLE_LOADER, [address, authority], u32le(0))
    for (let at = 0; at < code.length; at += PIECE) {
      const bytes = code.subarray(at, at + PIECE)
      if (options.skipZeros && bytes.every(b => b === 0)) continue
      this.tx(UPGRADEABLE_LOADER, [address, authority], concat(u32le(1), u32le(at), u64le(BigInt(bytes.length)), bytes))
    }
    return address
  }

  hand(address: string, from: string, to: string | null) {
    const a = this.accounts.get(address)!
    const at = a.data[0] === 3 ? 12 : 4
    a.data = new Uint8Array(a.data)
    if (to) a.data.set(concat(new Uint8Array([1]), addressBytes(to)), at)
    else a.data[at] = 0
    this.tx(UPGRADEABLE_LOADER, to ? [address, from, to] : [address, from], u32le(4))
  }

  private put(program: string, code: Uint8Array, authority: string, room = 0) {
    this.accounts.set(program, { owner: UPGRADEABLE_LOADER, executable: true, data: concat(u32le(2), addressBytes(programDataAddress(program))) })
    this.accounts.set(programDataAddress(program), { owner: UPGRADEABLE_LOADER, data: concat(u32le(3), u64le(BigInt(this.slot)), new Uint8Array([1]), addressBytes(authority), code, new Uint8Array(room)) })
  }

  deploy(program: string, upload: string, authority: string, room = 200) {
    const code = this.accounts.get(upload)!.data.subarray(37)
    const pda = programDataAddress(program)
    this.accounts.delete(upload)
    const z = '11111111111111111111111111111111'
    const s = this.tx(UPGRADEABLE_LOADER, [authority, pda, program, upload, z, 'SysvarRent111111111111111111111111111111111', 'SysvarC1ock11111111111111111111111111111111', authority], u32le(2))
    this.put(program, code, authority, room)
    return s
  }

  upgrade(program: string, upload: string, authority: string) {
    const code = this.accounts.get(upload)!.data.subarray(37)
    this.accounts.delete(upload)
    const s = this.tx(UPGRADEABLE_LOADER, [programDataAddress(program), program, upload, authority, 'SysvarRent111111111111111111111111111111111', 'SysvarC1ock11111111111111111111111111111111', authority], u32le(3))
    this.put(program, code, authority)
    return s
  }

  close(program: string) {
    this.accounts.delete(programDataAddress(program))
    this.tick()
  }

  private rows(owner: string, options: any) {
    const f = options?.filters ?? []
    return [...this.accounts].flatMap(([pubkey, a]) => {
      if (a.owner !== owner) return []
      for (const x of f) {
        if (x.dataSize !== undefined && a.data.length !== x.dataSize) return []
        if (x.memcmp) {
          const want = base58decode(x.memcmp.bytes)
          if (want.some((b, i) => a.data[x.memcmp.offset + i] !== b)) return []
        }
      }
      const cut = options?.dataSlice ? a.data.subarray(options.dataSlice.offset, options.dataSlice.offset + options.dataSlice.length) : a.data
      return [{ pubkey, account: { data: [Buffer.from(cut).toString('base64'), 'base64'], owner, space: a.data.length } }]
    })
  }

  /** Gives a wallet an amount of the test token, in whole tokens. */
  give(owner: string, amount: number) {
    this.tokens.set(owner, BigInt(amount) * 1_000_000n)
    this.tick()
  }
  private tokenInfo = (owner: string) => ({ data: { parsed: { info: { mint: this.mint, owner, tokenAmount: { amount: String(this.tokens.get(owner) ?? 0n), decimals: 6 } } } } })

  answer(method: string, p: any[]): unknown {
    const show = (address: string, encoding: string) => {
      const a = this.accounts.get(address)
      if (!a) return null
      const data = encoding === 'base64+zstd' ? zstdCompressSync(a.data).toString('base64') : Buffer.from(a.data).toString('base64')
      return { data: [data, encoding], owner: a.owner, executable: a.executable ?? false, lamports: a.lamports ?? 1_000_000, space: a.data.length }
    }
    const context = { slot: this.slot }
    switch (method) {
      case 'getSlot':
        return this.slot
      case 'getRecentPerformanceSamples':
        return [{ numSlots: 276, samplePeriodSecs: 60 }]
      case 'getProgramAccounts':
        return this.rows(p[0], p[1])
      case 'getAccountInfo':
        return { context, value: show(p[0], p[1]?.encoding ?? 'base64') }
      case 'getTokenAccountsByOwner':
        return { context, value: this.tokens.has(p[0]) && p[1]?.mint === this.mint ? [{ pubkey: ata(p[0], this.mint, TOKEN_2022), account: this.tokenInfo(p[0]) }] : [] }
      case 'getMultipleAccounts':
        if (p[1]?.encoding === 'jsonParsed') return { context, value: p[0].map((a: string) => [...this.tokens.keys()].filter(o => ata(o, this.mint, TOKEN_2022) === a).map(this.tokenInfo)[0] ?? null) }
        return { context, value: p[0].map((a: string) => show(a, 'base64')) }
      case 'getSignaturesForAddress': {
        const o = p[1] ?? {}
        let list = this.txs.filter(t => t.transaction.message.accountKeys.includes(p[0])).reverse()
        if (o.before) list = list.slice(list.findIndex(t => t.transaction.signatures[0] === o.before) + 1)
        return list.slice(0, o.limit ?? 1000).map(t => ({ signature: t.transaction.signatures[0], slot: t.slot, err: t.meta.err, blockTime: t.blockTime }))
      }
      case 'getTransaction':
        return this.txs.find(t => t.transaction.signatures[0] === p[0]) ?? null
      case 'getBlockTime':
        return Math.floor(this.time - (this.slot - p[0]) / 4.6)
      case 'getBlock':
        return { blockTime: Math.floor(this.time), transactions: this.txs.filter(t => t.slot === p[0]) }
    }
    throw new Error(`the test chain does not know ${method}`)
  }

  fetch: typeof fetch = async (_url, init) => {
    const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: any[] }
    this.asked[method] = (this.asked[method] ?? 0) + 1
    return this.broken?.(method) ?? Response.json({ jsonrpc: '2.0', id: 1, result: this.answer(method, params) })
  }

  node() {
    return new SolanaNode(['http://test-node'], [], this.fetch, 0)
  }
}
