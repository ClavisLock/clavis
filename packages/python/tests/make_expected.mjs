// Writes expected.json: what the JavaScript lock makes of the same inputs. Run it after a change to packages/core.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { base58encode, fromBase64, lockTransaction, makeApproval, parseTransaction, programDataAddress, serializeTransaction, spanHash, toBase64, toHex, writeLockFile } from '../../core/dist/index.js'

const real = JSON.parse(readFileSync(new URL('../../core/test/fixtures/transactions.json', import.meta.url), 'utf8'))
const key = 'So11111111111111111111111111111111111111112'
const out = []
real.forEach(({ tx }, n) => {
  const p = parseTransaction(fromBase64(tx))
  const signed = n % 10 === 0
  if (!signed) for (const s of p.signatures) s.fill(0)
  const raw = serializeTransaction(p)
  const apps = [...new Set(p.instructions.map(i => p.accounts[i.program]))].slice(0, 1 + (n % 3))
  const locks = apps.map((program, i) => ({ program, slot: 400_000_000 + n, ...(i === 1 ? { authority: n % 2 ? key : null } : {}), ...(n % 5 === 1 ? { notBeforeSlot: 400_000_100 + n } : {}), ...(n % 7 === 1 ? { notAfter: 1_900_000_000 } : {}), ...(n % 2 ? { size: 500_000 } : {}) }))
  const r = lockTransaction(raw, locks)
  out.push({ tx: toBase64(raw), locks, ...(r.ok ? { sha256: createHash('sha256').update(r.transaction).digest('hex'), size: r.size } : { code: r.code, ...(r.code === 'too-big' ? { missing: r.missingBytes } : {}) }) })
})
const programs = real.flatMap(({ tx }) => parseTransaction(fromBase64(tx)).accounts).slice(0, 150)
const approvals = [
  makeApproval({ program: key, slot: 5, codeHash: 'ab'.repeat(32), authority: null }, { now: 1000, name: 'Größe "x"', rule: { code: 'wait', key: true, waitSeconds: 86_400 } }),
  makeApproval({ program: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', slot: 7, codeHash: 'cd'.repeat(32), authority: key }, { now: 1001, expiresAt: 2000 }),
]
// settings: the same accounts and values, in the transaction itself and behind a lookup table
const bytesOf = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) % 256)
const withSettings = []
real.forEach(({ tx }, n) => {
  const p = parseTransaction(fromBase64(tx))
  for (const s of p.signatures) s.fill(0)
  const raw = serializeTransaction(p)
  const tables = Object.fromEntries(p.lookups.map((l, t) => [l.table, Array.from({ length: 256 }, (_, i) => base58encode(Uint8Array.from({ length: 32 }, (_, k) => (i * 3 + k * 5 + t * 11 + 1) % 256)))]))
  const behind = p.lookups.flatMap(l => [...l.writable.slice(0, 1), ...l.readonly.slice(-1)].map(i => tables[l.table][i]))
  const own = p.accounts.slice(-1)
  const program = p.accounts[p.instructions[0].program]
  const settings = [...new Set(n % 2 ? [...behind, ...own] : [...own, ...behind])].map((account, i) => ({ account, spans: i % 3 === 0 ? [[8, 2]] : i % 3 === 1 ? [[9, 40], [300, 4000 - n]] : [[8, 1], [130, 200], [20_000, 8]] }))
  const lock = { program, slot: 400_000_000 + n, settings: settings.map(s => ({ account: s.account, spans: s.spans.map(([at, len]) => ({ at, data: bytesOf(len, n) })) })) }
  const r = lockTransaction(raw, [lock], { tables })
  withSettings.push({ tx: toBase64(raw), program, slot: lock.slot, tables, settings, seed: n, ...(r.ok ? { sha256: createHash('sha256').update(r.transaction).digest('hex'), size: r.size } : { code: r.code, ...(r.code === 'too-big' ? { missing: r.missingBytes } : {}) }) })
})
const type = { name: 'AmmConfig', tag: '0102030405060708', spans: [[8, 42], [58, 32]], fields: [{ name: 'trade_fee_bps', kind: 'fee', at: 8, type: 'u64' }, { name: 'paused', kind: 'switch', at: 16, type: 'bool' }, { name: 'admin', kind: 'admin', at: 18, type: 'pubkey' }, { name: 'price_feed', kind: 'price', at: 58, type: 'pubkey' }] }
approvals.push(makeApproval({ program: 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95', slot: 9, codeHash: 'ef'.repeat(32), authority: null }, { now: 1002, settings: { types: [type], accounts: [{ address: key, type: 0, data: toBase64(bytesOf(74, 3)) }] } }))
const hashes = [0, 1, 135, 136, 137, 272, 4096].map(n => [n, toHex(spanHash(bytesOf(n, 1)))])
writeFileSync(new URL('./expected.json', import.meta.url), JSON.stringify({ transactions: out, addresses: programs.map(p => [p, programDataAddress(p)]), withSettings, hashes, lockFile: writeLockFile({ apps: approvals }) }))
console.log(`${out.length} transactions, ${out.filter(o => o.sha256).length} locked, ${withSettings.filter(o => o.sha256).length} with settings, ${programs.length} addresses`)
