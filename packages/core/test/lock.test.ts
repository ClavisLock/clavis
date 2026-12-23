import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import {
  type Approval, compareApproval, convertToV1, EXACT, hashCode, hasLocks, LIGHTHOUSE, lockFor, type LockResult, lockTransaction, makeApproval, parseApproval, parseTransaction, programDataAddress, readChecks,
  serializeTransaction, slotsForWait,
} from '../src/index.js'
import { call, Chain, key, NEW, OLD, wire } from './chain.js'

const APP = key(21)
const APP2 = key(22)
const TEAM = key(31)
const OTHER = key(32)
const T = 1_800_000_000

const approve = (o: Partial<Parameters<typeof makeApproval>[0]> = {}, more: Parameters<typeof makeApproval>[1] = {}): Approval =>
  makeApproval({ program: APP, slot: 500_000, codeHash: hashCode(OLD), authority: TEAM, ...o }, { now: T, ...more })
const good = (r: LockResult) => {
  if (!r.ok) throw new Error(`lock refused: ${JSON.stringify(r)}`)
  return r
}
const setup = () => {
  const c = new Chain()
  c.deploy(APP, OLD, 500_000, TEAM)
  c.deploy(APP2, OLD, 600_000, TEAM)
  return c
}

for (const version of ['legacy', 0, 1] as const)
  describe(`version ${version}`, () => {
    test('approved code goes through, changed code stops, a new approval goes through again', () => {
      const c = setup()
      const lock = lockFor(approve())
      expect(c.run(wire(call([APP], { version }))).ok).toBe(true)
      const r = good(lockTransaction(wire(call([APP], { version })), [lock]))
      expect(r.locked).toEqual([APP])
      expect(r.addedBytes).toBe(version === 1 ? 82 : 81)
      const before = c.run(r.transaction)
      expect(before.ok, before.error).toBe(true)

      c.deploy(APP, NEW, 900_000, TEAM)
      const stopped = c.run(good(lockTransaction(wire(call([APP], { version })), [lock])).transaction)
      expect(stopped.ok).toBe(false)
      expect(stopped.error).toMatch(/6001/)
      expect(c.run(wire(call([APP], { version }))).ok).toBe(true)

      const again = lockFor(approve({ slot: 900_000, codeHash: hashCode(NEW) }))
      expect(c.run(good(lockTransaction(wire(call([APP], { version })), [again])).transaction).ok).toBe(true)
    })

    test('old code put back under a new deploy still stops', () => {
      const c = setup()
      c.deploy(APP, NEW, 900_000, TEAM)
      c.deploy(APP, OLD, 900_001, TEAM)
      expect(c.run(good(lockTransaction(wire(call([APP], { version })), [lockFor(approve())])).transaction).ok).toBe(false)
    })

    test('key rule', () => {
      const c = setup()
      const both = lockFor(approve({}, { rule: { code: 'exact', key: true } }))
      const only = lockFor(approve({}, { rule: { code: 'any', key: true } }))
      const run = (l: typeof both) => c.run(good(lockTransaction(wire(call([APP], { version })), [l])).transaction).ok
      expect([run(both), run(only)]).toEqual([true, true])
      c.deploy(APP, OLD, 500_000, OTHER)
      expect([run(both), run(only)]).toEqual([false, false])
      c.deploy(APP, NEW, 900_000, TEAM)
      expect([run(both), run(only)]).toEqual([false, true])
      c.deploy(APP, OLD, 500_000, null)
      expect([run(both), run(only)]).toEqual([false, false])
      const frozen = lockFor(approve({ authority: null }, { rule: { code: 'exact', key: true } }))
      expect(run(frozen)).toBe(true)
    })

    test('time limit', () => {
      const c = setup()
      const l = lockFor(approve({}, { expiresAt: T + 100 }))
      const run = () => c.run(good(lockTransaction(wire(call([APP], { version })), [l])).transaction).ok
      c.at(1_000_000, T + 100)
      expect(run()).toBe(true)
      c.at(1_000_001, T + 101)
      expect(run()).toBe(false)
    })

    test('waiting: new code passes only after it was live long enough, checked by the chain', () => {
      const c = setup()
      const a = approve({}, { rule: { code: 'wait', key: false, waitSeconds: 3600 } })
      const n = slotsForWait(3600)
      expect(n).toBe(18_000)
      const run = (state?: { slot: number }) => c.run(good(lockTransaction(wire(call([APP], { version })), [lockFor(a, state && { program: APP, slot: state.slot, authority: TEAM })])).transaction).ok
      expect(run()).toBe(true)
      expect(run({ slot: 500_000 })).toBe(true)
      c.deploy(APP, NEW, 1_000_000, TEAM)
      expect(run()).toBe(false)
      expect(run({ slot: 1_000_000 })).toBe(false)
      // a node that lies about the version, to make it look older
      expect(run({ slot: 700_000 })).toBe(false)
      c.at(1_000_000 + n - 1)
      expect(run({ slot: 1_000_000 })).toBe(false)
      c.at(1_000_000 + n)
      expect(run({ slot: 1_000_000 })).toBe(true)
    })

    test('several apps: one changed app stops the whole transaction', () => {
      const c = setup()
      const locks = [lockFor(approve()), lockFor(approve({ program: APP2, slot: 600_000 }))]
      const make = () => good(lockTransaction(wire(call([APP, APP2], { version })), locks))
      const r = make()
      expect(r.locked).toEqual([APP, APP2])
      expect(r.addedBytes).toBe(version === 1 ? 81 + 1 + 49 + 1 : 81 + 49)
      expect(c.run(r.transaction).ok).toBe(true)
      c.deploy(APP2, NEW, 900_000, TEAM)
      expect(c.run(make().transaction).ok).toBe(false)
    })

    test('a tight compute limit is raised so the lock itself never breaks the transaction', () => {
      const c = setup()
      const plain = c.run(wire(call([APP], { version, computeLimit: 200_000 })))
      const tight = plain.compute
      expect(c.run(wire(call([APP], { version, computeLimit: tight }))).ok).toBe(true)
      const locked = good(lockTransaction(wire(call([APP], { version, computeLimit: tight })), [lockFor(approve({}, { rule: { code: 'exact', key: true }, expiresAt: T + 9e6 }))]))
      const r = c.run(locked.transaction)
      expect(r.ok, r.error).toBe(true)
      expect(r.compute - tight).toBeLessThan(4_000)
    })
  })

describe('refusals', () => {
  test('already signed transactions are refused', () => {
    const tx = call([APP])
    tx.signatures[0]![5] = 1
    expect(lockTransaction(wire(tx), [lockFor(approve())])).toEqual({ ok: false, code: 'already-signed' })
  })
  test('a transaction that already holds the same checks is left as it is, also when signed', () => {
    const first = good(lockTransaction(wire(call([APP])), [lockFor(approve())]))
    const again = good(lockTransaction(first.transaction, [lockFor(approve())]))
    expect(again.addedBytes).toBe(0)
    expect(again.transaction).toEqual(first.transaction)
    const signed = parseTransaction(first.transaction)
    signed.signatures[0]![5] = 1
    expect(good(lockTransaction(wire(signed), [lockFor(approve())])).addedBytes).toBe(0)
    expect(hasLocks(wire(signed), [lockFor(approve())])).toBe(true)
    expect(hasLocks(wire(signed), [lockFor(approve({ slot: 7 }))])).toBe(false)
  })
  test('a check that looks like ours but asks for something else does not count', () => {
    const wrong = good(lockTransaction(wire(call([APP])), [lockFor(approve({ slot: 123 }))]))
    const r = good(lockTransaction(wrong.transaction, [lockFor(approve())]))
    expect(r.addedBytes).toBeGreaterThan(0)
    expect(readChecks(parseTransaction(r.transaction))).toEqual([
      { programData: programDataAddress(APP), check: { kind: 'programData', slot: 123 } },
      { programData: programDataAddress(APP), check: { kind: 'programData', slot: 500_000 } },
    ])
  })
  test('no room: says how many bytes are missing, and v1 has room', () => {
    const c = setup()
    const text = 'x'.repeat(980)
    const tx = call([APP], { version: 0, text })
    const size = wire(tx).length
    const r = lockTransaction(wire(tx), [lockFor(approve())])
    expect(r).toEqual({ ok: false, code: 'too-big', size: size + 81, sizeLimit: 1232, missingBytes: size + 81 - 1232 })
    const v1 = convertToV1(tx)!
    const moved = good(lockTransaction(v1, [lockFor(approve())]))
    const ran = c.run(moved.transaction)
    expect(ran.ok, ran.error).toBe(true)
    c.deploy(APP, NEW, 900_000, TEAM)
    expect(c.run(good(lockTransaction(convertToV1(call([APP], { text }))!, [lockFor(approve())])).transaction).ok).toBe(false)
  })
  test('unreadable bytes and empty lists', () => {
    expect(lockTransaction(new Uint8Array([1, 2, 3]), [lockFor(approve())])).toMatchObject({ ok: false, code: 'unreadable' })
    expect(lockTransaction(wire(call([APP])), [])).toEqual({ ok: false, code: 'nothing-to-lock' })
    expect(lockTransaction(wire(call([APP])), [{ program: 'nope', slot: 1 }])).toMatchObject({ ok: false, code: 'unreadable' })
  })
})

test('real transactions: only the checks are added, everything else stays the same', () => {
  const fixtures: { version: any; tx: string }[] = JSON.parse(readFileSync(new URL('./fixtures/transactions.json', import.meta.url), 'utf8'))
  let locked = 0
  for (const f of fixtures) {
    const before = parseTransaction(new Uint8Array(Buffer.from(f.tx, 'base64')))
    before.signatures = before.signatures.map(() => new Uint8Array(64))
    const target = before.accounts[before.instructions.at(-1)!.program]!
    const r = lockTransaction(serializeTransaction(before), [lockFor(approve({ program: target, slot: 77 }))])
    if (!r.ok) {
      expect(['too-big', 'too-many']).toContain(r.code)
      continue
    }
    locked++
    const after = parseTransaction(r.transaction)
    const names = (t: typeof before) => {
      const n = t.accounts.length
      return t.instructions.map(i => ({ program: t.accounts[i.program], accounts: i.accounts.map(a => (a < n ? t.accounts[a] : `table${a - n}`)), length: i.data.length }))
    }
    expect(names(after).slice(0, before.instructions.length)).toEqual(names(before))
    expect(after.instructions.length).toBe(before.instructions.length + 1)
    expect(after.accounts[after.instructions.at(-1)!.program]).toBe(LIGHTHOUSE)
    expect(after.signerCount).toBe(before.signerCount)
    expect(after.accounts.slice(0, before.accounts.length)).toEqual(before.accounts)
    expect(after.accounts.length - after.readonlyOthers).toBe(before.accounts.length - before.readonlyOthers)
    expect(after.lookups).toEqual(before.lookups)
    expect(after.blockhash).toBe(before.blockhash)
  }
  expect(locked).toBeGreaterThan(90)
})

describe('approvals', () => {
  const now = (slot: number | null, authority: string | null = TEAM) => ({ program: APP, slot, authority })
  const clock = { slot: 1_000_000, time: T }
  test('status in words a person can be told', () => {
    expect(compareApproval(approve(), now(500_000), clock)).toEqual({ status: 'same' })
    expect(compareApproval(approve(), now(900_000), clock)).toEqual({ status: 'changed', approvedSlot: 500_000, slot: 900_000 })
    expect(compareApproval(approve(), now(null), clock)).toEqual({ status: 'closed' })
    expect(compareApproval(approve({}, { expiresAt: T - 1 }), now(500_000), clock)).toEqual({ status: 'expired', at: T - 1 })
    expect(compareApproval(approve({}, { rule: { code: 'exact', key: true } }), now(500_000, OTHER), clock)).toEqual({ status: 'key-moved', approved: TEAM, now: OTHER })
    const wait = approve({}, { rule: { code: 'wait', key: false, waitSeconds: 3600 } })
    expect(compareApproval(wait, now(990_000), clock)).toEqual({ status: 'waiting', approvedSlot: 500_000, slot: 990_000, readyAtSlot: 1_008_000 })
    expect(compareApproval(wait, now(982_000), clock)).toEqual({ status: 'accepted', slot: 982_000 })
    // an older version than the approved one is never "newer code that waited"
    expect(compareApproval(wait, now(400_000), clock).status).toBe('changed')
    expect(() => compareApproval(approve(), { ...now(1), program: APP2 }, clock)).toThrow()
  })
  test('a slower or faster network never shortens the wait', () => {
    expect(slotsForWait(86400, 400)).toBe(432_000)
    expect(slotsForWait(86400, 217)).toBe(432_000)
    expect(slotsForWait(86400, 150)).toBe(576_000)
  })
  test('strict reading', () => {
    const a = approve()
    expect(parseApproval(JSON.parse(JSON.stringify(a)))).toEqual(a)
    for (const change of [
      { v: 2 }, { slot: '1' }, { slot: 0 }, { slot: 1.5 }, { program: 'x' }, { codeHash: 'AB' }, { authority: undefined }, { authority: '' }, { extra: 1 }, { rule: null }, { rule: { code: 'any', key: false } },
      { rule: { code: 'wait', key: false } }, { rule: { code: 'exact', key: false, waitSeconds: 60 } }, { rule: { code: 'exact', key: 'yes' } }, { expiresAt: -1 }, { name: 'x'.repeat(61) },
    ]) expect(() => parseApproval({ ...a, ...change }), JSON.stringify(change)).toThrow()
    expect(parseApproval({ ...a, name: 'Tarn\u202e\u0000 Swap\n' }).name).toBe('Tarn Swap')
    expect(EXACT).toEqual({ code: 'exact', key: false })
  })
})
