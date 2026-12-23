// Collects real transactions of every version from recent blocks, for the parser tests. Reads only.
import { writeFileSync } from 'node:fs'
const RPC = process.env.CLAVIS_RPC ?? 'https://api.mainnet-beta.solana.com'
const call = async (method, params) => {
  for (let i = 0; i < 6; i++) {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    if (r.status === 429) { await new Promise(z => setTimeout(z, 2000 * (i + 1))); continue }
    const j = await r.json()
    if (j.error) throw new Error(JSON.stringify(j.error))
    return j.result
  }
}
const out = []
const count = { legacy: 0, 0: 0, 1: 0 }
let slot = await call('getSlot', [{ commitment: 'finalized' }])
for (let n = 0; n < 12 && Object.values(count).some(c => c < 40); n++, slot -= 7) {
  let block
  try { block = await call('getBlock', [slot, { encoding: 'base64', transactionDetails: 'full', maxSupportedTransactionVersion: 1, rewards: false }]) } catch { continue }
  for (const t of block.transactions) {
    const size = Buffer.from(t.transaction[0], 'base64').length
    if (t.meta.err || size < 300 || count[t.version] >= 40) continue
    count[t.version]++
    out.push({ version: t.version, tx: t.transaction[0] })
  }
  await new Promise(z => setTimeout(z, 1200))
}
console.log(count)
writeFileSync(new URL('../test/fixtures/transactions.json', import.meta.url), JSON.stringify(out))
