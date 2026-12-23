// Writes expected.json: what the JavaScript lock makes of the same inputs. Run it after a change to packages/core.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fromBase64, lockTransaction, makeApproval, parseTransaction, programDataAddress, serializeTransaction, toBase64, writeLockFile } from '../../core/dist/index.js'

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
writeFileSync(new URL('./expected.json', import.meta.url), JSON.stringify({ transactions: out, addresses: programs.map(p => [p, programDataAddress(p)]), lockFile: writeLockFile({ apps: approvals }) }))
console.log(`${out.length} transactions, ${out.filter(o => o.sha256).length} locked, ${programs.length} addresses`)
