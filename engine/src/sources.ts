import { addressBytes, base58encode, cleanText, findProgramAddress, fromBase64, Reader, sha256, view } from '@clavis/core'
import { createHash } from 'node:crypto'
import type { SolanaNode } from './chain/node.ts'
import { type Db, now } from './db.ts'
import { type IdlSummary, readIdl } from './program/findings.ts'

export const VERIFY_PROGRAM = 'verifycLy8mB96wd9wqq3WDXQwM4oU6r42Th37Db9fC'
export const METADATA_PROGRAM = 'ProgM6JCCvbYkfKqJYHePx4xxSUSqJp7rh8Lyv7nk7S'

export interface BuildRecord {
  signer: string
  repo: string
  commit: string
  /** Deploy slot the record was made for, 0 when unknown. */
  slot: number
}

export const cleanLink = (text: string): string | null => {
  try {
    const u = new URL(text.trim())
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null
    return u.href.slice(0, 300)
  } catch {
    return null
  }
}

/** Record of the verify program: which public source an app says it was built from. */
export function readBuildRecord(data: Uint8Array): { program: string; record: BuildRecord } | null {
  try {
    const r = new Reader(data)
    r.take(8)
    const text = () => new TextDecoder().decode(r.take(r.u32()))
    const program = base58encode(r.take(32))
    const signer = base58encode(r.take(32))
    text()
    const repo = cleanLink(text())
    const commit = cleanText(text(), 64)
    const args = r.u32()
    if (args > 200) return null
    for (let i = 0; i < args; i++) text()
    const slot = r.left >= 8 ? Number(r.u64()) : 0
    return repo ? { program, record: { signer, repo, commit, slot } } : null
  } catch {
    return null
  }
}

/** All build records on chain. A record counts more when the app's key holder signed it. */
export async function readAllRecords(db: Db, node: SolanaNode) {
  const rows = await node.call<{ account: { data: [string, string] } }[]>('getProgramAccounts', [VERIFY_PROGRAM, { encoding: 'base64' }], 1)
  const by = new Map<string, BuildRecord[]>()
  for (const r of rows) {
    const x = readBuildRecord(fromBase64(r.account.data[0]))
    if (x) by.set(x.program, [...(by.get(x.program) ?? []), x.record])
  }
  const put = db.prepare("insert into sources (program, kind, body, seen_at) values (?, 'build', ?, ?) on conflict (program, kind) do update set body = excluded.body, seen_at = excluded.seen_at")
  db.transaction(() => {
    for (const [program, records] of by) put.run(program, JSON.stringify(records.sort((a, b) => b.slot - a.slot).slice(0, 5)), now())
  })()
  return by.size
}

/** Address of the interface file older Anchor versions publish. */
export function anchorIdlAddress(program: string): string {
  const [base] = findProgramAddress([], program)
  const joined = new Uint8Array([...addressBytes(base), ...new TextEncoder().encode('anchor:idl'), ...addressBytes(program)])
  return base58encode(sha256(joined))
}

/** Address of an entry of the program metadata program, written by the app's own key holder. */
export function metadataAddress(program: string, seed: 'idl' | 'security'): string {
  const s = new Uint8Array(16)
  s.set(new TextEncoder().encode(seed))
  return findProgramAddress([addressBytes(program), s], METADATA_PROGRAM)[0]
}

export function readMetadata(data: Uint8Array): Uint8Array | null {
  // u8 type 2, program 32, authority 33 (optional), mutable, canonical, seed 16, encoding, compression, format, data source, u32 length
  if (data.length < 96 || data[0] !== 2) return null
  const compression = data[84]!
  const source = data[86]!
  const length = view(data).getUint32(87, true)
  if (source !== 0 || compression > 2 || length === 0 || 96 + length > data.length) return null
  return data.subarray(96, 96 + length)
}

/** The interface file as it is on chain, still packed. */
export async function packedInterface(node: SolanaNode, program: string, priority = 2): Promise<Uint8Array | null> {
  const [meta, anchor] = [metadataAddress(program, 'idl'), anchorIdlAddress(program)]
  const r = await node.call<{ value: ({ data: [string, string]; owner: string } | null)[] }>('getMultipleAccounts', [[meta, anchor], { encoding: 'base64' }], priority)
  let packed: Uint8Array | null = null
  const m = r.value[0]
  if (m?.owner === METADATA_PROGRAM) packed = readMetadata(fromBase64(m.data[0]))
  const a = r.value[1]
  if (!packed && a?.owner === program) {
    const d = fromBase64(a.data[0])
    if (d.length > 44) {
      const n = view(d).getUint32(40, true)
      if (n > 0 && 44 + n <= d.length) packed = d.subarray(44, 44 + n)
    }
  }
  return packed
}

export async function readInterface(db: Db, node: SolanaNode, program: string, slot: number, priority = 2): Promise<IdlSummary | null> {
  const packed = await packedInterface(node, program, priority)
  if (!packed) return null
  const idl = readIdl(packed)
  if (!idl) return null
  const body = JSON.stringify(idl)
  const hash = createHash('sha256').update(body).digest('hex')
  db.prepare('insert or ignore into idls (program, hash, body, seen_slot) values (?, ?, ?, ?)').run(program, hash, body, slot)
  return idl
}

/** The interface file that was on chain at a slot, as far as this engine has seen. */
export function savedInterface(db: Db, program: string, beforeSlot?: number): IdlSummary | null {
  const row = db.prepare('select body from idls where program = ? and seen_slot <= ? order by seen_slot desc limit 1').get(program, beforeSlot ?? Number.MAX_SAFE_INTEGER) as { body: string } | undefined
  return row ? (JSON.parse(row.body) as IdlSummary) : null
}

export interface Verification {
  repo: string
  commit: string
  /** SHA-256 of the code OtterSec found on chain when its rebuild from the public source gave the same file. */
  hash: string
  at: string
}

/** Asks OtterSec's public service whether a rebuild from public source gave the code on chain. */
export async function readVerification(db: Db, program: string, doFetch: typeof fetch = (...a) => fetch(...a)): Promise<Verification | null> {
  const r = await doFetch(`https://verify.osec.io/status-all/${program}`, { signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json' } })
  if (!r.ok) {
    if (r.status === 404) return null
    throw new Error(`verify service answered ${r.status}`)
  }
  const list = (await r.json()) as { is_verified?: boolean; on_chain_hash?: string; executable_hash?: string; repo_url?: string; commit?: string; last_verified_at?: string }[]
  const ok = Array.isArray(list) ? list.find(x => x?.is_verified === true && /^[0-9a-f]{64}$/.test(x.on_chain_hash ?? '') && x.on_chain_hash === x.executable_hash) : undefined
  const repo = ok && cleanLink(ok.repo_url ?? '')
  if (!ok || !repo) {
    db.prepare("delete from sources where program = ? and kind = 'verified'").run(program)
    return null
  }
  const out: Verification = { repo, commit: cleanText(String(ok.commit ?? ''), 64), hash: ok.on_chain_hash!, at: cleanText(String(ok.last_verified_at ?? ''), 30) }
  db.prepare("insert into sources (program, kind, body, seen_at) values (?, 'verified', ?, ?) on conflict (program, kind) do update set body = excluded.body, seen_at = excluded.seen_at").run(program, JSON.stringify(out), now())
  return out
}

export interface SourceInfo {
  /** Public source that was rebuilt and gave exactly the code that is live now. */
  verified: { repo: string; commit: string; at: string } | null
  /** Source named by the app's own key holder, not rebuilt for the code that is live now. */
  claimed: { repo: string; commit: string } | null
}

export function savedSource(db: Db, program: string, authority: string | null, hash: string | null): SourceInfo {
  const rows = db.prepare('select kind, body from sources where program = ?').all(program) as { kind: string; body: string }[]
  const v = rows.find(r => r.kind === 'verified')
  const b = rows.find(r => r.kind === 'build')
  const verified = v ? (JSON.parse(v.body) as Verification) : null
  const claimed = b ? (JSON.parse(b.body) as BuildRecord[]).find(r => r.signer === authority) : undefined
  return {
    verified: verified && hash && verified.hash === hash ? { repo: verified.repo, commit: verified.commit, at: verified.at } : null,
    claimed: claimed ? { repo: claimed.repo, commit: claimed.commit } : verified ? { repo: verified.repo, commit: verified.commit } : null,
  }
}
