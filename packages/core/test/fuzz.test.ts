import { AddressLookupTableAccount, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { describe, expect, test } from 'vitest'
import { hasLocks, LIGHTHOUSE, lockTransaction, parseTransaction, programDataAddress, programDataCheck } from '../src/index.js'

/*
 * Random transactions, made and read back by another library. The lock may add checks and raise the limits. Everything else
 * the user signs has to be exactly what the app asked for.
 */
let seed = 42
const rnd = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 9) % n
const key = () => new PublicKey(Uint8Array.from({ length: 32 }, () => rnd(256)))
const BUDGET = new PublicKey('ComputeBudget111111111111111111111111111111')

function random() {
  const payer = key()
  const pool = Array.from({ length: 4 + rnd(14) }, () => ({ pubkey: key(), isSigner: rnd(8) === 0, isWritable: rnd(2) === 0 }))
  const table = new AddressLookupTableAccount({ key: key(), state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: pool.filter(p => !p.isSigner && rnd(2) === 0).map(p => p.pubkey) } })
  const programs = Array.from({ length: 1 + rnd(3) }, key)
  const steps = Array.from({ length: 1 + rnd(5) }, () => new TransactionInstruction({ programId: programs[rnd(programs.length)]!, keys: Array.from({ length: rnd(9) }, () => pool[rnd(pool.length)]!), data: Buffer.from(Array.from({ length: rnd(40) }, () => rnd(256))) }))
  if (rnd(2)) steps.splice(rnd(steps.length + 1), 0, new TransactionInstruction({ programId: BUDGET, keys: [], data: Buffer.from([2, 64, 13, 3, 0]) }))
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: key().toBase58(), instructions: steps })
  const legacy = rnd(2) === 0
  const tx = new VersionedTransaction(legacy ? message.compileToLegacyMessage() : message.compileToV0Message(table.state.addresses.length ? [table] : []))
  return { tx, table, programs }
}

/** Every instruction with the address and the rights of every account, as the other library understands it. */
function read(bytes: Uint8Array, table: AddressLookupTableAccount) {
  const m = VersionedTransaction.deserialize(bytes).message
  const keys = m.getAccountKeys({ addressLookupTableAccounts: [table] })
  return {
    payer: keys.get(0)!.toBase58(), blockhash: m.recentBlockhash, signers: m.header.numRequiredSignatures,
    steps: m.compiledInstructions.map(i => ({
      program: keys.get(i.programIdIndex)!.toBase58(),
      accounts: i.accountKeyIndexes.map(a => `${keys.get(a)!.toBase58()} ${m.isAccountSigner(a)} ${m.isAccountWritable(a)}`),
      data: Buffer.from(i.data).toString('hex'),
    })),
  }
}

describe('what the lock changes', () => {
  test('2000 random transactions: only checks are added, at the end, and only limits grow', () => {
    let locked = 0
    let full = 0
    for (let n = 0; n < 2000; n++) {
      const { tx, table, programs } = random()
      let raw: Uint8Array
      try {
        raw = tx.serialize()
      } catch {
        continue // too large before the lock
      }
      if (raw.length > 1232) continue
      const locks = programs.map((p, i) => ({ program: p.toBase58(), slot: 1000 + i, authority: i % 2 ? key().toBase58() : null }))
      const r = lockTransaction(raw, locks, { tables: { [table.key.toBase58()]: table.state.addresses.map(a => a.toBase58()) } })
      if (!r.ok) {
        expect(['too-big', 'too-many']).toContain(r.code)
        full++
        continue
      }
      locked++
      const before = read(raw, table)
      const after = read(r.transaction, table)
      expect([after.payer, after.blockhash, after.signers]).toEqual([before.payer, before.blockhash, before.signers])
      before.steps.forEach((s, i) => {
        const t = after.steps[i]!
        if (s.program === BUDGET.toBase58()) {
          expect(Buffer.from(t.data, 'hex').readUInt32LE(1)).toBeGreaterThanOrEqual(Buffer.from(s.data, 'hex').readUInt32LE(1))
          expect({ ...t, data: '' }).toEqual({ ...s, data: '' })
        } else expect(t).toEqual(s)
      })
      const added = after.steps.slice(before.steps.length)
      expect(added.length).toBe(locks.length)
      added.forEach((s, i) => {
        expect(s.program).toBe(LIGHTHOUSE)
        expect(s.accounts).toEqual([`${programDataAddress(locks[i]!.program)} false false`])
      })
      expect(hasLocks(r.transaction, locks)).toBe(true)
      expect(r.transaction.length).toBeLessThanOrEqual(1232)
    }
    expect(locked).toBeGreaterThan(1000)
    expect(full).toBeGreaterThan(0)
  }, 60_000)

  test('damaged bytes are refused or read, never something else', () => {
    for (let n = 0; n < 3000; n++) {
      const { tx } = random()
      let raw: Uint8Array
      try { raw = tx.serialize() } catch { continue }
      const bad = rnd(4) ? new Uint8Array(raw) : raw.slice(0, rnd(raw.length))
      for (let k = 0; k <= rnd(4) && bad.length; k++) bad[rnd(bad.length)] = rnd(256)
      const r = lockTransaction(bad, [{ program: key().toBase58(), slot: 5 }])
      if (r.ok) expect(() => parseTransaction(r.transaction)).not.toThrow()
    }
  }, 60_000)

  test('a check on an account that only a lookup table names does not count', () => {
    const app = key()
    const check = programDataCheck({ slot: 77 })
    // the site says, together with a lying node, that place 0 of the table is the app's code account
    const table = new AddressLookupTableAccount({ key: key(), state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: [new PublicKey(programDataAddress(app.toBase58()))] } })
    const message = new TransactionMessage({
      payerKey: key(), recentBlockhash: key().toBase58(),
      instructions: [new TransactionInstruction({ programId: app, keys: [], data: Buffer.from([1]) }), new TransactionInstruction({ programId: new PublicKey(LIGHTHOUSE), keys: [{ pubkey: table.state.addresses[0]!, isSigner: false, isWritable: false }], data: Buffer.from(check) })],
    }).compileToV0Message([table])
    const raw = new VersionedTransaction(message).serialize()
    const tables = { [table.key.toBase58()]: table.state.addresses.map(a => a.toBase58()) }
    expect(hasLocks(raw, [{ program: app.toBase58(), slot: 77 }], { tables })).toBe(false)
    const r = lockTransaction(raw, [{ program: app.toBase58(), slot: 77 }], { tables })
    expect(r.ok && r.addedBytes > 0).toBe(true)
  })
})
