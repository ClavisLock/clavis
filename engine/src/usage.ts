import { gunzipSync, gzipSync } from 'node:zlib'
import type { NodeTransaction } from './chain/loader-tx.ts'
import { NodeError, type SolanaNode } from './chain/node.ts'
import { type Db, now } from './db.ts'

const PER_APP = 24
/** What a node says when a slot has no block. */
const NO_BLOCK = new Set([-32007, -32009])

interface Block {
  blockTime: number | null
  transactions: (NodeTransaction & { version: 'legacy' | number })[]
}

/** Which apps were called in this transaction, and which app called which, from Solana's own log lines. */
export function callsIn(logs: string[]): { apps: Set<string>; pairs: Set<string> } {
  const apps = new Set<string>()
  const pairs = new Set<string>()
  const stack: string[] = []
  for (const l of logs) {
    const m = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) invoke \[(\d+)\]$/.exec(l)
    if (!m) continue
    const depth = Number(m[2])
    stack.length = Math.max(0, depth - 1)
    const parent = stack[depth - 2]
    stack[depth - 1] = m[1]!
    apps.add(m[1]!)
    if (parent && parent !== m[1]) pairs.add(`${parent} ${m[1]}`)
  }
  return { apps, pairs }
}

/** Reads one recent block and learns from it: which apps people use, which apps rely on which, and a few transactions to test with. */
export async function sampleBlock(db: Db, node: SolanaNode, slot: number): Promise<{ transactions: number; apps: string[] }> {
  for (let back = 0; ; back++) {
    try {
      const block = await node.call<Block>('getBlock', [slot - back, { encoding: 'json', transactionDetails: 'full', maxSupportedTransactionVersion: 1, rewards: false, commitment: 'confirmed' }], 1)
      return takeBlock(db, slot - back, block)
    } catch (e) {
      // some slots have no block, because nobody made one. The one before is as good.
      if (back === 4 || !(e instanceof NodeError) || !NO_BLOCK.has(e.code ?? 0)) throw e
    }
  }
}

export function takeBlock(db: Db, slot: number, block: Block): { transactions: number; apps: string[] } {
  const calls = new Map<string, number>()
  const pairs = new Map<string, number>()
  const samples: [string, NodeTransaction][] = []
  const perApp = new Map<string, number>()
  const isApp = db.prepare('select 1 from programs where program = ?')
  for (const t of block.transactions) {
    if (t.meta.err || !t.meta.logMessages) continue
    const c = callsIn(t.meta.logMessages)
    for (const a of c.apps) {
      calls.set(a, (calls.get(a) ?? 0) + 1)
      const n = perApp.get(a) ?? 0
      if (n < 3 && t.transaction.signatures.length <= 3) {
        perApp.set(a, n + 1)
        samples.push([a, t])
      }
    }
    for (const p of c.pairs) pairs.set(p, (pairs.get(p) ?? 0) + 1)
  }
  const at = block.blockTime ?? now()
  const apps: string[] = []
  db.transaction(() => {
    const use = db.prepare('update programs set used = used + ?, used_at = ? where program = ?')
    for (const [a, n] of calls) if (use.run(n, at, a).changes) apps.push(a)
    const rely = db.prepare('insert into relies (parent, child, seen, last_at) values (?, ?, ?, ?) on conflict (parent, child) do update set seen = seen + excluded.seen, last_at = excluded.last_at')
    for (const [p, n] of pairs) {
      const [parent, child] = p.split(' ') as [string, string]
      if (isApp.get(parent)) rely.run(parent, child, n, at)
    }
    const keep = db.prepare('insert or ignore into samples (program, signature, slot, tx) values (?, ?, ?, ?)')
    const cut = db.prepare('delete from samples where program = ? and signature not in (select signature from samples where program = ? order by slot desc limit ?)')
    for (const [a, t] of samples) {
      if (!isApp.get(a)) continue
      const small = { ...t, slot, blockTime: at, meta: { ...t.meta, logMessages: null } }
      keep.run(a, t.transaction.signatures[0], slot, gzipSync(JSON.stringify(small)))
      cut.run(a, a, PER_APP)
    }
  })()
  return { transactions: block.transactions.length, apps }
}

export function samplesOf(db: Db, program: string, limit = 12): NodeTransaction[] {
  const rows = db.prepare('select tx from samples where program = ? order by slot desc limit ?').all(program, limit) as { tx: Buffer }[]
  return rows.map(r => JSON.parse(gunzipSync(r.tx).toString()) as NodeTransaction)
}
