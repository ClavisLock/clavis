// Runs the lock against real mainnet transactions by simulation. Nothing is signed and nothing is sent.
// Run with: node scripts/mainnet-simulation.mjs [how many per app]
import * as C from '@clavis/core'
const want = Number(process.argv[2] ?? 6)
const rpc = new C.Rpc(process.env.CLAVIS_RPC ?? 'https://api.mainnet-beta.solana.com', { minGapMs: 140, retries: 6 })
const APPS = {
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: 'Jupiter', '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'Pump.fun', pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: 'PumpSwap',
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: 'Raydium CLMM', whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'Orca', LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: 'Meteora DLMM', KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD: 'Kamino',
}
const states = await C.readStates(rpc, Object.keys(APPS))
const slotMs = await C.measureSlotMs(rpc)
const ref = { program: '', codeHash: '0'.repeat(64) }
const simulate = async bytes => (await rpc.call('simulateTransaction', [C.toBase64(bytes), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }])).value
const rows = {}
const total = { runs: 0, right: 0, aged: 0, inner: 0, stops: {}, tooBig: 0, v1: 0, v1Right: 0, v1Wrong: 0, compute: [], bytes: [], versions: {}, odd: [] }
const got = Object.fromEntries(Object.keys(APPS).map(a => [a, 0]))
for (let round = 0; round < 14 && Object.values(got).some(n => n < want); round++) {
  const slot = await rpc.call('getSlot', [{ commitment: 'confirmed' }])
  let block
  try { block = await rpc.call('getBlock', [slot - 1, { encoding: 'base64', transactionDetails: 'full', maxSupportedTransactionVersion: 1, rewards: false, commitment: 'confirmed' }]) } catch { continue }
  for (const t of block.transactions) {
    if (t.meta.err) continue
    const app = Object.keys(APPS).find(a => got[a] < want && t.meta.logMessages?.some(l => l.startsWith(`Program ${a} invoke`)))
    if (!app) continue
    try {
      const tx = C.parseTransaction(C.fromBase64(t.transaction[0]))
      tx.signatures = tx.signatures.map(() => new Uint8Array(64)) // for simulation only
      const tables = await C.loadTables(rpc, tx)
      const base = await simulate(C.serializeTransaction(tx))
      if (base.err) continue
      const st = states.get(app)
      const approve = (o = {}, more = {}) => C.makeApproval({ ...ref, program: app, slot: st.slot, authority: st.authority, ...o }, more)
      const run = async (...locks) => { const r = C.lockTransaction(tx, locks, { tables }); return r.ok ? { ...r, sim: await simulate(r.transaction) } : r }
      const right = await run(C.lockFor(approve(), st))
      if (!right.ok) {
        total.tooBig++
        const v1 = C.convertToV1(tx, tables)
        if (v1) {
          const r = C.lockTransaction(v1, [C.lockFor(approve(), st)], { tables })
          const w = C.lockTransaction(v1, [C.lockFor(approve({ slot: st.slot - 1 }), st)], { tables })
          if (r.ok && w.ok) { total.v1++; const s = await simulate(r.transaction); if (!s.err) total.v1Right++; else total.odd.push(['v1', APPS[app], JSON.stringify(s.err)]); if ((await simulate(w.transaction)).err?.InstructionError?.[1]?.Custom === 6001) total.v1Wrong++ }
        }
        continue
      }
      got[app]++
      total.runs++
      total.versions[tx.version] = (total.versions[tx.version] ?? 0) + 1
      total.bytes.push(right.addedBytes)
      if (!right.sim.err) { total.right++; total.compute.push(right.sim.unitsConsumed - base.unitsConsumed) } else total.odd.push([APPS[app], 'right', JSON.stringify(right.sim.err)])
      // A longer check can be too long for the transaction. The lock says so before anything is signed, which is not the same as letting it through.
      const count = (name, r) => {
        const n = (total.stops[name] ??= { stopped: 0, didNotFit: 0, otherError: 0, letThrough: 0 })
        if (!r.ok) n.didNotFit++
        else if (stopped(r)) n.stopped++
        else if (r.sim.err) { n.otherError++; total.odd.push([APPS[app], name, JSON.stringify(r.sim.err)]) }
        else { n.letThrough++; total.odd.push([APPS[app], name, 'LET THROUGH']) }
      }
      const stopped = r => r.ok && r.sim.err && C.readStop(r.sim.err, C.parseTransaction(r.transaction), []) !== null
      count('changed code', await run(C.lockFor(approve({ slot: st.slot - 1 }), st)))
      count('moved key', await run(C.lockFor(approve({ authority: C.LIGHTHOUSE }, { rule: { code: 'exact', key: true } }), st)))
      count('after its time limit', await run(C.lockFor(approve({}, { expiresAt: 1_700_000_000, now: 1 }), st)))
      // only code that really is younger than the longest wait can be tested here
      const older = approve({ slot: st.slot - 1 }, { rule: { code: 'wait', key: false, waitSeconds: 90 * 86400 } })
      if (slot - st.slot < C.slotsForWait(90 * 86400) / 2) count('younger than the wait', await run(C.lockFor(older, st, slotMs)))
      const age = slot - st.slot > C.slotsForWait(3600)
      if (age && !(await run(C.lockFor(approve({ slot: st.slot - 1 }, { rule: { code: 'wait', key: false, waitSeconds: 3600 } }), st, slotMs))).sim?.err) total.aged++
      const report = await C.checkTransaction(rpc, tx, [approve()], { slotMs })
      const others = report.apps.filter(a => a.kind === 'upgradeable' && !a.approval && a.state?.slot).slice(0, 2)
      if (others.length) {
        const all = [approve(), ...others.map(o => C.makeApproval({ ...ref, program: o.program, slot: o.state.slot, authority: o.state.authority }))]
        const a = await run(...all.map(x => C.lockFor(x)))
        if (a.ok) {
          total.inner++
          if (a.sim.err) total.odd.push([APPS[app], 'inner', JSON.stringify(a.sim.err)])
          const bad = await run(...all.map((x, i) => C.lockFor(i === all.length - 1 ? { ...x, slot: x.slot - 1 } : x)))
          count('changed app behind the app', bad)
        }
      }
    } catch (e) { total.odd.push([APPS[app], 'error', String(e.message).slice(0, 120)]) }
  }
}
const med = a => a.sort((x, y) => x - y)[a.length >> 1]
console.log(JSON.stringify({ perApp: Object.fromEntries(Object.entries(got).map(([a, n]) => [APPS[a], n])), slotMs, ...total, compute: { median: med(total.compute), max: Math.max(...total.compute) }, bytes: { median: med(total.bytes), max: Math.max(...total.bytes) } }, null, 1))
