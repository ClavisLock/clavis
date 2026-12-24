import { readFileSync } from 'node:fs'
import * as L from 'lighthouse-sdk'
import { describe, expect, test } from 'vitest'
import {
  accountCheck, addressBytes, base58encode as keyOf, type AppLock, type ApprovedSettings, checksFor, checkTransaction, compareApproval, compareLockFiles, compareSettings, concat, copyOf, decodeCheck, hashCode, hasLocks, lockFor, lockTransaction, makeApproval,
  parseApproval, parseLockFile, parseTransaction, readChecks, readSettings, readStop, Rpc, settingLabel, settingText, type SettingsType, spanHash, toBase64, toHex, u32le, u64le, UPGRADEABLE_LOADER, writeLockFile, programDataAddress,
} from '../src/index.js'
import { call, Chain, key, OLD, PAYER, wire } from './chain.js'

const APP = key(21)
const CONFIG = key(41)
const CONFIG2 = key(42)
const TABLE = key(43)
const TEAM = key(31)
const ADMIN = key(33)
const FEED = key(34)
const TAG = '0102030405060708'
const TYPE: SettingsType = {
  name: 'AmmConfig', tag: TAG, spans: [[8, 42], [58, 32]],
  fields: [{ name: 'trade_fee_bps', kind: 'fee', at: 8, type: 'u64' }, { name: 'paused', kind: 'switch', at: 16, type: 'bool' }, { name: 'admin', kind: 'admin', at: 18, type: 'pubkey' }, { name: 'price_feed', kind: 'price', at: 58, type: 'pubkey' }],
}
/** tag, fee, paused, bump, admin, a number that moves with every trade, price feed */
const config = (o: { fee?: number; paused?: boolean; admin?: string; volume?: number; feed?: string; bump?: number } = {}) =>
  concat(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), u64le(o.fee ?? 30), new Uint8Array([o.paused ? 1 : 0, o.bump ?? 254]), addressBytes(o.admin ?? ADMIN), u64le(o.volume ?? 0), addressBytes(o.feed ?? FEED))
const settings = (data = config(), address = CONFIG): ApprovedSettings => ({ types: [TYPE], accounts: [{ address, type: 0, data: copyOf(TYPE, data)! }] })
const approval = (s: ApprovedSettings | null = settings()) => makeApproval({ program: APP, slot: 500_000, codeHash: hashCode(OLD), authority: TEAM }, { now: 1_800_000_000, settings: s })

class World extends Chain {
  constructor() {
    super()
    this.deploy(APP, OLD, 500_000, TEAM)
    this.put(CONFIG, config())
  }
  put(address: string, data: Uint8Array, owner = APP) {
    this.svm.setAccount({ address: address as any, lamports: 10n ** 10n as any, data, programAddress: owner as any, executable: false, space: BigInt(data.length) })
  }
}
/** A transaction that lists the settings account, the way a swap does. */
const swap = (extra = [CONFIG], version: 'legacy' | 0 | 1 = 0, computeLimit?: number) => {
  const tx = call([APP], { version, ...(computeLimit ? { computeLimit } : {}) })
  return { ...tx, accounts: [...tx.accounts, ...extra], readonlyOthers: tx.readonlyOthers + extra.length }
}
const locked = (tx: Parameters<typeof wire>[0], l: AppLock, tables = {}) => {
  const r = lockTransaction(wire(tx), [l], { tables })
  if (!r.ok) throw new Error(JSON.stringify(r))
  return r
}

describe('the check itself', () => {
  const bytes = (offset: number, value: Uint8Array) => ({ offset, assertion: { __kind: 'Bytes', value: [...value], operator: L.EquatableOperator.Equal } }) as any
  const hash = (at: number, data: Uint8Array) => ({ __kind: 'VerifyDatahash', expectedHash: spanHash(data), start: at, length: data.length }) as any
  test('is written byte for byte like the official library writes it', () => {
    const a = new Uint8Array([1, 2, 3])
    const b = new Uint8Array(200).fill(7)
    const c = new Uint8Array(5000).fill(9)
    const enc = (e: any, v: any) => toHex(e.encode({ logLevel: L.LogLevel.Silent, ...v }) as Uint8Array)
    expect(accountCheck([{ at: 300, data: a }]).map(toHex)).toEqual([enc(L.getAssertAccountDataInstructionDataEncoder(), bytes(300, a))])
    expect(accountCheck([{ at: 8, data: a }, { at: 300, data: a }]).map(toHex)).toEqual([enc(L.getAssertAccountDataMultiInstructionDataEncoder(), { assertions: [bytes(8, a), bytes(300, a)] })])
    expect(accountCheck([{ at: 300, data: b }]).map(toHex)).toEqual([enc(L.getAssertAccountInfoInstructionDataEncoder(), { assertion: hash(300, b) })])
    expect(accountCheck([{ at: 8, data: a }, { at: 300, data: b }, { at: 9000, data: c }]).map(toHex)).toEqual([
      enc(L.getAssertAccountDataInstructionDataEncoder(), bytes(8, a)), enc(L.getAssertAccountInfoMultiInstructionDataEncoder(), { assertions: [hash(300, b), hash(9000, c)] }),
    ])
  })
  test('can be read back, and nothing else is taken for one', () => {
    const [d, i] = accountCheck([{ at: 8, data: new Uint8Array([5]) }, { at: 70_000, data: new Uint8Array(90) }])
    expect(decodeCheck(d!)).toEqual({ kind: 'account', parts: [{ at: 8, length: 1, data: new Uint8Array([5]) }] })
    expect(decodeCheck(i!)).toEqual({ kind: 'account', parts: [{ at: 70_000, length: 90, hash: spanHash(new Uint8Array(90)) }] })
    for (const b of [d!, i!]) {
      expect(decodeCheck(b.subarray(0, b.length - 1))).toBeNull()
      expect(decodeCheck(concat(b, new Uint8Array([0])))).toBeNull()
    }
  })
})

for (const version of ['legacy', 0, 1] as const)
  describe(`settings, version ${version}`, () => {
    test('approved settings go through, any changed one stops the transaction', () => {
      const c = new World()
      const l = lockFor(approval())
      const r = locked(swap([CONFIG], version), l)
      expect(r.settings).toEqual([CONFIG])
      const run = () => c.run(locked(swap([CONFIG], version), l).transaction)
      expect(run().error).toBe('')
      const changes: Parameters<typeof config>[0][] = [{ fee: 500 }, { paused: true }, { admin: key(66) }, { feed: key(67) }, { bump: 1 }]
      for (const change of changes) {
        c.put(CONFIG, config(change))
        expect(run().ok, JSON.stringify(change)).toBe(false)
        // the same transaction without the lock would have gone through
        expect(c.run(wire(swap([CONFIG], version))).ok).toBe(true)
      }
      // numbers that move with every trade are left alone
      c.put(CONFIG, config({ volume: 123_456 }))
      expect(run().error).toBe('')
      // a new approval goes through again
      c.put(CONFIG, config({ fee: 500 }))
      expect(c.run(locked(swap([CONFIG], version), lockFor(approval(settings(config({ fee: 500 }))))).transaction).error).toBe('')
      // the account shrank or is gone
      c.put(CONFIG, config().subarray(0, 40))
      expect(run().ok).toBe(false)
    })
    test('new code still stops too, and the compute limit is raised far enough', () => {
      const c = new World()
      const l = lockFor(approval())
      const plain = c.run(wire(swap([CONFIG], version, 60_000))).compute
      const r = locked(swap([CONFIG], version, plain + 600), l)
      const ran = c.run(r.transaction)
      expect(ran.error).toBe('')
      c.deploy(APP, OLD, 900_000, TEAM)
      expect(c.run(locked(swap([CONFIG], version), l).transaction).ok).toBe(false)
    })
  })

test('a settings account of thousands of bytes costs one hash', () => {
  const c = new World()
  const big = concat(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), new Uint8Array(4088).map((_, i) => i % 251))
  const type: SettingsType = { name: 'Global', tag: TAG, spans: [[8, 4088]], fields: [{ name: 'fee_bps', kind: 'fee', at: 4000, type: 'u16' }] }
  c.put(CONFIG, big)
  const l = lockFor(approval({ types: [type], accounts: [{ address: CONFIG, type: 0, data: copyOf(type, big)! }] }))
  const r = locked(swap(), l)
  expect(r.addedBytes).toBeLessThan(125)
  const plain = c.run(wire(swap())).compute
  const ran = c.run(r.transaction)
  expect(ran.error).toBe('')
  expect(ran.compute - plain).toBeLessThan(6500)
  big[4000]!++
  c.put(CONFIG, big)
  expect(c.run(locked(swap(), l).transaction).ok).toBe(false)
})

describe('what is added', () => {
  test('only accounts the transaction uses are checked, and nothing is added twice', () => {
    const l = lockFor(approval())
    expect(locked(swap([]), l).settings).toEqual([])
    const r = locked(swap(), l)
    expect(locked(parseTransaction(r.transaction), l).addedBytes).toBe(0)
    expect(hasLocks(r.transaction, [l])).toBe(true)
    // a lock that lacks one of the checks is not a lock
    const tx = parseTransaction(r.transaction)
    expect(hasLocks(wire({ ...tx, instructions: tx.instructions.slice(0, -1) }), [l])).toBe(false)
    expect(readChecks(tx).filter(x => x.check.kind === 'account').map(x => x.programData)).toEqual([CONFIG])
  })
  test('two approvals of the same app with other settings both count', () => {
    const c = new World()
    const both = [lockFor(approval()), lockFor(approval(settings(config({ fee: 40 }))))]
    const r = lockTransaction(wire(swap()), both)
    expect(r.ok && c.run(r.transaction).ok).toBe(false)
  })
  test('the reason of a stop names the account', () => {
    const c = new World()
    const l = lockFor(approval())
    const tx = parseTransaction(locked(swap(), l).transaction)
    const at = tx.instructions.findIndex(i => decodeCheck(i.data)?.kind === 'account')
    c.put(CONFIG, config({ fee: 9 }))
    expect(c.run(wire(tx)).error).toMatch(/6400|6001/)
    expect(readStop({ InstructionError: [at, { Custom: 6400 }] }, tx, [l])).toEqual({ program: APP, reason: 'settings', account: CONFIG })
    expect(readStop({ InstructionError: [at - 1, { Custom: 6001 }] }, tx, [l])).toMatchObject({ program: APP, reason: 'code' })
  })
})

describe('accounts that are only in a lookup table', () => {
  const tables = { [TABLE]: [key(50), CONFIG, key(51), key(52), key(53)] }
  const who = (tx: ReturnType<typeof parseTransaction>, t: Record<string, string[]>) => {
    const w = tx.lookups.flatMap(l => l.writable.map(i => t[l.table]![i]!))
    const r = tx.lookups.flatMap(l => l.readonly.map(i => t[l.table]![i]!))
    const all = [...tx.accounts, ...w, ...r]
    const writable = (i: number) => (i < tx.accounts.length ? (i < tx.signerCount ? i < tx.signerCount - tx.readonlySigners : i < tx.accounts.length - tx.readonlyOthers) : i < tx.accounts.length + w.length)
    return tx.instructions.map(i => ({ program: all[i.program], accounts: i.accounts.map(a => `${all[a]} ${a < tx.signerCount} ${writable(a)}`) }))
  }
  for (const kind of ['writable', 'readonly'] as const)
    test(`${kind}: it is written into the transaction, and every instruction still sees the same accounts`, () => {
      const base = call([APP])
      const lookups = [{ table: TABLE, writable: kind === 'writable' ? [0, 1, 3] : [0, 3], readonly: kind === 'readonly' ? [2, 1, 4] : [2, 4] }]
      const tx = { ...base, lookups, instructions: [{ ...base.instructions[0]!, accounts: [0, 2, 3, 4, 5, 6, 1] }] }
      const r = locked(tx, lockFor(approval()), tables)
      const next = parseTransaction(r.transaction)
      expect(next.accounts).toContain(CONFIG)
      expect(who(next, tables).slice(0, 1)).toEqual(who(tx, tables))
      expect(next.lookups[0]!.writable.length + next.lookups[0]!.readonly.length).toBe(4)
      expect(hasLocks(r.transaction, [lockFor(approval())], { tables })).toBe(true)
    })
  test('a table that is empty afterwards is left out', () => {
    const tx = { ...call([APP]), lookups: [{ table: TABLE, writable: [], readonly: [1] }] }
    const r = locked(tx, lockFor(approval()), tables)
    expect(parseTransaction(r.transaction).lookups).toEqual([])
    expect(new World().run(r.transaction).error).toBe('')
  })
  test('real transactions keep every account, its rights and its order', () => {
    const list = (JSON.parse(readFileSync(new URL('./fixtures/transactions.json', import.meta.url), 'utf8')) as { version: unknown; tx: string }[]).filter(f => f.version === 0)
    let n = 0
    for (const f of list) {
      const real = parseTransaction(new Uint8Array(Buffer.from(f.tx, 'base64')))
      if (!real.lookups.length) continue
      const tx = { ...real, signatures: real.signatures.map(() => new Uint8Array(64)) }
      // made up addresses for the tables, all different
      let k = 0
      const t = Object.fromEntries(tx.lookups.map(l => [l.table, Array.from({ length: 256 }, () => { const b = new Uint8Array(32).fill(77); b.set(u32le(++k)); return Buffer.from(b) }).map(b => keyOf(b))]))
      for (const kind of ['writable', 'readonly'] as const)
        for (const l of tx.lookups) for (const i of l[kind].slice(0, 2)) {
          const r = lockTransaction(tx, [{ program: APP, slot: 5, settings: [{ account: t[l.table]![i]!, spans: [{ at: 8, data: new Uint8Array([1]) }] }] }], { tables: t })
          if (!r.ok) {
            expect(['too-big', 'too-many']).toContain(r.code)
            continue
          }
          n++
          expect(who(parseTransaction(r.transaction), t).slice(0, tx.instructions.length).map(x => x.accounts)).toEqual(who(tx, t).map(x => x.accounts))
        }
    }
    expect(n).toBeGreaterThan(15)
  })
})
describe('approvals with settings', () => {
  test('are kept in a lock file, and an old file reads as before', () => {
    const a = approval()
    const text = writeLockFile({ apps: [a] })
    expect(parseLockFile(text).apps).toEqual([a])
    expect(approval(null).settings).toBeUndefined()
    const other = { apps: [approval(settings(config({ fee: 31 })))] }
    expect(compareLockFiles({ apps: [a] }, other).map(c => c.kind)).toEqual(['settings'])
  })
  test('anything unexpected is refused', () => {
    const a = JSON.parse(JSON.stringify(approval()))
    const bad = (f: (s: any) => void) => {
      const c = structuredClone(a)
      f(c.settings)
      expect(() => parseApproval(c)).toThrow()
    }
    bad(s => (s.more = 1))
    bad(s => (s.accounts = []))
    bad(s => (s.accounts[0].data = 'AAAA'))
    bad(s => (s.accounts[0].data = '<script>'))
    bad(s => (s.accounts[0].type = 4))
    bad(s => s.accounts.push(s.accounts[0]))
    bad(s => (s.types[0].tag = 'zz'))
    bad(s => (s.types[0].spans = [[58, 32], [8, 42]]))
    bad(s => (s.types[0].spans = [[0, 8]]))
    bad(s => (s.types[0].fields[0].at = 50))
    bad(s => (s.types[0].fields[0].type = 'constructor'))
    bad(s => (s.types[0].fields[0].kind = 'other'))
    bad(s => (s.types[0].spans = [[8, 999_999]]))
  })
  test('what changed is named with its value before and after', () => {
    const c = compareSettings(TYPE, CONFIG, Buffer.from(copyOf(TYPE, config())!, 'base64'), Buffer.from(copyOf(TYPE, config({ fee: 500, admin: key(66) }))!, 'base64'))
    expect(c.map(x => [x.name, x.from, x.to])).toEqual([['trade_fee_bps', '30', '500'], ['admin', ADMIN, key(66)]])
    expect([settingLabel('pool_fees.trade_fee_bps'), settingText(c[0]!, '30'), settingText(c[0]!, '500')]).toEqual(['trade fee', '0.3%', '5%'])
    expect(compareSettings(TYPE, CONFIG, new Uint8Array(74), null)).toHaveLength(1)
    expect([settingLabel('fee_recipients[0]'), settingLabel('lp_fee.v'), settingText({ name: 'cooldown_seconds', type: 'u64' }, '172800'), settingText({ name: 'max_size', type: 'u64' }, '1500000'), settingText({ name: 'paused', type: 'bool' }, 'false')]).toEqual(['fee recipients 1', 'lp fee', '2 days', '1,500,000', 'off'])
  })
})

describe('reading from a node', () => {
  const world = (data: Uint8Array | null, more: Record<string, { owner: string; data: Uint8Array }> = {}) => {
    const pd = concat(u32le(3), u64le(500_000), new Uint8Array([1]), addressBytes(TEAM), OLD)
    const accounts: Record<string, { owner: string; executable?: boolean; data: Uint8Array }> = {
      [APP]: { owner: UPGRADEABLE_LOADER, executable: true, data: concat(u32le(2), addressBytes(programDataAddress(APP))) }, [programDataAddress(APP)]: { owner: UPGRADEABLE_LOADER, data: pd },
      [PAYER]: { owner: key(0), data: new Uint8Array() }, ...(data ? { [CONFIG]: { owner: APP, data } } : {}), ...more,
    }
    return new Rpc('http://node', {
      fetch: (async (_: string, init: RequestInit) => {
        const { method, params } = JSON.parse(String(init.body))
        const pack = (a: string) => {
          const x = accounts[a]
          const s = params[1]?.dataSlice
          return x ? { owner: x.owner, executable: !!x.executable, lamports: 1, space: x.data.length, data: [toBase64(s ? x.data.slice(s.offset, s.offset + s.length) : x.data), 'base64'] } : null
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: method === 'getSlot' ? 1_000_000 : { value: params[0].map(pack) } }))
      }) as unknown as typeof fetch,
    })
  }
  const status = async (data: Uint8Array | null, more = {}, tx = swap()) => (await checkTransaction(world(data, more), tx, [approval()])).apps.find(a => a.approval)!.status!
  test('same, changed, gone, and one that nobody approved', async () => {
    expect(await status(config())).toEqual({ status: 'same' })
    expect(await status(config({ volume: 5 }))).toEqual({ status: 'same' })
    expect(await status(config({ fee: 500 }))).toMatchObject({ status: 'settings', changes: [{ account: CONFIG, name: 'trade_fee_bps', from: '30', to: '500' }] })
    expect(await status(null)).toMatchObject({ status: 'settings', changes: [{ to: null }] })
    expect(await status(config(), { [CONFIG2]: { owner: APP, data: config({ fee: 9000 }) } }, swap([CONFIG, CONFIG2]))).toMatchObject({ status: 'settings', changes: [], fresh: [{ account: CONFIG2, of: 'AmmConfig' }] })
    // the same first bytes in an account of somebody else mean nothing
    expect(await status(config(), { [CONFIG2]: { owner: key(99), data: config() } }, swap([CONFIG, CONFIG2]))).toEqual({ status: 'same' })
  })
  test('an approval copies the values from the node, and takes only accounts of the app', async () => {
    const map = { types: [TYPE], accounts: [{ address: CONFIG, type: 0 }, { address: CONFIG2, type: 0 }] }
    expect(await readSettings(world(config({ fee: 7 }), { [CONFIG2]: { owner: key(99), data: config() } }), APP, map)).toEqual(settings(config({ fee: 7 })))
    expect(await readSettings(world(null), APP, map)).toBeNull()
  })
  test('new code comes before settings', () => {
    expect(compareApproval(approval(), { program: APP, slot: 600_000, authority: TEAM, settings: { changes: [], fresh: [{ account: CONFIG2, of: 'x' }] } }, { slot: 1_000_000 })).toMatchObject({ status: 'changed' })
    expect(checksFor(settings())[0]!.spans.map(s => [s.at, s.data.length])).toEqual([[8, 42], [58, 32]])
  })
})
