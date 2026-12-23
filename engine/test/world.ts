// The in-memory Solana of the tests as a real node on a local port. Transactions really run, with the real Lighthouse program.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { addressBytes, base58encode, concat, LIGHTHOUSE, LOADER_V2, type ParsedTransaction, SYSTEM_PROGRAM, u32le, u64le, UPGRADEABLE_LOADER } from '@clavis/core'
import { getTransactionDecoder } from '@solana/kit'
import { FailedTransactionMetadata, LiteSVM } from 'litesvm'
import { fixture } from './build.ts'
import { FakeChain, wallet } from './fake-chain.ts'

/** The same memo program with one word changed: a second version of a real app. */
export const memoOne = () => fixture('memo-new')
export const memoTwo = () => {
  const b = Buffer.from(memoOne())
  b.write('Note (len', b.indexOf('Memo (len'))
  return new Uint8Array(b)
}
export const USER = wallet('user')

export class World extends FakeChain {
  constructor() {
    super()
    this.accounts.set(USER, { owner: SYSTEM_PROGRAM, data: new Uint8Array(), lamports: 10 ** 12 })
    this.accounts.set(LIGHTHOUSE, { owner: LOADER_V2, data: fixture('lighthouse'), executable: true })
  }

  run(bytes: Uint8Array): { ok: boolean; error: unknown; logs: string[] } {
    const svm = new LiteSVM().withSigverify(false).withBlockhashCheck(false)
    svm.warpToSlot(BigInt(this.slot))
    const clock = svm.getClock()
    clock.slot = BigInt(this.slot)
    clock.unixTimestamp = BigInt(Math.floor(this.time))
    svm.setClock(clock)
    for (const [address, a] of [...this.accounts].sort(([, x], [, y]) => (x.data[0] === 3 ? 0 : 1) - (y.data[0] === 3 ? 0 : 1))) {
      if (a.owner === LOADER_V2) svm.addProgram(address as any, a.data)
      else svm.setAccount({ address: address as any, lamports: 10n ** 12n as any, data: new Uint8Array(a.data), programAddress: a.owner as any, executable: a.executable ?? false, space: BigInt(a.data.length) })
    }
    const r = svm.sendTransaction(getTransactionDecoder().decode(bytes) as any)
    const failed = r instanceof FailedTransactionMetadata
    const meta = failed ? r.meta() : r
    const m = failed ? /err: InstructionError\((\d+), Custom\((\d+)\)\)/.exec(r.toString()) : null
    return { ok: !failed, error: failed ? (m ? { InstructionError: [Number(m[1]), { Custom: Number(m[2]) }] } : r.toString()) : null, logs: meta.logs() }
  }

  override answer(method: string, p: any[]): unknown {
    if (method === 'getLatestBlockhash') return { context: { slot: this.slot }, value: { blockhash: base58encode(new Uint8Array(32).fill(7)), lastValidBlockHeight: this.slot + 150 } }
    if (method === 'simulateTransaction') {
      const r = this.run(new Uint8Array(Buffer.from(p[0], 'base64')))
      return { context: { slot: this.slot }, value: { err: r.error, logs: r.logs } }
    }
    return super.answer(method, p)
  }

  /** A node other programs can talk to. */
  async listen(): Promise<{ url: string; close(): void }> {
    const server = createServer(async (req, res) => {
      const parts: Buffer[] = []
      for await (const c of req) parts.push(c as Buffer)
      const head = { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
      if (req.method === 'OPTIONS') return void res.writeHead(204, head).end()
      const { id, method, params } = JSON.parse(Buffer.concat(parts).toString())
      this.asked[method] = (this.asked[method] ?? 0) + 1
      let body: object
      try {
        body = { result: this.answer(method, params ?? []) }
      } catch (e) {
        body = { error: { code: -32601, message: (e as Error).message } }
      }
      res.writeHead(200, head).end(JSON.stringify({ jsonrpc: '2.0', id, ...body }))
    })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.close(), server.closeAllConnections()) }
  }
}

let nonce = 0
/** A transaction that calls each app once, not signed. */
export function callApps(apps: string[], options: { version?: 'legacy' | 0 | 1; text?: string; payer?: string } = {}): ParsedTransaction {
  const version = options.version ?? 0
  const data = new TextEncoder().encode(options.text ?? 'hello')
  return {
    version, signatures: [new Uint8Array(64)], signerCount: 1, readonlySigners: 0, readonlyOthers: apps.length, accounts: [options.payer ?? USER, ...apps], blockhash: base58encode(concat(u32le(++nonce), u64le(1n), new Uint8Array(20).fill(5))),
    instructions: apps.map((_, i) => ({ program: i + 1, accounts: [], data })), lookups: [], config: version === 1 ? { computeUnitLimit: 400_000, loadedDataLimit: 60_000_000 } : {},
  }
}
export { addressBytes, UPGRADEABLE_LOADER }
