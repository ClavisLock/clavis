import { mkdtempSync, rmSync } from 'node:fs'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { Fairness, visitor } from '../src/api/http.ts'
import { type Api, createApi } from '../src/api/index.ts'
import type { Post } from '../src/api/outside.ts'
import { createEngine, type Engine } from '../src/app.ts'
import { readConfig } from '../src/config.ts'
import { UPLOADS_A_DAY } from '../src/pipeline.ts'
import { Lab } from '../src/program/lab.ts'
import { analyse } from '../src/program/findings.ts'
import { buildProgram } from './build.ts'
import { FakeChain, wallet } from './fake-chain.ts'

const app = wallet('app')
const team = wallet('team')
const v1 = buildProgram({ instructions: ['Swap', 'Deposit', 'Withdraw'], numbers: [25], filler: 60 })
const v2 = buildProgram({ instructions: ['Swap', 'Deposit', 'Withdraw', 'SetAdmin'], numbers: [30], filler: 60 })
const other = buildProgram({ instructions: ['Mint', 'Burn'], numbers: [7], filler: 5 })

let chain: FakeChain
let engine: Engine
let api: Api
let dir: string
let port: number
let post: Post
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'clavis-attack-'))
  chain = new FakeChain()
  chain.deploy(app, chain.upload('one', v1, team), team)
  engine = createEngine(readConfig({ CLAVIS_DATA_DIR: dir, CLAVIS_WATCH: '0', CLAVIS_REQUESTS_PER_MINUTE: '100000' }), { node: chain.node(), model: null })
  post = async (_, raw) => ({ status: 200, text: JSON.parse(raw).challenge ?? 'ok' })
  api = createApi(engine, { post: (...a) => post(...a) })
  await new Promise<void>(r => api.server.listen(0, '127.0.0.1', r))
  port = (api.server.address() as AddressInfo).port
  await engine.watcher.start()
  await engine.pipeline.save(app)
})
afterEach(() => {
  api.close()
  engine.stop()
  rmSync(dir, { recursive: true, force: true })
})
const send = (path: string, body: unknown, from = '9.9.9.9') => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-forwarded-for': from } })

describe('uploads somebody else hands to a key', () => {
  const warnings = () => (engine.db.prepare("select count(*) n from events where kind = 'upload'").get() as { n: number }).n
  const look = async (name: string, code: Uint8Array) => {
    const address = chain.upload(name, code, team)
    engine.db.prepare('insert or ignore into uploads (address, authority, size, first_seen, last_seen) values (?, ?, ?, 1, 1)').run(address, team, code.length)
    await engine.pipeline.upload(address)
    return engine.db.prepare('select match, matched_at from uploads where address = ?').get(address) as { match: string | null; matched_at: number | null }
  }
  test('an empty upload or a foreign program names no app and warns nobody', async () => {
    expect((await look('empty', new Uint8Array(4000))).match).toBeNull()
    expect((await look('foreign', other)).match).toBeNull()
    expect((await look('half', v2.slice(0, v2.length >> 1))).match).toBeNull()
    expect(warnings()).toBe(0)
  })
  test('the next version of the app does, but a pile of them is not a pile of alerts', async () => {
    expect((await look('real', v2)).match).toBe(app)
    expect(warnings()).toBe(1)
    for (let i = 0; i < 8; i++) await look(`more${i}`, v2)
    expect(warnings()).toBe(UPLOADS_A_DAY)
  })
})

describe('a visitor who wants to break the engine', () => {
  test('a stream nobody reads is closed, the others go on', async () => {
    const lazy: Socket = connect(port, '127.0.0.1')
    lazy.on('error', () => {})
    lazy.pause()
    lazy.write('GET /v1/stream HTTP/1.1\r\nhost: x\r\nx-forwarded-for: 6.6.6.6\r\n\r\n')
    const stop = new AbortController()
    const good = await fetch(`http://127.0.0.1:${port}/v1/stream`, { signal: stop.signal })
    let read = 0
    void (async () => { for await (const c of good.body as unknown as AsyncIterable<Uint8Array>) read += c.length })().catch(() => {})
    await new Promise(r => setTimeout(r, 200))
    const sockets = () => new Promise<number>(r => api.server.getConnections((_, n) => r(n)))
    const before = await sockets()
    const id = Number(engine.db.prepare("insert into events (kind, program, slot, time, seen, live, to_key, from_key) values ('key', ?, 5, 1, 1, 1, ?, ?)").run(app, team, app).lastInsertRowid)
    engine.db.prepare('update programs set name = ? where program = ?').run('x'.repeat(200_000), app)
    for (let i = 0; i < 80; i++) {
      for (const l of engine.listeners) l({ id } as never, 'seen')
      await new Promise(r => setTimeout(r, 5))
    }
    await new Promise(r => setTimeout(r, 400))
    expect(await sockets()).toBeLessThan(before)
    expect(read).toBeGreaterThan(10_000_000)
    stop.abort()
    lazy.destroy()
  })
  test('one network cannot fill the disk, and another one is not held back by it', async () => {
    const big = { url: 'https://hooks.example.org/a', programs: Array.from({ length: 500 }, (_, i) => wallet(`w${i}`)) }
    const codes: number[] = []
    for (let i = 0; i < 400 && codes.at(-1) !== 429; i++) codes.push((await send('/v1/webhooks', big)).status)
    expect(codes.at(-1)).toBe(429)
    expect(codes.length).toBeGreaterThan(100)
    expect((await send('/v1/webhooks', big, '8.8.8.8')).status).toBe(201)
  }, 60_000)
  test('a crawl over the pages of all apps goes through the site and still counts as one visitor', async () => {
    const strict = createApi({ ...engine, config: { ...engine.config, siteSecret: 'long secret', requestsPerMinute: 60 } })
    await new Promise<void>(r => strict.server.listen(0, '127.0.0.1', r))
    const at = `http://127.0.0.1:${(strict.server.address() as AddressInfo).port}/v1/apps/${app}`
    const open = async (visitor: string, secret = 'long secret') => (await fetch(at, { headers: { 'x-clavis-site': secret, 'x-clavis-visitor': visitor, 'x-forwarded-for': '1.1.1.1' } })).status
    const codes = await Promise.all(Array.from({ length: 200 }, () => open('6.6.6.6')))
    expect(codes.filter(c => c === 429).length).toBeGreaterThan(90)
    expect(await open('5.5.5.5')).toBe(200)
    // without the secret nobody can speak for another visitor
    const lies = await Promise.all(Array.from({ length: 60 }, (_, i) => open(`4.4.4.${i}`, 'wrong')))
    expect(lies.filter(c => c === 429).length).toBeGreaterThan(20)
    strict.close()
  })
  test('apps nobody uses wait behind real changes, and that line has an end', async () => {
    const put = engine.db.prepare('insert into programs (program, pda, slot, authority, first_seen) values (?, ?, 9, null, 1)')
    const many = Array.from({ length: 500 }, (_, i) => wallet(`small${i}`))
    for (const [i, p] of many.entries()) put.run(p, `pda${i}`)
    for (const p of many) await engine.pipeline.asked(p)
    const waiting = engine.db.prepare("select min(priority) best, count(*) n from jobs where kind = 'save'").get() as { best: number; n: number }
    expect(waiting.best).toBeGreaterThan(1)
    expect(waiting.n).toBeLessThan(320)
  })
  test('dead webhooks do not hold up the good ones', async () => {
    const hang = new Set<string>()
    post = async (url, raw) => {
      const b = JSON.parse(raw)
      if (b.challenge) return { status: 200, text: b.challenge }
      if (url.includes('dead')) await new Promise(r => setTimeout(r, 3000))
      else hang.add(url)
      if (url.includes('dead')) throw new Error('no answer')
      return { status: 200, text: 'ok' }
    }
    for (let i = 0; i < 100; i++) await send('/v1/webhooks', { url: `https://dead${i}.example.org/`, programs: [app] }, `7.7.7.${i}`)
    engine.db.prepare("update subscriptions set failures = 3").run()
    await send('/v1/webhooks', { url: 'https://good.example.org/', programs: [app] })
    const id = Number(engine.db.prepare("insert into events (kind, program, slot, time, seen, live, to_key, from_key) values ('key', ?, 6, 1, 1, 1, ?, ?)").run(app, team, app).lastInsertRowid)
    for (const l of engine.listeners) l({ id } as never, 'seen')
    await new Promise(r => setTimeout(r, 1500))
    expect([...hang]).toEqual(['https://good.example.org/'])
  }, 30_000)
  test('a network counts once, however the address is written', () => {
    const of = (ip: string) => visitor({ headers: { 'x-forwarded-for': `1.1.1.1, ${ip}` }, socket: {} } as never, 1)
    expect(new Set(['2001:db8::1', '2001:db8::2:3', '2001:0db8:0:0:5:6:7:8', '2001:DB8:0:0::9'].map(of)).size).toBe(1)
    expect(of('2001:db8:0:1::1')).not.toBe(of('2001:db8::1'))
    expect(of('5.6.7.8')).toBe('5.6.7.8')
    let t = 0
    const day = new Fairness(1000, () => t, 1440)
    expect(day.take('a', 1000)).toBe(0)
    expect(day.take('a', 500)).toBe(43_200)
    t += 43_200_000
    expect(day.take('a', 500)).toBe(0)
  })
})

describe('program files made to break the reader', () => {
  test('300 damaged files: each is read or refused, quickly', () => {
    let seed = 7
    const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n
    let slowest = 0
    for (let i = 0; i < 300; i++) {
      const bad = new Uint8Array(i % 5 === 0 ? v2.slice(0, rnd(v2.length)) : v2)
      // headers and tables are where a reader trusts the file most
      for (let k = 0; k < 1 + rnd(12) && bad.length; k++) bad[k % 2 ? rnd(Math.min(bad.length, 400)) : bad.length - 1 - rnd(Math.min(bad.length, 900))] = [0, 255, 127, rnd(256)][rnd(4)]!
      const t = performance.now()
      try {
        analyse(bad)
      } catch (e) {
        expect(e).toBeInstanceOf(Error)
        expect((e as Error).name).not.toBe('RangeError')
      }
      slowest = Math.max(slowest, performance.now() - t)
    }
    expect(slowest).toBeLessThan(1500)
  }, 60_000)
  test('a lab that got a damaged file still works for the next one', async () => {
    const lab = new Lab()
    const bad = new Uint8Array(v2)
    bad.fill(255, 40, 64)
    const [a, b] = [engine.store.put(bad), engine.store.put(v2)]
    await expect(lab.analyse(engine.store.path(a.hash))).rejects.toThrow()
    expect((await lab.analyse(engine.store.path(b.hash))).instructions.length).toBeGreaterThan(0)
    lab.close()
  })
  test('a worker that rests is stopped, and the next file starts a new one', async () => {
    const lab = new Lab(60_000, 50)
    const { hash } = engine.store.put(v2)
    const first = await lab.analyse(engine.store.path(hash))
    await new Promise(r => setTimeout(r, 300))
    expect((lab as unknown as { child: unknown }).child).toBeNull()
    expect(await lab.analyse(engine.store.path(hash))).toEqual(first)
    lab.close()
  })
})
