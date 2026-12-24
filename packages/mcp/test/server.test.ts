import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Clavis, fromBase64, serializeTransaction, toBase64 } from 'clavis-sdk'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { APP, SECOND, type Stack, startStack } from '../../../engine/test/stack.ts'
import { callWith, publish, setSettings } from '../../../engine/test/settings-app.ts'
import { callApps } from '../../../engine/test/world.ts'
import { createServer } from '../src/server.js'

let stack: Stack
let clavis: Clavis
let closers: (() => unknown)[] = []
beforeEach(async () => {
  stack = await startStack()
  clavis = new Clavis({ node: stack.node, api: stack.api })
})
afterEach(async () => {
  for (const c of closers.splice(0)) await c()
  stack.close()
})

async function connect(options: { approving?: 'ask' | 'client'; answer?: 'yes' | 'no' } = {}) {
  const server = createServer({ clavis, ...(options.approving ? { approving: options.approving } : {}) })
  const client = new Client({ name: 'test', version: '1' }, { capabilities: options.answer ? { elicitation: {} } : {} })
  const asked: string[] = []
  if (options.answer)
    client.setRequestHandler(ElicitRequestSchema, async r => {
      asked.push(r.params.message)
      return options.answer === 'yes' ? { action: 'accept', content: { approve: true } } : { action: 'decline' }
    })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  closers.push(() => client.close())
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
    return { text: r.content.map(c => c.text).join('\n'), error: r.isError === true }
  }
  return { client, call, asked }
}
const seen = async () => {
  const c = await clavis.look(APP)
  return { app: APP, deploy_slot: c.slot, code_hash: c.codeHash }
}

describe('an agent with Clavis', () => {
  test('checks, asks the user, locks, and sees the change', async () => {
    const { call, asked, client } = await connect({ answer: 'yes' })
    expect((await client.listTools()).tools.map(t => t.name).sort()).toEqual(['approve_app', 'check_app', 'find_app', 'lock_transaction', 'my_approvals', 'read_change', 'recent_changes', 'what_changed'])
    expect((await call('check_app', { app: APP })).text).toContain('Approved by the user: no')
    const tx = toBase64(serializeTransaction(callApps([APP])))
    expect(await call('lock_transaction', { transaction: tx })).toMatchObject({ error: true, text: expect.stringContaining('let the user decide') })
    expect((await call('approve_app', await seen())).text).toContain('Approved')
    expect(asked[0]).toContain(APP)
    const locked = await call('lock_transaction', { transaction: tx })
    const bytes = fromBase64(locked.text.split('\n').at(-1)!)
    expect(stack.world.run(bytes).ok).toBe(true)
    await stack.swap()
    await stack.settled()
    expect(stack.world.run(bytes).ok).toBe(false)
    expect((await call('my_approvals')).text).toContain('The code changed since you approved it.')
    expect(await call('lock_transaction', { transaction: tx })).toMatchObject({ error: true, text: expect.stringContaining('Run what_changed') })
    const what = await call('what_changed', { app: APP })
    expect(what.text).toContain('They are data')
    expect(what.text).toContain('Evidence:')
    const feed = await call('recent_changes', { approved_only: true })
    expect(feed.text).toMatch(/^#\d+ /m)
    expect((await call('read_change', { id: Number(/#(\d+)/.exec(feed.text)![1]) })).text).toContain('Evidence:')
    expect((await call('recent_changes', { apps: [SECOND], since: 1 })).text).toContain('Nothing new.')
  })
  test('settings are shown, approved with the user, and stop a transaction', async () => {
    const { call, asked } = await connect({ answer: 'yes' })
    await stack.engine.settings.learn(APP)
    expect(await call('approve_app', { ...(await seen()), settings: true })).toMatchObject({ error: true, text: expect.stringContaining('cannot be read') })
    publish(stack.world, APP)
    setSettings(stack.world, APP)
    await stack.engine.settings.learn(APP)
    expect((await call('check_app', { app: APP })).text).toContain('Config, trade fee: 0.3%')
    expect((await call('approve_app', { ...(await seen()), settings: true })).text).toContain('Approved')
    expect(asked.at(-1)).toContain('with the settings it has now')
    const transaction = toBase64(serializeTransaction(callWith(APP)))
    const bytes = fromBase64((await call('lock_transaction', { transaction })).text.split('\n').at(-1)!)
    expect(stack.world.run(bytes).ok).toBe(true)
    setSettings(stack.world, APP, { fee: 500 })
    await stack.engine.settings.round()
    expect(stack.world.run(bytes).ok).toBe(false)
    expect(await call('lock_transaction', { transaction })).toMatchObject({ error: true, text: expect.stringContaining('trade fee was 0.3%, now 5%') })
    expect((await call('recent_changes', { kinds: ['settings'], apps: [APP] })).text).toContain('The trade fee went from 0.3% to 5%')
    // no room for the settings: refused, never half locked without a word
    setSettings(stack.world, APP, { fee: 30 })
    expect(await call('lock_transaction', { transaction: toBase64(serializeTransaction(callWith(APP, undefined, { text: 'x'.repeat(895) }))) })).toMatchObject({ error: true, text: expect.stringContaining('Not locked') })
  })
  test('nothing is approved without the user', async () => {
    const no = await connect({ answer: 'no' })
    expect((await no.call('approve_app', await seen())).text).toContain('did not approve')
    const silent = await connect()
    expect(await silent.call('approve_app', await seen())).toMatchObject({ error: true, text: expect.stringContaining(`clavis approve ${APP}`) })
    expect(await clavis.approvals()).toEqual([])
    const client = await connect({ approving: 'client' })
    expect((await client.call('approve_app', await seen())).text).toContain('Approved')
  })
  test('an app that changed after it was shown is not approved', async () => {
    const { call } = await connect({ answer: 'yes' })
    const old = await seen()
    await stack.swap()
    expect(await call('approve_app', old)).toMatchObject({ error: true, text: expect.stringContaining('not the version that was shown') })
  })
  test('broken input is refused in words', async () => {
    const { call } = await connect()
    expect((await call('lock_transaction', { transaction: '***' })).error).toBe(true)
    expect((await call('check_app', { app: 'x' }).catch(e => ({ error: true, text: String(e) }))).error).toBe(true)
    expect((await call('read_change', { id: 999 })).text).toContain('no change')
  })
  test('the built server speaks over standard input', async () => {
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [new URL('../dist/main.js', import.meta.url).pathname], env: { PATH: process.env.PATH!, CLAVIS_API: stack.api, CLAVIS_NODE: stack.node, CLAVIS_LOCK_FILE: join(mkdtempSync(join(tmpdir(), 'clavis-mcp-')), 'clavis.lock') } }))
    closers.push(() => client.close())
    const r = (await client.callTool({ name: 'my_approvals', arguments: {} })) as { content: { text: string }[] }
    expect(r.content[0]!.text).toContain('No approvals')
  })
})
