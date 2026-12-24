import { deserialize, serialize } from 'node:v8'
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { fromBase64, LOADER_V1, LOADER_V2, parseLoaderAccount, PROGRAM_DATA_HEADER, programDataAddress, UPGRADEABLE_LOADER } from '@clavis/core'
import { keysOf, type NodeTransaction } from './chain/loader-tx.ts'
import type { SolanaNode } from './chain/node.ts'
import { type Db, now } from './db.ts'
import type { Lab } from './program/lab.ts'
import type { AccountCopy, NoRun, Outcome } from './program/replay.ts'
import type { CodeStore } from './store.ts'

type RawAccount = { data: [string, string]; owner: string; executable: boolean; lamports: number } | null

/** A transaction and everything it needs to run: accounts, and which code every app in it had. */
export interface Snapshot {
  tx: NodeTransaction
  accounts: AccountCopy[]
  codes: { program: string; hash: string }[]
  slot: number
  time: number
}
/** Larger ones are not kept. Nearly all are far below. */
const MOST = 8_000_000

interface Codes {
  hashAt(program: string, slot: number): string | null
  readAccount(address: string, priority: number): Promise<{ owner: string; data: Uint8Array } | null>
}

/** Runs real transactions on two versions of an app. Every outcome is kept, and the same code with the same transaction never runs again. */
export class Trials {
  constructor(private readonly db: Db, private readonly node: SolanaNode, private readonly store: CodeStore, private readonly lab: Lab, private readonly codes: Codes) {}

  known(program: string, from: string, to: string, signature: string): Outcome | null {
    const r = this.db.prepare('select body from runs where program = ? and from_hash = ? and to_hash = ? and signature = ?').get(program, from, to, signature) as { body: string } | undefined
    return r ? (JSON.parse(r.body) as Outcome) : null
  }

  /** `at` is only given when the transaction was kept together with its accounts, or has to be read now. */
  async one(program: string, from: string, to: string, tx: NodeTransaction): Promise<Outcome> {
    const signature = tx.transaction.signatures[0]!
    const done = this.known(program, from, to, signature)
    if (done) return done
    const shot = this.kept(signature) ?? (await this.gather(tx))
    let out: Outcome
    if (typeof shot === 'string') out = { result: null, why: shot, error: null }
    else if (!this.store.has(from) || !this.store.has(to) || shot.codes.some(c => c.program !== program && !this.store.has(c.hash))) return { result: null, why: 'accounts', error: null }
    else {
      const codes = shot.codes.filter(c => c.program !== program).map(c => ({ program: c.program, path: this.store.path(c.hash) }))
      out = await this.lab.replay({ from: this.store.path(from), to: this.store.path(to), input: { program, tx: shot.tx, accounts: shot.accounts, codes, slot: shot.slot, time: shot.time } }).catch(e => {
        if ((e as Error).message === 'closed') throw e
        return { result: null, why: 'refused' as NoRun, error: null }
      })
    }
    this.db.prepare('insert or replace into runs (program, from_hash, to_hash, signature, body, made_at) values (?, ?, ?, ?, ?, ?)').run(program, from, to, signature, JSON.stringify(out), now())
    return out
  }

  kept(signature: string): Snapshot | null {
    const r = this.db.prepare('select body from captures where signature = ?').get(signature) as { body: Buffer } | undefined
    return r ? (deserialize(zstdDecompressSync(r.body, { maxOutputLength: 4 * MOST })) as Snapshot) : null
  }

  /** Keeps a transaction with its accounts as they are now, so that it can still be tried when new code comes days later. */
  async keep(tx: NodeTransaction): Promise<NoRun | null> {
    const signature = tx.transaction.signatures[0]!
    if (this.db.prepare('select 1 from captures where signature = ?').get(signature)) return null
    const shot = await this.gather(tx)
    if (typeof shot === 'string') return shot
    if (shot.accounts.reduce((n, a) => n + a.data.length, 0) > MOST) return 'large'
    const body = zstdCompressSync(serialize(shot))
    this.db.transaction(() => {
      this.db.prepare('insert or ignore into captures (signature, slot, time, body, made_at) values (?, ?, ?, ?, ?)').run(signature, tx.slot, tx.blockTime ?? now(), body, now())
      const put = this.db.prepare('insert or ignore into capture_codes (signature, program, hash) values (?, ?, ?)')
      for (const c of shot.codes) put.run(signature, c.program, c.hash)
    })()
    return null
  }

  /** Loads the accounts and the code of every app that one transaction needs. */
  async gather(tx: NodeTransaction): Promise<Snapshot | NoRun> {
    const keys = [...new Set(keysOf(tx))]
    if (keys.length > 100) return 'large'
    const r = await this.node.call<{ context: { slot: number }; value: RawAccount[] }>('getMultipleAccounts', [keys, { encoding: 'base64', commitment: 'confirmed' }], 2)
    const accounts: AccountCopy[] = []
    const codes: Snapshot['codes'] = []
    // accounts the transaction made itself were not there before it, so they are not there when it runs again
    const all = keysOf(tx)
    const made = new Set(all.filter((_, i) => tx.meta.preBalances?.[i] === 0))
    for (const [i, address] of keys.entries()) {
      const a = r.value[i]
      if (!a || (made.has(address) && !a.executable && !a.owner.startsWith('Sysvar'))) continue
      const data = fromBase64(a.data[0])
      accounts.push({ address, lamports: BigInt(a.lamports), owner: a.owner, executable: a.executable, data: a.executable ? new Uint8Array() : data })
      if (!a.executable) continue
      if (a.owner === LOADER_V2 || a.owner === LOADER_V1) codes.push({ program: address, hash: this.store.put(data).hash })
      else if (a.owner === UPGRADEABLE_LOADER) {
        const own = this.db.prepare('select slot from programs where program = ?').get(address) as { slot: number } | undefined
        const saved = own && this.codes.hashAt(address, own.slot)
        if (saved && this.store.has(saved)) codes.push({ program: address, hash: saved })
        else {
          const pd = await this.codes.readAccount(programDataAddress(address), 2)
          if (!pd) return 'accounts'
          const code = pd.data.subarray(PROGRAM_DATA_HEADER)
          const head = parseLoaderAccount(pd.data.subarray(0, PROGRAM_DATA_HEADER))
          codes.push({ program: address, hash: own && head?.kind === 'programData' ? this.store.addVersion(address, head.slot, code, 'chain') : this.store.put(new Uint8Array(code)).hash })
        }
      }
    }
    return { tx, accounts, codes, slot: r.context.slot, time: now() }
  }
}

/** What a person reads when a transaction could not be tried. */
export const WHY: Record<NoRun, string> = {
  large: 'It uses more accounts than can be loaded at once.',
  'not-called': 'It does not call this app in a way that can be run on its own.',
  price: 'The price moved past the limit that was set in it, so it does not run any more, not even on the code that is live.',
  time: 'It was only valid for a short time, and that time is over.',
  accounts: 'Some accounts it needs are gone or were changed since.',
  flash: 'It is part of a flash loan, which only works in the moment it was made.',
  changing: 'It gives another result every time it runs, so the two versions cannot be compared.',
  refused: 'It does not run any more on the code that is live, so there is nothing to compare.',
}
