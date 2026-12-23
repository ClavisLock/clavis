import { describe, expect, test } from 'vitest'
import {
  addressBytes, checkTransaction, concat, hashCode, lockFor, lockTransaction, LOADER_V2, makeApproval, parseTransaction, programDataAddress, readCode, readCodeFromTwo, readStates, readStop, Rpc, toBase64, u32le, u64le, UPGRADEABLE_LOADER,
} from '../src/index.js'
import { call, key, OLD, PAYER, wire } from './chain.js'

const APP = key(21)
const INNER = key(22)
const PERMANENT = key(23)
const TABLE = key(24)
const TEAM = key(31)

type Fake = Record<string, { owner: string; executable?: boolean; data?: Uint8Array } | undefined>
const programData = (slot: number, authority: string | null, code: Uint8Array) => concat(u32le(3), u64le(slot), authority ? concat(new Uint8Array([1]), addressBytes(authority)) : new Uint8Array(33), code)
const app = (address: string, slot: number, authority: string | null = TEAM): Fake => ({
  [address]: { owner: UPGRADEABLE_LOADER, executable: true, data: concat(u32le(2), addressBytes(programDataAddress(address))) },
  [programDataAddress(address)]: { owner: UPGRADEABLE_LOADER, data: programData(slot, authority, OLD) },
})
function node(accounts: Fake, slot = 1_000_000) {
  const pack = (a: string, slice?: { offset: number; length: number }) => {
    const x = accounts[a]
    if (!x) return null
    const d = x.data ?? new Uint8Array()
    return { owner: x.owner, executable: !!x.executable, lamports: 1, space: d.length, data: [toBase64(slice ? d.slice(slice.offset, slice.offset + slice.length) : d), 'base64'] }
  }
  const calls: string[] = []
  const f = (async (_: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body))
    calls.push(method)
    const result =
      method === 'getSlot' ? slot
      : method === 'getMultipleAccounts' ? { value: params[0].map((a: string) => pack(a, params[1].dataSlice)) }
      : { value: pack(params[0], params[1].dataSlice) }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
  }) as unknown as typeof fetch
  return Object.assign(new Rpc('http://node', { fetch: f }), { calls })
}

const world = { ...app(APP, 500), ...app(INNER, 600), [PERMANENT]: { owner: LOADER_V2, executable: true }, [PAYER]: { owner: key(0) } } satisfies Fake
const approval = makeApproval({ program: APP, slot: 500, codeHash: hashCode(OLD), authority: TEAM })

describe('reading apps', () => {
  test('states and code', async () => {
    const rpc = node(world)
    expect((await readStates(rpc, [APP, PERMANENT])).get(APP)).toMatchObject({ slot: 500, authority: TEAM })
    const c = await readCode(rpc, APP)
    expect(c).toMatchObject({ slot: 500, authority: TEAM, codeHash: hashCode(OLD) })
    await expect(readCode(rpc, PERMANENT)).rejects.toThrow(/nothing to lock/)
    await expect(readCode(rpc, PAYER)).rejects.toThrow(/no app/)
    await expect(readCode(rpc, 'abc')).rejects.toThrow(/not a Solana address/)
  })
  test('two nodes that disagree stop an approval', async () => {
    await expect(readCodeFromTwo(node(world), node({ ...world, ...app(APP, 501) }), APP)).rejects.toThrow(/different answers/)
    expect((await readCodeFromTwo(node(world), node(world), APP)).slot).toBe(500)
  })
})

describe('nodes', () => {
  test('a node that takes few accounts at once is asked in parts', async () => {
    const sizes: number[] = []
    const f = (async (_: string, init: RequestInit) => {
      const { params } = JSON.parse(String(init.body))
      sizes.push(params[0].length)
      return params[0].length > 10
        ? new Response(JSON.stringify({ error: { code: -32602, message: 'A maximum of 10 accounts is allowed.' } }), { status: 403, headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify({ result: { value: params[0] } }))
    }) as unknown as typeof fetch
    const rpc = new Rpc('http://node', { fetch: f })
    const list = Array.from({ length: 25 }, (_, i) => String(i))
    expect((await rpc.call<{ value: string[] }>('getMultipleAccounts', [list, {}])).value).toEqual(list)
    expect(sizes).toEqual([25, 10, 10, 5])
    await rpc.call('getMultipleAccounts', [list, {}])
    expect(sizes).toHaveLength(7)
  })
  test('a node that refuses pages is not asked again and again', async () => {
    const asked: string[] = []
    const f = (async (url: string) => {
      asked.push(url)
      return url === 'http://a' ? new Response('no', { status: 403, headers: { 'content-type': 'text/html' } }) : new Response(JSON.stringify({ result: 5 }))
    }) as unknown as typeof fetch
    expect(await new Rpc(['http://a', 'http://b'], { fetch: f }).call('getSlot')).toBe(5)
    expect(asked).toEqual(['http://a', 'http://b'])
  })
})

describe('checking a transaction', () => {
  const inner = () => {
    const tx = call([APP])
    tx.accounts.push(INNER, PERMANENT)
    tx.readonlyOthers += 2
    tx.instructions[0]!.accounts = [2, 3]
    return tx
  }
  test('finds apps that are only reached through another app', async () => {
    const r = await checkTransaction(node(world), inner(), [approval])
    expect(r.apps.map(a => [a.program, a.kind, a.direct])).toEqual([[APP, 'upgradeable', true], [INNER, 'upgradeable', false], [PERMANENT, 'permanent', false]])
    expect(r.unapproved).toEqual([INNER])
    expect(r.stopped).toEqual([])
    expect((await checkTransaction(node({ ...world, ...app(APP, 700) }), inner(), [approval])).stopped.map(a => a.program)).toEqual([APP])
  })
  test('finds apps behind a lookup table', async () => {
    const tx = call([APP])
    tx.lookups = [{ table: TABLE, writable: [], readonly: [1] }]
    const table = concat(u32le(1), new Uint8Array(52), addressBytes(key(50)), addressBytes(INNER))
    const rpc = node({ ...world, [TABLE]: { owner: key(1), data: table } })
    const mine = makeApproval({ program: INNER, slot: 600, codeHash: hashCode(OLD), authority: TEAM })
    const r = await checkTransaction(rpc, tx, [mine])
    expect(r.approvals).toEqual([mine])
    expect(r.unapproved).toEqual([APP])
    await expect(checkTransaction(node(world), tx, [mine])).rejects.toThrow(/lookup table/)
  })
  test('a node that denies an approved app exists does not get it unlocked', async () => {
    const r = await checkTransaction(node({}), call([APP]), [approval])
    expect(r.approvals).toEqual([approval])
    expect(r.stopped.map(a => a.status?.status)).toEqual(['closed'])
  })
})

test('a stop is told apart from other failures', () => {
  const locks = [lockFor({ ...approval, expiresAt: 5 })]
  const r = lockTransaction(wire(call([APP])), locks)
  if (!r.ok) throw new Error('no lock')
  const tx = parseTransaction(r.transaction)
  expect(readStop({ InstructionError: [1, { Custom: 6001 }] }, tx, locks)).toEqual({ program: APP, reason: 'code' })
  expect(readStop({ InstructionError: [2, { Custom: 6001 }] }, tx, locks)).toEqual({ program: null, reason: 'time-limit' })
  expect(readStop({ InstructionError: [0, { Custom: 6001 }] }, tx, locks)).toBeNull()
  expect(readStop({ InstructionError: [1, 'ProgramFailedToComplete'] }, tx, locks)).toBeNull()
  expect(readStop('BlockhashNotFound', tx, locks)).toBeNull()
  const both = [lockFor({ ...approval, rule: { code: 'exact', key: true } })]
  const b = lockTransaction(wire(call([APP])), both)
  if (!b.ok) throw new Error('no lock')
  const bt = parseTransaction(b.transaction)
  expect(readStop({ InstructionError: [1, { Custom: 6400 }] }, bt, both)?.reason).toBe('code')
  expect(readStop({ InstructionError: [1, { Custom: 6401 }] }, bt, both)?.reason).toBe('key')
})

test('the node client goes on to the next node, and stops asking when a node says no', async () => {
  const seen: string[] = []
  const f = (async (url: string) => {
    seen.push(url)
    if (url === 'http://a') return new Response('busy', { status: 503 })
    if (url === 'http://b') return new Response(JSON.stringify({ error: { code: -32602, message: 'no' } }))
    return new Response(JSON.stringify({ result: 5 }))
  }) as unknown as typeof fetch
  expect(await new Rpc(['http://a', 'http://b', 'http://c'], { fetch: f, retries: 2 }).call('getSlot')).toBe(5)
  expect(seen).toEqual(['http://a', 'http://a', 'http://b', 'http://c'])
  await expect(new Rpc('http://b', { fetch: f }).call('getSlot')).rejects.toThrow('no')
})
