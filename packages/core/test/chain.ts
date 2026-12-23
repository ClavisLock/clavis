// A small local Solana (LiteSVM) with the real Lighthouse program and an app whose code and key can be swapped.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { getTransactionDecoder } from '@solana/kit'
import { FailedTransactionMetadata, LiteSVM } from 'litesvm'
import {
  addressBytes, base58encode, concat, LIGHTHOUSE, type ParsedTransaction, programDataAddress, serializeTransaction, shortLength, SYSTEM_PROGRAM, u32le, u64le, UPGRADEABLE_LOADER,
} from '../src/index.js'

// The files are stored without the zero bytes at their end; the last table of the program needs a few of them back.
export const program = (name: string) => concat(new Uint8Array(gunzipSync(readFileSync(new URL(`./fixtures/${name}.bin.gz`, import.meta.url)))), new Uint8Array(64))
export const key = (n: number) => base58encode(new Uint8Array(32).fill(n))
export const PAYER = key(9)
export const OLD = program('memo-old')
export const NEW = program('memo-new')

export class Chain {
  svm = new LiteSVM().withSigverify(false).withBlockhashCheck(false)
  constructor() {
    this.svm.addProgram(LIGHTHOUSE as any, program('lighthouse'))
    this.svm.setAccount({ address: PAYER as any, lamports: 10n ** 12n as any, data: new Uint8Array(), programAddress: SYSTEM_PROGRAM as any, executable: false, space: 0n })
    this.at(1_000_000, 1_800_000_000)
  }
  at(slot: number, time?: number) {
    const now = this.svm.getClock()
    const unix = time === undefined ? now.unixTimestamp : BigInt(time)
    this.svm.warpToSlot(BigInt(slot))
    const c = this.svm.getClock()
    c.slot = BigInt(slot)
    c.unixTimestamp = unix
    this.svm.setClock(c)
  }
  /** Puts code at a deploy slot with a key, the way the loader stores it. */
  deploy(app: string, code: Uint8Array, slot: number, authority: string | null) {
    const pd = programDataAddress(app)
    const data = concat(u32le(3), u64le(slot), authority ? concat(new Uint8Array([1]), addressBytes(authority)) : new Uint8Array(33), code)
    const set = (address: string, d: Uint8Array, executable: boolean) =>
      this.svm.setAccount({ address: address as any, lamports: 10n ** 10n as any, data: d, programAddress: UPGRADEABLE_LOADER as any, executable, space: BigInt(d.length) })
    set(pd, data, false)
    set(app, concat(u32le(2), addressBytes(pd)), true)
  }
  run(bytes: Uint8Array): { ok: boolean; error: string; compute: number; logs: string[] } {
    const r = this.svm.sendTransaction(getTransactionDecoder().decode(bytes) as any)
    this.svm.expireBlockhash()
    const failed = r instanceof FailedTransactionMetadata
    const meta = failed ? r.meta() : r
    return { ok: !failed, error: failed ? r.toString() : '', compute: Number(meta.computeUnitsConsumed()), logs: meta.logs() }
  }
}

let nonce = 0
/** A transaction that calls each app once with a short text. */
export function call(apps: string[], options: { version?: 'legacy' | 0 | 1; text?: string; computeLimit?: number; loadedLimit?: number } = {}): ParsedTransaction {
  const budget = 'ComputeBudget111111111111111111111111111111'
  const version = options.version ?? 0
  const own = version !== 1 && (options.computeLimit || options.loadedLimit)
  const accounts = [PAYER, ...apps, ...(own ? [budget] : [])]
  const data = new TextEncoder().encode(options.text ?? 'hello')
  const instructions = apps.map((_, i) => ({ program: i + 1, accounts: [] as number[], data }))
  if (own && options.computeLimit) instructions.unshift({ program: accounts.length - 1, accounts: [], data: new Uint8Array([2, ...u32le(options.computeLimit)]) })
  if (own && options.loadedLimit) instructions.unshift({ program: accounts.length - 1, accounts: [], data: new Uint8Array([4, ...u32le(options.loadedLimit)]) })
  const hash = new Uint8Array(32)
  new DataView(hash.buffer).setUint32(0, ++nonce)
  hash[31] = 1
  return {
    version, signatures: [new Uint8Array(64)], signerCount: 1, readonlySigners: 0, readonlyOthers: accounts.length - 1, accounts, blockhash: base58encode(hash), instructions, lookups: [],
    config: version === 1 ? { computeUnitLimit: options.computeLimit ?? 400_000, loadedDataLimit: options.loadedLimit ?? 60_000_000 } : {},
  }
}
export const wire = serializeTransaction
export { shortLength }
