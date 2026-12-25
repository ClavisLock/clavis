import { addressBytes, base58encode, concat, findProgramAddress, u32le } from '@clavis/core'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { NodeError, SolanaNode } from '../src/chain/node.ts'
import { openDb } from '../src/db.ts'
import { findHolder, holderText, savedHolder } from '../src/holders.ts'
import { findName, imitates } from '../src/names.ts'
import { anchorIdlAddress, cleanLink, readBuildRecord, readVerification, savedSource } from '../src/sources.ts'
import { CodeStore } from '../src/store.ts'
import { callsIn, sampleBlock, samplesOf, takeBlock } from '../src/usage.ts'
import { fixture } from './build.ts'
import { FakeChain, offCurve, wallet } from './fake-chain.ts'

const memory = () => openDb(':memory:')
const enc = (s: string) => new TextEncoder().encode(s)
const ok = (result: unknown) => Response.json({ result })

describe('asking nodes', () => {
  test('tries the next free node, and the paid one only when all free ones failed', async () => {
    const asked: string[] = []
    const node = (down: string[], priority: number) =>
      new SolanaNode(['http://a', 'http://b'], ['http://paid'], (async (u: string) => (asked.push(u), down.includes(u) ? new Response('', { status: 503 }) : ok(1))) as unknown as typeof fetch, 0).call('getSlot', [], priority)
    await node([], 0)
    expect(asked.splice(0)).toEqual(['http://a'])
    await node(['http://a'], 0)
    expect([...new Set(asked.splice(0))]).toEqual(['http://a', 'http://b'])
    await node(['http://a', 'http://b'], 0)
    expect([...new Set(asked.splice(0))]).toEqual(['http://a', 'http://b', 'http://paid'])
  }, 60_000)
  test('every free node is looked at, the paid one is not', async () => {
    const asked: string[] = []
    let down = false
    const n = new SolanaNode(['http://a', 'http://b'], ['http://paid'], (async (u: string) => (asked.push(u), u === 'http://b' && down ? new Response('', { status: 503 }) : ok(u === 'http://a' ? 1000 : 990))) as unknown as typeof fetch, 0)
    await n.look()
    expect(asked.sort()).toEqual(['http://a', 'http://b'])
    expect(n.stats.map(s => s.behind)).toEqual([0, 10, null])
    expect(n.stats[1]!.lastOk).not.toBeNull()
    down = true
    await n.look()
    expect(n.stats.map(s => s.behind)).toEqual([0, null, null])
    expect(n.stats[1]!.failures).toBe(1)
  })
  test('a node that asked for quiet is not looked at', async () => {
    let calls = 0
    const n = new SolanaNode(['http://a'], [], (async () => (calls++, new Response('', { status: 429, headers: { 'retry-after': '30' } }))) as unknown as typeof fetch)
    await n.look()
    await n.look()
    expect(calls).toBe(1)
  })
  test('background work never reaches the paid node', async () => {
    const asked = new Set<string>()
    const n = new SolanaNode(['http://a'], ['http://paid'], (async (u: string) => (asked.add(u), Response.json({ error: { code: -32000, message: 'no' } }))) as unknown as typeof fetch, 0)
    await expect(n.call('getSlot', [], 2)).rejects.toThrow('no')
    expect([...asked]).toEqual(['http://a'])
  })
  test('urgent questions go first', async () => {
    const order: string[] = []
    const n = new SolanaNode(['http://a'], [], (async (_: string, i: RequestInit) => (order.push(JSON.parse(String(i.body)).params[0]), ok(1))) as unknown as typeof fetch, 0.2)
    await Promise.all([n.call('getSlot', ['first'], 2), n.call('getSlot', ['later'], 2), n.call('getSlot', ['urgent'], 0)])
    expect(order.indexOf('urgent')).toBeLessThan(order.indexOf('later'))
  })
  test('a node that asks for a pause gets one, and is asked alone afterwards', async () => {
    let calls = 0
    let together = 0
    let most = 0
    let busy = true
    const n = new SolanaNode(['http://a'], [], (async () => {
      calls++
      most = Math.max(most, ++together)
      await new Promise(r => setTimeout(r, 5))
      together--
      return busy ? new Response('', { status: 429, headers: { 'retry-after': '30' } }) : ok(1)
    }) as unknown as typeof fetch, 0.1)
    const all = Promise.all(['getSlot', 'getBlock', 'getTransaction', 'getSignaturesForAddress'].map(m => n.call(m, [], 1)))
    await new Promise(r => setTimeout(r, 120))
    const during = calls
    expect(during).toBeLessThanOrEqual(4)
    await expect(n.call('getSlot', [], 0)).rejects.toThrow(/slow down/) // a person does not wait for the pause
    expect(calls).toBe(during)
    most = 0
    busy = false
    await all
    expect(calls).toBe(during + 4)
  })
  test('while the first node wants quiet, recent transactions come from the second one', async () => {
    let askedFirst = 0
    const n = new SolanaNode(['http://a', 'http://b'], [], (async (url: string, i: RequestInit) => {
      const id = JSON.parse(String(i.body)).params[0]
      if (url === 'http://b') return ok(id === 'recent' ? { slot: 7 } : null)
      askedFirst++
      return new Response('Too many requests for a specific RPC call', { status: 429, headers: { 'retry-after': '40' } })
    }) as unknown as typeof fetch, 0.1)
    expect(await n.call('getTransaction', ['recent'], 2)).toEqual({ slot: 7 })
    expect(await n.call('getTransaction', ['recent'], 0)).toEqual({ slot: 7 })
    expect(askedFirst).toBe(1)
    // an old one is not there. That is no answer, so nobody may think that it does not exist.
    await expect(n.call('getTransaction', ['old'], 0)).rejects.toThrow(/slow down/)
  })
  test('broken answers become errors, not data', async () => {
    const n = new SolanaNode(['http://a'], [], (async () => new Response('<html>')) as unknown as typeof fetch, 0)
    await expect(n.call('getSlot', [], 0)).rejects.toThrow(NodeError)
  }, 30_000)
})

describe('who holds the key', () => {
  const v4 = 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf'
  const teamWallet = wallet('team wallet account')
  const vault = findProgramAddress([enc('multisig'), addressBytes(teamWallet), enc('vault'), new Uint8Array([0])], v4)[0]
  const account = (needed: number, members: number) => concat(new Uint8Array(8 + 64), new Uint8Array([needed, 0]), u32le(86_400), new Uint8Array(16), new Uint8Array([0, 255]), u32le(members), new Uint8Array(33 * members))
  test('one wallet, a team wallet, nobody', async () => {
    const db = memory()
    const chain = new FakeChain()
    chain.accounts.set(teamWallet, { owner: v4, data: account(3, 5) })
    chain.tx(v4, [vault, teamWallet], new Uint8Array(8))
    const h = await findHolder(db, chain.node(), vault)
    expect(h).toMatchObject({ kind: 'team', needed: 3, members: 5, delaySeconds: 86_400, service: 'Squads v4' })
    expect(holderText(h)).toBe('A team wallet, 3 of 5 people, after a wait of 24 hours')
    expect(savedHolder(db, vault)).toEqual(h)
    expect((await findHolder(db, chain.node(), wallet('x'))).kind).toBe('wallet')
    expect(holderText(savedHolder(db, null))).toMatch(/Nobody/)
  })
  test('a look-alike team wallet is not believed', async () => {
    const chain = new FakeChain()
    const fake = wallet('another account')
    const key = offCurve('some key')
    chain.accounts.set(fake, { owner: v4, data: account(9, 9) }) // real owner, but the key does not come from it
    chain.tx(v4, [key, fake], new Uint8Array(8))
    expect((await findHolder(memory(), chain.node(), key)).kind).toBe('program')
    const other = new FakeChain()
    other.accounts.set(teamWallet, { owner: wallet('stranger'), data: account(3, 5) }) // right address, wrong owner
    other.tx(v4, [vault, teamWallet], new Uint8Array(8))
    expect((await findHolder(memory(), other.node(), vault)).kind).toBe('program')
  })
})

describe('names and sources', () => {
  test('names come from the app itself and never copy a known one', () => {
    expect(findName('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', null, 'other')?.name).toBe('Jupiter')
    expect(findName(wallet('q'), { name: 'Tarn Swap', project_url: 'https://tarn.example' }, 'tarn')).toEqual({ name: 'Tarn Swap', source: 'security', site: 'https://tarn.example/' })
    expect(findName(wallet('q'), null, 'tarn_swap')).toEqual({ name: 'tarn swap', source: 'interface', site: null })
    for (const n of ['Jupiter', 'JUPITER', 'jup1ter', 'Jupiter Official', 'Raydium-Clmm', 'Pump.fun', 'J\u0443piter', '\u202eretipuJ']) expect(findName(wallet('q'), { name: n }, undefined), n).toBeNull()
    expect(imitates('Token Vesting')).toBe(false)
  })
  test('links', () => {
    expect(cleanLink('javascript:alert(1)')).toBeNull()
    expect(cleanLink('https://user:pw@site.example')).toBeNull()
    expect(cleanLink(' https://github.com/a/b ')).toBe('https://github.com/a/b')
  })
  test('a public source counts as checked only for the code that was rebuilt', async () => {
    const db = memory()
    const p = wallet('p')
    const hash = 'ab'.repeat(32)
    const answer = (more: object) => (async () => Response.json([{ is_verified: true, on_chain_hash: hash, executable_hash: hash, repo_url: 'https://github.com/a/b', commit: 'c0ffee', ...more }])) as unknown as typeof fetch
    expect(await readVerification(db, p, answer({}))).toMatchObject({ repo: 'https://github.com/a/b', hash })
    expect(savedSource(db, p, 'K', hash)).toMatchObject({ verified: { commit: 'c0ffee' } })
    expect(savedSource(db, p, 'K', 'cd'.repeat(32))).toMatchObject({ verified: null, claimed: { repo: 'https://github.com/a/b' } })
    expect(await readVerification(db, p, answer({ executable_hash: 'cd'.repeat(32) }))).toBeNull()
    expect(savedSource(db, p, 'K', hash)).toEqual({ verified: null, claimed: null })
  })
  test('a build record counts only when the key holder signed it', () => {
    const db = memory()
    const text = (t: string) => concat(u32le(enc(t).length), enc(t))
    const data = concat(new Uint8Array(8), addressBytes(wallet('p')), addressBytes(wallet('signer')), text('1.0'), text('https://github.com/a/b'), text('c0ffee'), u32le(0), new Uint8Array(8))
    const r = readBuildRecord(data)!
    expect(r).toMatchObject({ program: wallet('p'), record: { signer: wallet('signer'), commit: 'c0ffee' } })
    expect(readBuildRecord(data.subarray(0, 60))).toBeNull()
    db.prepare("insert into sources (program, kind, body, seen_at) values (?, 'build', ?, 1)").run(r.program, JSON.stringify([r.record]))
    expect(savedSource(db, r.program, wallet('signer'), null).claimed?.commit).toBe('c0ffee')
    expect(savedSource(db, r.program, wallet('somebody else'), null).claimed).toBeNull()
  })
  test('interface address is the one Anchor uses', () => expect(anchorIdlAddress('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')).toBe('C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa'))
})

describe('use and storage', () => {
  test('which app called which, from log lines', () => {
    const [a, b, c] = [wallet('a'), wallet('b'), wallet('c')]
    const x = callsIn([`Program ${a} invoke [1]`, `Program ${b} invoke [2]`, `Program ${b} success`, `Program ${c} invoke [2]`, `Program log: Program ${b} invoke [9]`, `Program ${a} success`, `Program ${b} invoke [1]`])
    expect([...x.pairs]).toEqual([`${a} ${b}`, `${a} ${c}`])
    expect(x.apps.size).toBe(3)
  })
  test('a block teaches use, links and samples', () => {
    const db = memory()
    const chain = new FakeChain()
    const [a, b] = [wallet('a'), wallet('b')]
    for (const p of [a, b]) db.prepare('insert into programs (program, pda, slot, first_seen) values (?, ?, 1, 1)').run(p, `${p}x`)
    for (let i = 0; i < 30; i++) {
      chain.tx(a, [wallet('u')], new Uint8Array([i]), { logMessages: [`Program ${a} invoke [1]`, `Program ${b} invoke [2]`] })
      takeBlock(db, chain.slot, chain.answer('getBlock', [chain.slot]) as any)
    }
    expect(db.prepare('select used from programs where program = ?').get(a)).toEqual({ used: 30 })
    expect(db.prepare('select seen from relies where parent = ? and child = ?').get(a, b)).toEqual({ seen: 30 })
    const s = samplesOf(db, a, 100)
    expect(s).toHaveLength(24)
    expect(s[0]!.slot).toBeGreaterThan(s[23]!.slot)
  })
  test('one file per code, checked when read, never outside its folder', () => {
    const store = new CodeStore(memory(), mkdtempSync(join(tmpdir(), 'clavis-store-')))
    const a = store.put(fixture('lighthouse'))
    expect(a.fresh).toBe(true)
    expect(store.put(new Uint8Array([...fixture('lighthouse'), 0, 0, 0]))).toEqual({ ...a, fresh: false })
    expect(base58encode(store.get(a.hash)!.subarray(0, 32))).toBe(base58encode(fixture('lighthouse').subarray(0, 32)))
    expect(store.usage()).toMatchObject({ files: 1 })
    expect(store.usage().stored).toBeLessThan(store.usage().raw / 2)
    expect(() => store.path('../../etc/passwd')).toThrow()
    expect(store.get('00'.repeat(32))).toBeNull()
  })
})

test('a slot without a block is no problem, the one before is read', async () => {
  const chain = new FakeChain()
  const asked: number[] = []
  const node = (empty: number, code = -32007) =>
    new SolanaNode(['http://test-node'], [], async (_u, init) => {
      const { params } = JSON.parse(String(init?.body)) as { params: [number] }
      asked.push(params[0])
      if (asked.length <= empty) return Response.json({ jsonrpc: '2.0', id: 1, error: { code, message: 'Slot was skipped, or missing due to ledger jump to recent snapshot' } })
      return Response.json({ jsonrpc: '2.0', id: 1, result: { blockTime: chain.time, transactions: [] } })
    }, 0)
  const db = memory()
  expect(await sampleBlock(db, node(2), 100)).toEqual({ transactions: 0, apps: [] })
  expect(asked).toEqual([100, 99, 98])
  // five in a row is something else, and another answer is never taken for an empty slot
  asked.length = 0
  await expect(sampleBlock(db, node(9), 100)).rejects.toThrow('skipped')
  expect(asked).toHaveLength(5)
  asked.length = 0
  await expect(sampleBlock(db, node(9, -32602), 100)).rejects.toThrow()
  expect(asked).toEqual([100])
  db.close()
})
