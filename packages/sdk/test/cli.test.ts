import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { createApi } from '../../../engine/src/api/index.ts'
import { createEngine, type Engine } from '../../../engine/src/app.ts'
import { readConfig } from '../../../engine/src/config.ts'
import { wallet } from '../../../engine/test/fake-chain.ts'
import { callWith, publish, setSettings } from '../../../engine/test/settings-app.ts'
import { callApps, memoOne, memoTwo, World } from '../../../engine/test/world.ts'
import { base58encode, fromBase64, parseTransaction, readChecks, serializeTransaction, toBase64 } from '@clavis/core'
import { readTime, run } from '../src/cli.js'

const app = wallet('memo app')
const other = wallet('second app')
const dev = wallet('dev')
const world = new World()
let node: { url: string; close(): void }
let engine: Engine
let api: ReturnType<typeof createApi>
let apiUrl: string
let dir: string
let file: string
const headers = () => [...world.accounts].filter(([, a]) => a.data[0] === 3 && a.owner.startsWith('BPFLoaderUp')).map(([pda, a]) => ({ pda, slot: Number(new DataView(a.data.buffer, a.data.byteOffset).getBigUint64(4, true)), authority: a.data[12] ? base58encode(a.data.subarray(13, 45)) : null }))

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'clavis-cli-'))
  for (const [p, code] of [[app, memoOne()], [other, memoTwo()]] as const) world.deploy(p, world.upload(p, code, dev), dev)
  world.tick(5)
  node = await world.listen()
  engine = createEngine(readConfig({ CLAVIS_DATA_DIR: join(dir, 'data'), CLAVIS_WATCH: '0' }), { node: world.node(), model: null })
  api = createApi(engine)
  await new Promise<void>(r => api.server.listen(0, '127.0.0.1', r))
  apiUrl = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`
  await engine.watcher.start()
  await engine.pipeline.save(app)
  engine.pipeline.start()
})
afterAll(() => {
  api.close()
  engine.stop()
  node.close()
  rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  file = join(dir, 'clavis.lock')
  rmSync(file, { force: true })
})

async function clavis(args: string[], more: { answer?: string; stdin?: string } = {}) {
  let out = ''
  let err = ''
  const code = await run([...args, '--file', file, '--node', node.url, '--api', apiUrl], {
    out: t => void (out += `${t}\n`), err: t => void (err += `${t}\n`), env: {}, ...(more.answer !== undefined ? { ask: async () => more.answer! } : {}), ...(more.stdin !== undefined ? { stdin: () => more.stdin! } : {}),
  })
  return { code, out, err }
}

describe('the clavis command', () => {
  test('look, approve, list, check, lock', async () => {
    expect((await clavis(['look', app])).out).toMatch(/Can change it One wallet/)
    expect((await clavis(['check'])).code).toBe(2)
    expect((await clavis(['approve', app])).err).toMatch(/Add --yes/)
    expect((await clavis(['approve', app], { answer: 'no' })).code).toBe(1)
    const yes = await clavis(['approve', app, '--name', 'Memo', '--key', '--until', '30d'], { answer: 'yes' })
    expect(yes.code).toBe(0)
    expect(JSON.parse(readFileSync(file, 'utf8')).apps[0]).toMatchObject({ name: 'Memo', rule: { code: 'exact', key: true } })
    expect((await clavis(['list'])).out).toMatch(/only this version, same upgrade key, until 20/)
    expect(await clavis(['check'])).toMatchObject({ code: 0, out: expect.stringContaining('Your app is what you approved.') })
    const tx = toBase64(serializeTransaction(callApps([app])))
    for (const [arg, stdin] of [[tx], ['-', `${tx}\n`]] as [string, string?][]) {
      const r = await clavis(['lock', arg], stdin ? { stdin } : {})
      expect(r.code).toBe(0)
      expect(readChecks(parseTransaction(fromBase64(r.out.trim())))).toHaveLength(2)
    }
    const both = toBase64(serializeTransaction(callApps([app, other])))
    expect(await clavis(['lock', both])).toMatchObject({ code: 1, out: '', err: expect.stringContaining(`clavis look ${other}`) })
    expect((await clavis(['lock', both, '--allow-unknown'])).err).toContain(`Not approved and not locked: ${other}`)
    expect(JSON.parse((await clavis(['lock', both, '--json'])).out)).toMatchObject({ ok: false, code: 'not-approved', apps: [other] })
  })
  test('after a change: check fails, changes explains, approve accepts', async () => {
    await clavis(['approve', app, '--yes'])
    world.tick(60)
    world.upgrade(app, world.upload('next', memoTwo(), dev), dev)
    await engine.watcher.takeHeaders(headers(), true)
    expect(await clavis(['check'])).toMatchObject({ code: 1, out: expect.stringContaining('STOP') })
    const c = await clavis(['changes', app])
    expect(c.code).toBe(1)
    expect(c.out).toMatch(/new text/i)
    expect(await clavis(['lock', toBase64(serializeTransaction(callApps([app])))])).toMatchObject({ code: 1, out: '' })
    await clavis(['approve', app, '--yes', '--wait', '24h'])
    expect((await clavis(['list'])).out).toContain('newer code after 1 day')
    expect((await clavis(['changes', app])).out).toContain('Nothing changed')
    expect((await clavis(['remove', app])).code).toBe(0)
    expect((await clavis(['remove', app])).code).toBe(1)
  })
  test('settings: shown, approved, checked, and locked only as far as said', async () => {
    await engine.settings.learn(other)
    expect(await clavis(['settings', other])).toMatchObject({ code: 1, out: expect.stringContaining('no settings that can be read') })
    expect(await clavis(['approve', other, '--settings', '--yes'])).toMatchObject({ code: 2, err: expect.stringContaining('cannot be approved') })
    publish(world, other)
    setSettings(world, other)
    await engine.settings.learn(other)
    const shown = await clavis(['settings', other])
    expect(shown.out).toMatch(/trade fee +0\.3%/)
    expect(shown.out).toMatch(/paused +off/)
    const asked = await clavis(['approve', other, '--settings'], { answer: 'yes' })
    expect(asked.err).toMatch(/Settings\n[\s\S]*trade fee +0\.3%/)
    expect(asked.out).toContain('with one settings account')
    expect((await clavis(['list'])).out).toContain('same settings')
    const tx = (text?: string) => toBase64(serializeTransaction(callWith(other, undefined, text ? { text } : {})))
    expect((await clavis(['lock', tx()])).err).toContain('Settings are locked too.')
    // the code fits, the settings do not: no transaction, unless somebody says so, and then it is said
    const long = tx('x'.repeat(895))
    expect(await clavis(['lock', long])).toMatchObject({ code: 1, out: '' })
    const half = await clavis(['lock', long, '--code-only'])
    expect(half.code).toBe(0)
    expect(half.err).toContain('The settings did not fit and are not locked.')
    setSettings(world, other, { fee: 500 })
    const check = await clavis(['check'])
    expect(check).toMatchObject({ code: 1, out: expect.stringContaining('trade fee was 0.3%, now 5%') })
    expect((await clavis(['lock', long, '--code-only'])).code).toBe(1)
    // approving again keeps the settings without saying so again
    expect((await clavis(['approve', other, '--yes'])).out).toContain('with one settings account')
    expect((await clavis(['check'])).code).toBe(0)
  })
  test('wrong use is explained', async () => {
    expect((await run([], { out: () => {}, err: () => {}, env: {} }))).toBe(2)
    for (const a of [['nonsense'], ['look'], ['look', 'x'], ['approve', app, '--wait', 'soon'], ['lock', '%%%'], ['look', app, '--nope'], ['look', wallet('nothing')]]) {
      const r = await clavis(a)
      expect(r.code, a.join(' ')).toBe(2)
      expect(r.err.length).toBeGreaterThan(10)
    }
    writeFileSync(file, '{"clavis":1,"apps":[{}]}')
    expect(await clavis(['check'])).toMatchObject({ code: 2, err: expect.stringContaining('app 1') })
    expect(readTime('2w')).toBe(1_209_600)
  })
  test('the built command starts', async () => {
    const out = await new Promise<string>((done, fail) => execFile(process.execPath, [new URL('../dist/cli.js', import.meta.url).pathname, '--help'], (e, o) => (e ? fail(e) : done(o))))
    expect(out).toContain('clavis approve <app>')
  })
})
