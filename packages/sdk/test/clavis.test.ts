import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCompiledTransactionMessageDecoder, getTransactionDecoder, getTransactionEncoder } from '@solana/kit'
import { PublicKey, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { beforeEach, describe, expect, test } from 'vitest'
import { wallet } from '../../../engine/test/fake-chain.ts'
import { callApps, memoOne, memoTwo, USER, World } from '../../../engine/test/world.ts'
import { Clavis, hasLocks, LIGHTHOUSE, lockFor, makeApproval, memoryStore, NotLockedError, readWebhook, serializeTransaction, withLock } from '../src/index.js'
import { fileStore } from '../src/node.js'
import { hmac } from '@noble/hashes/hmac'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'

const app = wallet('memo app')
const other = wallet('second app')
const dev = wallet('dev')
let world: World
let clavis: Clavis
const swap = (program = app, code = memoTwo()) => {
  world.tick(60)
  world.upgrade(program, world.upload(`next ${world.slot}`, code, dev), dev)
}
beforeEach(() => {
  world = new World()
  world.deploy(app, world.upload('one', memoOne(), dev), dev)
  world.deploy(other, world.upload('other', memoOne(), dev), dev)
  world.tick(5)
  clavis = new Clavis({ node: 'http://node', fetch: world.fetch })
})

describe('approve, lock, run', () => {
  for (const version of ['legacy', 0, 1] as const)
    test(`version ${version}: runs on the approved code, stops after a swap, runs again after approving`, async () => {
      await clavis.approve(app, { name: 'Memo' })
      const bytes = serializeTransaction(callApps([app], { version }))
      const r = await clavis.lock(bytes)
      if (!r.ok) throw new Error(r.message)
      expect(r.locked).toEqual([app])
      expect(world.run(r.transaction).ok).toBe(true)
      swap()
      const stopped = world.run(r.transaction)
      expect(stopped.ok).toBe(false)
      expect(await clavis.whyStopped(stopped.error, r.transaction)).toMatchObject({ program: app, reason: 'code', message: 'The lock stopped this transaction. Memo runs other code than you approved.' })
      expect(world.run(bytes).ok).toBe(true) // without the lock the new code runs
      const again = await clavis.lock(serializeTransaction(callApps([app], { version })))
      expect(again).toMatchObject({ ok: false, code: 'changed', message: 'Memo: The code changed since you approved it.' })
      await clavis.approve(app, { name: 'Memo' })
      const third = await clavis.lock(serializeTransaction(callApps([app], { version })))
      expect(third.ok && world.run(third.transaction).ok).toBe(true)
    })
  test('apps nobody approved are named, and only passed when asked', async () => {
    await clavis.approve(app)
    const tx = serializeTransaction(callApps([app, other]))
    expect(await clavis.lock(tx)).toMatchObject({ ok: false, code: 'not-approved', apps: [other] })
    expect(await clavis.lock(tx, { unapproved: 'allow' })).toMatchObject({ ok: true, locked: [app], notLocked: [other] })
  })
  test('an app whose key was removed needs no approval', async () => {
    const pda = [...world.accounts].find(([, a]) => a.data[0] === 3)![0]
    world.hand(pda, dev, null)
    expect(await clavis.lock(serializeTransaction(callApps([app])))).toMatchObject({ ok: false, code: 'nothing-to-lock' })
  })
  test('what was shown must still be true when it is approved', async () => {
    const seen = await clavis.look(app)
    swap()
    await expect(clavis.approve(app, { seen })).rejects.toThrow(/changed after it was shown/)
    expect(await clavis.approvals()).toEqual([])
  })
  test('a signed transaction and a broken one get a clear answer', async () => {
    await clavis.approve(app)
    const tx = callApps([app])
    tx.signatures[0]!.fill(3)
    expect(await clavis.lock(serializeTransaction(tx))).toMatchObject({ ok: false, code: 'already-signed' })
    expect(await clavis.lock(new Uint8Array([1, 2, 3]))).toMatchObject({ ok: false, code: 'unreadable', report: null })
    expect(await clavis.lock({} as any)).toMatchObject({ ok: false, code: 'unreadable' })
  })
  test('no room: says how much is missing, or moves to version 1 when allowed', async () => {
    await clavis.approve(app)
    const tx = serializeTransaction(callApps([app], { text: 'x'.repeat(990) }))
    expect(await clavis.lock(tx)).toMatchObject({ ok: false, code: 'too-big', message: expect.stringMatching(/^The lock needs \d+ bytes more/) })
    const r = await clavis.lock(tx, { allowV1: true })
    expect(r.ok && r.transaction[0]).toBe(129)
  })
  test('check lists every approval with its state', async () => {
    await clavis.approve(app)
    await clavis.approve(other, { rule: { code: 'wait', key: false, waitSeconds: 3600 } })
    swap(app)
    swap(other)
    expect((await clavis.check()).map(c => c.status.status)).toEqual(['changed', 'waiting'])
    world.tick(4 * 3600)
    expect((await clavis.check()).map(c => c.status.status)).toEqual(['changed', 'accepted'])
    expect(await clavis.remove(app)).toBe(true)
    expect(await clavis.remove(app)).toBe(false)
  })
  test('two nodes that disagree stop an approval', async () => {
    const late = new World()
    late.tick(5)
    late.deploy(app, late.upload('one', memoTwo(), dev), dev)
    const both = new Clavis({ node: ['http://a', 'http://b'], fetch: ((u: string, i: RequestInit) => (u === 'http://a' ? world : late).fetch(u, i)) as typeof fetch })
    await expect(both.approve(app)).rejects.toThrow(/different answers/)
  })
})

describe('every form of a transaction', () => {
  const blockhash = '4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM'
  const ix = new TransactionInstruction({ programId: new PublicKey(app), keys: [], data: Buffer.from('hello') })
  beforeEach(async () => void (await clavis.approve(app)))
  test('web3.js Transaction', async () => {
    const tx = new Transaction({ feePayer: new PublicKey(USER), blockhash, lastValidBlockHeight: 77 }).add(ix)
    const r = await clavis.lock(tx)
    if (!r.ok) throw new Error(r.message)
    expect(r.transaction).toBeInstanceOf(Transaction)
    expect(r.transaction.instructions.at(-1)!.programId.toBase58()).toBe(LIGHTHOUSE)
    expect(r.transaction.lastValidBlockHeight).toBe(77)
    expect(world.run(new Uint8Array(r.transaction.serialize({ requireAllSignatures: false }))).ok).toBe(true)
  })
  test('web3.js VersionedTransaction', async () => {
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: new PublicKey(USER), recentBlockhash: blockhash, instructions: [ix] }).compileToV0Message())
    const r = await clavis.lock(tx)
    if (!r.ok) throw new Error(r.message)
    expect(r.transaction).toBeInstanceOf(VersionedTransaction)
    expect(world.run(r.transaction.serialize()).ok).toBe(true)
    swap()
    expect(world.run(r.transaction.serialize()).ok).toBe(false)
  })
  for (const version of [0, 1] as const)
    test(`kit compiled transaction, version ${version}`, async () => {
      const tx = getTransactionDecoder().decode(serializeTransaction(callApps([app], { version })))
      const r = await clavis.lock(tx)
      if (!r.ok) throw new Error(r.message)
      expect(Object.keys(r.transaction.signatures)).toEqual([USER])
      const again = new Uint8Array(getTransactionEncoder().encode(r.transaction as any))
      expect(world.run(again).ok).toBe(true)
      expect(getCompiledTransactionMessageDecoder().decode(r.transaction.messageBytes as any).version).toBe(version)
      const twice = await clavis.lock(r.transaction)
      expect(twice.ok && twice.transaction).toBe(r.transaction)
    })
  test('withLock signs only what is locked', async () => {
    let signed = 0
    const sign = withLock(clavis, async (t: Uint8Array) => (signed++, t))
    const out = await sign(serializeTransaction(callApps([app])))
    expect(hasLocks(out, (await clavis.approvals()).map(a => lockFor(a)))).toBe(true)
    swap()
    await expect(sign(serializeTransaction(callApps([app])))).rejects.toBeInstanceOf(NotLockedError)
    expect(signed).toBe(1)
  })
})

describe('keeping approvals', () => {
  test('in a lock file', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'clavis-sdk-')), 'clavis.lock')
    const c = new Clavis({ node: 'http://node', fetch: world.fetch, store: fileStore(path) })
    expect(await c.approvals()).toEqual([])
    await c.approve(app, { name: 'Memo' })
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ clavis: 1, apps: [{ name: 'Memo', program: app }] })
    expect((await new Clavis({ node: 'http://node', fetch: world.fetch, store: fileStore(path) }).check())[0]!.status.status).toBe('same')
  })
  test('broken approvals are refused, not repaired', () => {
    expect(() => memoryStore([{ v: 1 } as any])).toThrow()
    expect(() => makeApproval({ program: 'x', slot: 1, codeHash: 'ab'.repeat(32), authority: null })).toThrow()
  })
})

describe('webhooks', () => {
  const body = JSON.stringify({ id: 'e1', type: 'key', event: {} })
  const at = 1_800_000_000
  const headers = { 'clavis-id': 'e1', 'clavis-signature': `t=${at},v1=${bytesToHex(hmac(sha256, new TextEncoder().encode('secret'), new TextEncoder().encode(`${at}.e1.${body}`)))}` }
  test('a real one is read, anything else is refused', () => {
    expect(readWebhook(body, headers, 'secret', { now: at + 5 })).toMatchObject({ type: 'key' })
    expect(readWebhook(body, new Headers(headers), 'secret', { now: at })).toMatchObject({ type: 'key' })
    expect(() => readWebhook(body, headers, 'other', { now: at })).toThrow(/not right/)
    expect(() => readWebhook(`${body} `, headers, 'secret', { now: at })).toThrow(/not right/)
    expect(() => readWebhook(body, headers, 'secret', { now: at + 4000 })).toThrow(/too old/)
    expect(() => readWebhook(body, {}, 'secret')).toThrow(/missing/)
  })
})
