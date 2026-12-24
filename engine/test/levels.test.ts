import { holderSignIn } from '@clavis/core'
import { base58encode } from '@clavis/core'
import { ed25519 } from '@noble/curves/ed25519'
import { sha256 } from '@noble/hashes/sha256'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { type Api, createApi } from '../src/api/index.ts'
import { createEngine, type Engine } from '../src/app.ts'
import { readConfig } from '../src/config.ts'
import { oldMessage } from '../src/levels/members.ts'
import { wallName } from '../src/levels/names.ts'
import { amountsOf, rankOf } from '../src/levels/table.ts'
import { reasonOf, tryReplay } from '../src/program/replay.ts'
import { offCurve, wallet } from './fake-chain.ts'
import { memoOne, memoTwo, World } from './world.ts'

const enc = new TextEncoder()
/** A person with a key made for this test. */
const person = (name: string) => {
  const secret = sha256(enc.encode(`test wallet ${name}`))
  return { wallet: base58encode(ed25519.getPublicKey(secret)), sign: (text: string) => Buffer.from(ed25519.sign(enc.encode(text), secret)).toString('base64') }
}
type Person = ReturnType<typeof person>
const now = () => Math.floor(Date.now() / 1000)
const LATCH = 250_000
const BOLT = 1_000_000
const GATE = 5_000_000
const KEYSTONE = 10_000_000
const APP = wallet('app')
const TEAM_APP = wallet('team app')
const DEV = wallet('dev')

interface Bench {
  chain: World
  engine: Engine
  api: Api
  posts: { url: string; body: any }[]
  pushes: any[]
  call(method: string, path: string, body?: unknown, pass?: string, ip?: string): Promise<{ status: number; body: any; headers: Headers }>
  enter(p: Person, holds?: number): Promise<string>
  look(): Promise<void>
}
const open: (() => void)[] = []
afterEach(() => open.splice(0).forEach(f => f()))

async function bench(env: Record<string, string> = {}, run = false): Promise<Bench> {
  const dir = mkdtempSync(join(tmpdir(), 'clavis-levels-'))
  const chain = new World()
  chain.time = now() - 3600
  for (const p of [APP, TEAM_APP]) chain.deploy(p, chain.upload(p, memoOne(), DEV), DEV)
  const engine = createEngine(readConfig({ CLAVIS_DATA_DIR: dir, CLAVIS_WATCH: '0', CLAVIS_TOKEN_MINT: chain.mint, CLAVIS_SITE_URL: 'https://clavislock.app', ...env }), { node: chain.node(), model: null })
  const posts: Bench['posts'] = []
  const pushes: any[] = []
  const api = createApi(engine, {
    post: async (url, raw) => {
      const body = JSON.parse(raw)
      posts.push({ url, body })
      return { status: 200, text: body.challenge ?? 'ok' }
    },
    push: async (_, body) => (pushes.push(JSON.parse(body)), { status: 201 }),
  })
  await new Promise<void>(r => api.server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`
  await engine.watcher.start()
  for (const p of [APP, TEAM_APP]) await engine.pipeline.save(p)
  if (run) {
    engine.pipeline.start()
    engine.levels.start()
  }
  open.push(() => {
    api.close()
    engine.stop()
    rmSync(dir, { recursive: true, force: true })
  })
  const b: Bench = {
    chain, engine, api, posts, pushes,
    async call(method, path, body, pass, ip = '9.9.9.9') {
      const r = await fetch(base + path, { method, headers: { 'x-forwarded-for': ip, ...(pass ? { 'x-clavis-holder': pass } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      const text = await r.text()
      return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null }
    },
    async enter(p, holds) {
      if (holds !== undefined) chain.give(p.wallet, holds)
      const at = now()
      const r = await b.call('POST', '/v1/holder', { wallet: p.wallet, at, signature: p.sign(holderSignIn(p.wallet, at, 'clavislock.app')) }, undefined, `10.0.0.${Math.floor(Math.random() * 250)}`)
      if (r.status !== 200) throw new Error(JSON.stringify(r.body))
      return r.body.pass as string
    },
    look: () => engine.watcher.takeHeaders([...chain.accounts].filter(([, a]) => a.data[0] === 3 && a.owner.startsWith('BPFLoaderUp')).map(([pda, a]) => ({ pda, slot: Number(new DataView(a.data.buffer, a.data.byteOffset).getBigUint64(4, true)), authority: a.data[12] ? base58encode(a.data.subarray(13, 45)) : null })), true),
  }
  return b
}
const until = async (what: () => unknown, ms = 30_000) => {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('waited too long')
    await new Promise(r => setTimeout(r, 40))
  }
}
/** Moves the clocks of one member back, as if time had passed. */
const later = (e: Engine, wallet: string, seconds: number) => e.db.prepare('update members set checked_at = checked_at - @s, tried_at = tried_at - @s, lower_at = lower_at - @s where wallet = @w').run({ s: seconds, w: wallet })
const ada = person('ada')
const ben = person('ben')

describe('the table of levels', () => {
  test('amounts come from the host, and a wrong setting falls back', () => {
    expect(amountsOf({ levels: '', perkAmount: '' })).toEqual([250_000n, 1_000_000n, 5_000_000n, 10_000_000n])
    expect(amountsOf({ levels: '1,2,3,4', perkAmount: '9' })).toEqual([1n, 2n, 3n, 4n])
    for (const bad of ['1,2,3', '4,3,2,1', '1,1,2,3', 'a,b,c,d', '0,1,2,3', '-1,1,2,3']) expect(amountsOf({ levels: bad, perkAmount: '' })[1]).toBe(1_000_000n)
    expect(amountsOf({ levels: '', perkAmount: '1000' })).toEqual([250n, 1000n, 5000n, 10_000n])
    const a = amountsOf({ levels: '', perkAmount: '' })
    expect([249_999, 250_000, 999_999, 1_000_000, 5_000_000, 10_000_000].map(n => rankOf(a, BigInt(n) * 10n ** 6n, 6))).toEqual([0, 1, 1, 2, 3, 4])
    expect(rankOf(a, 250_000n * 10n ** 6n - 1n, 6)).toBe(0)
  })
  test('without a token there are no levels anywhere', async () => {
    const b = await bench({ CLAVIS_TOKEN_MINT: '' })
    expect((await b.call('GET', '/v1/levels')).body).toMatchObject({ on: false })
    expect((await b.call('GET', '/v1/holder')).status).toBe(404)
    expect((await b.call('POST', '/v1/holder', {})).status).toBe(404)
    expect((await b.call('GET', '/v1/radar')).status).toBe(200)
  })
})

describe('signing in', () => {
  test('the text says what it does, and each level gets its room', async () => {
    const text = holderSignIn(ada.wallet, 1, 'clavislock.app')
    expect(text).toContain('It moves nothing')
    expect(text).toContain('Site: clavislock.app')
    const b = await bench({ CLAVIS_REQUESTS_PER_MINUTE: '20' })
    for (const [n, level, room] of [[LATCH, 'latch', 3], [BOLT, 'bolt', 10], [GATE, 'gate', 25], [KEYSTONE, 'keystone', 50]] as const) {
      const p = person(`room ${level}`)
      const pass = await b.enter(p, n)
      const home = (await b.call('GET', '/v1/holder', undefined, pass)).body
      expect(home).toMatchObject({ wallet: p.wallet, level, room, held: String(n) })
      let ok = 0
      for (let i = 0; i < 70; i++) ok += (await b.call('GET', '/v1/feed', undefined, pass, `7.7.${room}.1`)).status === 200 ? 1 : 0
      expect(ok).toBe(room === 3 ? ok : 70)
      if (room === 3) expect(ok).toBeLessThan(64)
    }
    await expect(b.enter(person('poor'), LATCH - 1)).rejects.toThrow(/not-enough/)
    await expect(b.enter(person('nothing'))).rejects.toThrow(/not-enough/)
  })

  test('the text of sites that are still open in a browser works, a text for another site does not', async () => {
    const b = await bench()
    b.chain.give(ada.wallet, BOLT)
    const at = now()
    const send = (signature: string, more: object = {}) => b.call('POST', '/v1/holder', { wallet: ada.wallet, at, signature, ...more })
    expect((await send(ada.sign(oldMessage(ada.wallet, at)))).status).toBe(200)
    expect((await send(ada.sign(holderSignIn(ada.wallet, at, 'evil.example')))).status).toBe(400)
    expect((await send(ben.sign(holderSignIn(ada.wallet, at, 'clavislock.app')))).status).toBe(400)
    expect((await send(ada.sign(holderSignIn(ada.wallet, at - 700, 'clavislock.app')), { at: at - 700 })).status).toBe(400)
    for (const bad of [null, {}, { wallet: 1 }, { wallet: ada.wallet, at: '1', signature: [] }]) expect((await b.call('POST', '/v1/holder', bad)).status).toBe(400)
  })

  test('a pass from before there were levels keeps working, and the balance is read right after', async () => {
    const b = await bench()
    b.chain.give(ada.wallet, KEYSTONE)
    const pass = await b.enter(ada)
    b.engine.db.prepare('delete from members').run()
    // the same kind of pass, for a wallet the engine has no line about
    expect((await b.call('GET', '/v1/holder', undefined, pass)).body.level).toBe('bolt')
    await b.engine.levels.members.round()
    expect((await b.call('GET', '/v1/holder', undefined, pass)).body.level).toBe('keystone')
    const again = await b.enter(ben, BOLT)
    b.engine.db.prepare('delete from members where wallet = ?').run(ben.wallet)
    b.chain.give(ben.wallet, 0)
    expect((await b.call('GET', '/v1/holder', undefined, again)).body.level).toBe('bolt')
    await b.engine.levels.members.round()
    expect((await b.call('GET', '/v1/holder', undefined, again)).body.level).toBeNull()
  })

  test('forged, changed and old passes open nothing', async () => {
    const b = await bench()
    const pass = await b.enter(ada, KEYSTONE)
    const [w, end, mac] = pass.split('.') as [string, string, string]
    const flip = mac.slice(0, -1) + (mac.endsWith('0') ? '1' : '0')
    const bad = [`${w}.${end}.${flip}`, `${ben.wallet}.${end}.${mac}`, `${w}.${Number(end) + 999}.${mac}`, `${w}.${end}`, `${w}.${end}.`, `${w}.${end}.${mac}.x`, `${w}.1e99.${mac}`, `${w}.NaN.${mac}`, 'x'.repeat(5000), '..', '', `${w}.${end}.${mac.toUpperCase()}`]
    for (const p of bad)
      for (const [m, path] of [['GET', '/v1/holder'], ['DELETE', '/v1/holder'], ['GET', '/v1/holder/tests'], ['GET', '/v1/holder/stream'], ['POST', '/v1/holder/refresh']] as const) expect((await b.call(m, path, undefined, p, `3.3.3.${bad.indexOf(p)}`)).status, `${m} ${path} ${p.slice(0, 20)}`).toBe(401)
    expect((await b.call('GET', '/v1/holder', undefined, pass)).status).toBe(200)
  })
})

describe('levels follow the balance', () => {
  test('a lower balance counts when it was read twice, the settings stay, and more brings it back', async () => {
    const b = await bench()
    const { members } = b.engine.levels
    const moved: string[] = []
    const real = members.onLevel
    members.onLevel = (w, from, to) => (moved.push(`${from}>${to}`), real(w, from, to))
    const pass = await b.enter(ada, GATE)
    expect((await b.call('PUT', '/v1/holder/picks', { programs: [APP] }, pass)).status).toBe(200)
    b.chain.give(ada.wallet, LATCH)
    await members.refresh(ada.wallet)
    expect(members.rank(ada.wallet)).toBe(3)
    // asked again at once it is still one bad answer
    await members.refresh(ada.wallet)
    expect(members.rank(ada.wallet)).toBe(3)
    later(b.engine, ada.wallet, 60)
    await members.round()
    expect(members.rank(ada.wallet)).toBe(1)
    const home = (await b.call('GET', '/v1/holder', undefined, pass)).body
    expect(home).toMatchObject({ level: 'latch', next: { level: 'bolt', missing: String(BOLT - LATCH) } })
    expect(home.picks).toHaveLength(1)
    expect(home.wallets.filter((w: any) => w.active)).toHaveLength(0)
    expect((await b.call('PUT', '/v1/holder/picks', { programs: [APP] }, pass)).body.error).toMatchObject({ code: 'level' })
    b.chain.give(ada.wallet, GATE)
    await members.refresh(ada.wallet)
    expect(members.rank(ada.wallet)).toBe(3)
    expect(moved).toEqual(['0>3', '3>1', '1>3'])
  })

  test('a node that does not search by owner is asked for the usual account', async () => {
    const b = await bench()
    const { members } = b.engine.levels
    b.chain.broken = m => (m === 'getTokenAccountsByOwner' ? Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32010, message: 'not searched here' } }) : null)
    b.chain.give(ada.wallet, GATE)
    await b.enter(ada, GATE)
    expect(members.rank(ada.wallet)).toBe(3)
    // less in the usual account is no proof that the wallet holds less
    b.chain.give(ada.wallet, 0)
    for (let i = 0; i < 3; i++) {
      later(b.engine, ada.wallet, 90)
      await members.refresh(ada.wallet)
    }
    expect(members.rank(ada.wallet)).toBe(3)
    // somebody new is asked to come back, and not told that the wallet is empty
    const at = now()
    const r = await b.call('POST', '/v1/holder', { wallet: ben.wallet, at, signature: ben.sign(holderSignIn(ben.wallet, at, 'clavislock.app')) })
    expect([r.status, r.body.error.code]).toEqual([503, 'busy'])
    // when the search works again, the level follows
    b.chain.broken = null
    for (let i = 0; i < 3; i++) {
      later(b.engine, ada.wallet, 90)
      await members.refresh(ada.wallet)
    }
    expect(members.rank(ada.wallet)).toBe(0)
  }, 30_000)

  test('a node that fails, is behind or lies once takes no level away', async () => {
    const b = await bench()
    const { members } = b.engine.levels
    await b.enter(ada, BOLT)
    b.chain.broken = () => new Response('no', { status: 503 })
    for (let i = 0; i < 3; i++) {
      later(b.engine, ada.wallet, 90_000)
      await members.refresh(ada.wallet, 0)
    }
    expect(members.rank(ada.wallet)).toBe(2)
    b.chain.broken = () => Response.json({ jsonrpc: '2.0', id: 1, result: {} })
    await members.refresh(ada.wallet, 0)
    expect(members.rank(ada.wallet)).toBe(2)
    b.chain.broken = null
    // an answer from before the last one
    const slot = b.chain.slot
    b.chain.give(ada.wallet, 0)
    b.chain.slot = slot - 5000
    for (let i = 0; i < 3; i++) {
      await members.refresh(ada.wallet)
      later(b.engine, ada.wallet, 90)
    }
    expect(members.rank(ada.wallet)).toBe(2)
    b.chain.slot = slot + 100
    // lower once, right again after that
    await members.refresh(ada.wallet)
    b.chain.give(ada.wallet, BOLT)
    later(b.engine, ada.wallet, 60)
    await members.round()
    expect(b.engine.levels.members.get(ada.wallet)).toMatchObject({ level: 2, lower_at: null })
  }, 90_000)

  test('balances are read again on their own, a few at a time, and forgotten holders go', async () => {
    const b = await bench()
    const { members } = b.engine.levels
    await b.enter(ada, BOLT)
    const asked = () => b.chain.asked.getTokenAccountsByOwner ?? 0
    const n = asked()
    await members.round()
    expect(asked()).toBe(n)
    later(b.engine, ada.wallet, 4 * 3600 + 5)
    await members.round()
    expect(asked()).toBe(n + 1)
    // before a long piece of work the balance is only asked for when the last answer is older than a few minutes
    await members.fresh(ada.wallet)
    expect(asked()).toBe(n + 1)
    later(b.engine, ada.wallet, 700)
    await members.fresh(ada.wallet)
    expect(asked()).toBe(n + 2)
    b.chain.give(ada.wallet, 0)
    for (let i = 0; i < 2; i++) {
      later(b.engine, ada.wallet, 5 * 3600)
      await members.refresh(ada.wallet)
    }
    expect(members.rank(ada.wallet)).toBe(0)
    b.engine.db.prepare('update members set seen_at = seen_at - 40 * 86400').run()
    await members.round()
    expect(members.get(ada.wallet)).toBeUndefined()
  })
})

describe('votes', () => {
  test('count what a wallet holds at the count, so moving tokens counts once', async () => {
    const b = await bench()
    const { votes } = b.engine.levels
    const [pa, pb] = [await b.enter(ada, KEYSTONE), await b.enter(ben, LATCH)]
    expect((await b.call('PUT', '/v1/holder/vote', { program: APP }, pa)).body.vote).toMatchObject({ weight: 5 })
    await b.call('PUT', '/v1/holder/vote', { program: TEAM_APP }, pb)
    let r = (await votes.round(true))!
    expect(r.apps.map(a => [a.program, a.votes])).toEqual([[APP, 5], [TEAM_APP, 1]])
    // everything goes to the second wallet, which signs in and votes with it too
    b.chain.give(ada.wallet, 0)
    b.chain.give(ben.wallet, KEYSTONE)
    const p2 = await b.enter(ben)
    await b.call('PUT', '/v1/holder/vote', { program: APP }, p2)
    r = (await votes.round(true))!
    expect(r).toMatchObject({ voters: 1, apps: [{ program: APP, votes: 5, voters: 1 }] })
    // one vote for each wallet, and taking it back works
    await b.call('PUT', '/v1/holder/vote', { program: null }, p2)
    expect((await votes.round(true))!.apps).toEqual([])
    expect((await b.call('PUT', '/v1/holder/vote', { program: ada.wallet }, p2)).status).toBe(400)
    expect((await b.call('PUT', '/v1/holder/vote', { program: 'x' }, p2)).status).toBe(400)
  })

  test('the apps on top are read first, also when they change', async () => {
    const b = await bench()
    const pass = await b.enter(ada, LATCH)
    await b.call('PUT', '/v1/holder/vote', { program: APP }, pass)
    await b.engine.levels.votes.round(true)
    expect((await b.call('GET', '/v1/levels')).body.round.apps[0]).toMatchObject({ app: { program: APP }, votes: 1 })
    const place = (kind: string, key: string) => (b.engine.db.prepare('select priority from jobs where kind = ? and key = ?').get(kind, key) as { priority: number } | undefined)?.priority
    expect(place('history', APP)).toBe(-1)
    for (const p of [TEAM_APP, APP]) {
      b.chain.tick(60)
      b.chain.upgrade(p, b.chain.upload(`next ${p}`, memoTwo(), DEV), DEV)
    }
    await b.look()
    expect([place('save', APP), place('save', TEAM_APP)]).toEqual([-1, 1])
    // a new start of the engine remembers the last count
    expect([...b.engine.pipeline.first]).toEqual([APP])
  })

  test('when no node answers the last count stays', async () => {
    const b = await bench()
    const pass = await b.enter(ada, BOLT)
    await b.call('PUT', '/v1/holder/vote', { program: APP }, pass)
    await b.engine.levels.votes.round(true)
    b.chain.broken = () => new Response('no', { status: 503 })
    expect(await b.engine.levels.votes.round(true)).toBeNull()
    expect((await b.call('GET', '/v1/levels')).body.round.apps).toHaveLength(1)
  }, 60_000)
})

describe('names on the wall', () => {
  test('the filter decides alone', async () => {
    const b = await bench()
    b.engine.db.prepare("update programs set name = 'Harbor Swap', used = 9 where program = ?").run(APP)
    const ok = ['Blue Heron', 'north star 7', 'Mika', 'Raccoon', 'Therapist', 'Classic Cars', 'Grape Juice', 'Peacock9']
    for (const n of ok) expect(wallName(b.engine.db, n).name, n).toBe(n)
    const bad = ['', 'ab', 'x'.repeat(21), 'a.b', 'evil.com', 'https evil', 'go to www', 'Clavis', 'C1av1s', 'the clavis team', 'SIVALC', 'Jupiter', 'Jup1ter', 'Harbor Swap', 'H4rb0r Sw4p', 'Admin', 'Official', 'support', 'TeamKeystone x'.slice(0, 13), 'Кlavis', 'Blué', '\u{1F600}'.repeat(3), '12345', 'aaaaaah', 'Raydium Fan', 'line\nbreak', '\u202Eabc', 'a\u200Bbcd', 'So11111111111111111112', null, 5, {}, 'fuck', 'f u c k', 'FuCk1ng', 'h1tler', 'N4zi boy', 'K1KE']
    for (const n of bad) expect(() => wallName(b.engine.db, n), String(n)).toThrow()
  })

  test('only Keystone has one, a taken one is refused, and it hides when the level falls', async () => {
    const b = await bench()
    const [pa, pb, pc] = [await b.enter(ada, KEYSTONE), await b.enter(ben, KEYSTONE), await b.enter(person('cy'), GATE)]
    expect((await b.call('PUT', '/v1/holder/name', { name: 'Blue Heron' }, pa)).body.name).toBe('Blue Heron')
    expect((await b.call('PUT', '/v1/holder/name', { name: 'b1ue  her0n' }, pb)).body.error.code).toBe('taken')
    expect((await b.call('PUT', '/v1/holder/name', { name: 'Night Owl' }, pc)).body.error.code).toBe('level')
    expect((await b.call('GET', '/v1/levels')).body.wall).toEqual([{ name: 'Blue Heron', card: null, since: expect.any(Number) }])
    await b.call('PUT', '/v1/holder/card', { on: true }, pa)
    const { id } = (await b.call('GET', '/v1/holder', undefined, pa)).body.card
    const card = await b.call('GET', `/v1/cards/${id}`)
    expect(card.body).toEqual({ id, level: 'keystone', title: 'Keystone', name: 'Blue Heron', since: expect.any(Number) })
    expect(JSON.stringify(card.body)).not.toContain(ada.wallet)
    b.chain.give(ada.wallet, LATCH)
    for (let i = 0; i < 2; i++) {
      await b.engine.levels.members.refresh(ada.wallet)
      later(b.engine, ada.wallet, 60)
    }
    expect((await b.call('GET', '/v1/levels')).body.wall).toEqual([])
    expect((await b.call('GET', `/v1/cards/${id}`)).body).toMatchObject({ level: 'latch', name: null })
    await b.call('PUT', '/v1/holder/card', { on: false }, pa)
    expect((await b.call('GET', `/v1/cards/${id}`)).status).toBe(404)
    for (const x of ['null', '%00', "' or 1=1", 'x'.repeat(12)]) expect((await b.call('GET', `/v1/cards/${encodeURIComponent(x)}`)).status).toBe(404)
  })
})

/** A transaction of a wallet that pays with the test app: it really runs, and Solana's record says what was paid. */
const pay = (b: Bench, who: string, program = APP) =>
  b.chain.tx(program, [who], enc.encode('hello'), { preBalances: [10 ** 9, 0], postBalances: [10 ** 9 - 10 ** 8, 0], preTokenBalances: [], postTokenBalances: [{ accountIndex: 0, mint: wallet('coin'), owner: who, uiTokenAmount: { amount: '500', decimals: 2 } }] } as any)

describe('the wallet watch', () => {
  test('reads the apps, keeps the last swaps, and runs them on new code as soon as it is there', async () => {
    const b = await bench({}, true)
    b.chain.accounts.set(ada.wallet, { owner: '11111111111111111111111111111111', data: new Uint8Array(), lamports: 10 ** 9 })
    const first = pay(b, ada.wallet)
    // sent by somebody else, with the wallet only mentioned
    b.chain.tx(TEAM_APP, [ben.wallet, ada.wallet], enc.encode('spam'))
    const pass = await b.enter(ada, BOLT)
    await b.call('POST', '/v1/holder/alerts', { url: 'https://hooks.example/ada' }, pass)
    const detail = async () => (await b.call('GET', `/v1/holder/wallets/${ada.wallet}`, undefined, pass)).body
    b.engine.levels.wallets.plan()
    await until(async () => (await detail()).swaps?.[0]?.state === 'ready')
    let d = await detail()
    expect(d.used.map((u: any) => u.app.program)).toEqual([APP])
    expect(d.swaps[0]).toMatchObject({ signature: first, swap: true, state: 'ready', tests: [], real: [{ symbol: 'SOL', amount: '-100000000' }, { symbol: null, amount: '500', decimals: 2 }] })
    b.chain.tick(60)
    b.chain.upgrade(APP, b.chain.upload('new', memoTwo(), DEV), DEV)
    await b.look()
    await until(async () => (await detail()).swaps[0].tests.length)
    d = await detail()
    expect(d.changedWeek).toBeGreaterThanOrEqual(0)
    expect(d.swaps[0].tests[0]).toMatchObject({ ran: true, mode: 'whole', same: true, app: { program: APP }, code: { state: 'live' }, before: { ok: true }, after: { ok: true } })
    await until(() => b.posts.some(p => p.body.topic === 'tests'))
    const told = b.posts.filter(p => p.body.type === 'holder').map(p => `${p.body.topic} ${p.body.title}`)
    expect(told.some(t => /^wallet .* has new code$/.test(t))).toBe(true)
    expect(told.some(t => /^tests Your last swaps on the new code/.test(t))).toBe(true)
    expect(b.posts.find(p => p.body.topic === 'wallet')!.body.data.wallets).toEqual([ada.wallet])
    // the same transaction and code are never run twice, whoever asks
    const runs = b.engine.db.prepare('select count(*) n from runs').get()
    await b.engine.levels.tests.run(`swaps|${APP}|${b.engine.pipeline.hashAt(APP, (b.engine.db.prepare('select slot from programs where program = ?').get(APP) as any).slot)}|2`)
    expect(b.engine.db.prepare('select count(*) n from runs').get()).toEqual(runs)
    // a busy wallet: newer swaps push out older ones, but not the one that has a result
    const put = b.engine.db.prepare("insert into swaps (wallet, signature, slot, time, program, swap, state, body) values (?, ?, ?, ?, ?, 1, 'cannot', '{\"real\":[],\"why\":\"x\"}')")
    for (let i = 1; i <= 15; i++) put.run(ada.wallet, `later ${i}`, 10 ** 9 + i, now(), APP)
    ;(b.engine.levels.wallets as unknown as { queue(w: string): void }).queue(ada.wallet)
    const left = (b.engine.db.prepare('select signature from swaps where wallet = ? order by slot').all(ada.wallet) as { signature: string }[]).map(s => s.signature)
    expect(left).toHaveLength(13)
    expect(left.slice(0, 2)).toEqual([first, 'later 4'])
  })

  test('a level gives room for so many wallets, the rest waits', async () => {
    const b = await bench()
    const pass = await b.enter(ada, GATE)
    const add = (address: string, label?: string) => b.call('POST', '/v1/holder/wallets', { address, label }, pass)
    expect((await add(ben.wallet, 'Desk <b>one</b>')).body.wallets[1]).toMatchObject({ address: ben.wallet, label: 'Desk bone' + 'b', active: true })
    expect((await add(wallet('third'))).status).toBe(200)
    expect((await add(wallet('fourth'))).body.error.code).toBe('full')
    expect((await add(APP)).body.error.code).toBe('is-app')
    expect((await add('nonsense')).body.error.code).toBe('bad-address')
    b.chain.give(ada.wallet, BOLT)
    for (let i = 0; i < 2; i++) {
      await b.engine.levels.members.refresh(ada.wallet)
      later(b.engine, ada.wallet, 60)
    }
    const home = (await b.call('GET', '/v1/holder', undefined, pass)).body
    expect(home.wallets.map((w: any) => [w.own, w.active])).toEqual([[true, true], [false, false], [false, false]])
    expect([...b.engine.levels.wallets.tracked().keys()]).toEqual([ada.wallet])
    expect((await b.call('DELETE', `/v1/holder/wallets/${ben.wallet}`, undefined, pass)).body.wallets).toHaveLength(2)
    expect(b.engine.db.prepare('select count(*) n from tracked where wallet = ?').get(ben.wallet)).toEqual({ n: 0 })
  })

  test('Latch gets the weekly report of its own wallet, and nothing else', async () => {
    const b = await bench({}, true)
    pay(b, ada.wallet)
    const pass = await b.enter(ada, LATCH)
    b.engine.levels.wallets.plan()
    await until(async () => (await b.call('GET', '/v1/holder', undefined, pass)).body.reports.length)
    const home = (await b.call('GET', '/v1/holder', undefined, pass)).body
    const report = (await b.call('GET', `/v1/holder/reports/${home.reports[0].id}`, undefined, pass)).body
    expect(report).toMatchObject({ kind: 'week', numbers: { apps: 1, changeable: 1, changed: 0 }, headline: 'The app you used did not change' })
    expect((await b.call('POST', '/v1/holder/wallets', { address: ben.wallet }, pass)).body.error.code).toBe('level')
    expect(b.engine.db.prepare('select count(*) n from swaps').get()).toEqual({ n: 0 })
    // one a week, not one a minute
    b.engine.levels.reports.plan()
    expect((await b.call('GET', '/v1/holder', undefined, pass)).body.reports).toHaveLength(1)
    b.engine.db.prepare('update members set report_at = report_at - 8 * 86400').run()
    b.engine.levels.reports.plan()
    expect((await b.call('GET', '/v1/holder', undefined, pass)).body.reports).toHaveLength(2)
  })
})

describe('the radar', () => {
  const known = (b: Bench) => {
    b.engine.db.prepare("update programs set name = 'Harbor', name_source = 'security', used = 50 where program = ?").run(TEAM_APP)
    // the list of keys is kept for half a minute
    Object.assign(b.engine.levels.radar, { kept: undefined })
  }

  test('a new app that the key of a known team deployed is news, one that was handed over is not', async () => {
    const b = await bench({}, true)
    known(b)
    const pass = await b.enter(ada, GATE)
    await b.call('POST', '/v1/holder/alerts', { url: 'https://hooks.example/ada', topics: ['radar'] }, pass)
    const stranger = wallet('stranger')
    const [own, given, other] = [wallet('launch'), wallet('given'), wallet('unknown')]
    b.chain.deploy(own, b.chain.upload('own', memoTwo(), DEV), DEV)
    b.chain.deploy(other, b.chain.upload('other', memoTwo(), stranger), stranger)
    b.chain.deploy(given, b.chain.upload('given', memoTwo(), stranger), stranger)
    await b.look()
    b.chain.tick(30)
    const { programDataAddress } = await import('@clavis/core')
    b.chain.hand(programDataAddress(given), stranger, DEV)
    await b.look()
    const live = async () => (await b.call('GET', '/v1/radar', undefined, pass)).body
    await until(async () => (await live()).items.length === 2)
    const items = (await live()).items
    expect(items.map((i: any) => [i.kind, i.apps[0].app.program]).sort()).toEqual([['handed', given], ['launch', own]])
    expect(items[0].known[0].name).toBe('Harbor')
    await until(() => b.posts.some(p => p.body.topic === 'radar'))
    expect(b.posts.filter(p => p.body.topic === 'radar').map(p => p.body.title)).toEqual(['A new app from the key of Harbor'])
    // everybody else sees it a day later, and hears that
    const open = (await b.call('GET', '/v1/radar')).body
    expect(open).toMatchObject({ delay: 86_400, items: [] })
    b.engine.db.prepare('update events set time = time - 90000').run()
    expect((await b.call('GET', '/v1/radar')).body.items).toHaveLength(2)
  })

  test('apps that were deployed before the radar was there are sorted at the start, by who signed', async () => {
    const b = await bench()
    known(b)
    const [own, given, old] = [wallet('own before'), wallet('given before'), wallet('old one')]
    const put = b.engine.db.prepare("insert into events (kind, program, slot, time, seen, from_key, to_key) values ('new', ?, ?, ?, ?, ?, ?)")
    for (const [p, from, age] of [[own, DEV, 2], [given, null, 2], [old, DEV, 90]] as const) {
      b.chain.deploy(p, b.chain.upload(p, memoTwo(), DEV), DEV)
      b.engine.db.prepare('insert into programs (program, pda, slot, authority, first_seen) values (?, ?, ?, ?, ?)').run(p, `data ${p}`, b.chain.slot, DEV, now() - age * 86_400)
      put.run(p, b.chain.slot, now() - age * 86_400, now(), from, DEV)
    }
    b.engine.levels.radar.catchUp()
    expect(b.engine.levels.radar.radar(true).items.map(i => [i.kind, i.apps[0]!.app.program])).toEqual([['launch', own]])
    const waiting = b.engine.db.prepare("select e.program from jobs j join events e on e.id = j.key where j.kind = 'keymove'").all() as { program: string }[]
    expect(waiting.map(w => w.program)).toEqual([given])
  })

  test('answers for a holder are never kept for somebody else', async () => {
    const b = await bench()
    const pass = await b.enter(ada, GATE)
    for (const path of ['/v1/radar', '/v1/keys', '/v1/holder', `/v1/holder/wallets/${ada.wallet}`, '/v1/holder/tests']) {
      const r = await b.call('GET', path, undefined, pass)
      expect(r.status).toBe(200)
      expect(r.headers.get('cache-control'), path).toBe('no-store')
      expect(r.headers.get('etag'), path).toBeNull()
    }
    const latch = await b.enter(ben, LATCH)
    expect((await b.call('GET', '/v1/radar', undefined, latch)).body.delay).toBe(86_400)
  })

  test('a team wallet that needs fewer people is noticed, a first look and a broken answer are not news', async () => {
    const b = await bench()
    const { radar } = b.engine.levels
    const [vault, squad] = [offCurve('vault'), wallet('squad')]
    b.engine.db.prepare("update programs set authority = ?, name = 'Harbor', used = 5 where program = ?").run(vault, APP)
    const team = { kind: 'team', address: vault, needed: 3, members: 5, delaySeconds: 0, wallet: squad, service: 'Squads v4' }
    b.engine.db.prepare("insert into holders values (?, 'team', ?, 1)").run(vault, JSON.stringify(team))
    const put = (needed: number, people: string[]) => {
      const d = Buffer.alloc(8 + 64 + 2 + 4 + 16 + 1 + 1 + 4 + people.length * 33)
      d.writeUInt16LE(needed, 72)
      d.writeUInt32LE(people.length, 96)
      people.forEach((p, i) => d.set(sha256(enc.encode(p)), 100 + i * 33))
      b.chain.accounts.set(squad, { owner: 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf', data: new Uint8Array(d) })
    }
    put(3, ['a', 'b', 'c', 'd', 'e'])
    expect(await radar.readRules()).toBe(0)
    b.chain.accounts.delete(squad)
    expect(await radar.readRules()).toBe(0)
    put(2, ['a', 'b', 'c', 'd', 'e'])
    expect(await radar.readRules()).toBe(1)
    put(2, ['a', 'b', 'c', 'd', 'x'])
    expect(await radar.readRules()).toBe(1)
    expect(await radar.readRules()).toBe(0)
    const items = radar.keys(true).items
    expect(items[1]).toMatchObject({ kind: 'rules', people: false, from: { needed: 3 }, to: { needed: 2, members: 5 }, count: 1 })
    expect(items[0]).toMatchObject({ kind: 'rules', people: true })
    expect(b.engine.levels.view.summary(APP).key).toMatchObject({ needed: 2 })
  })
})

describe('tests before new code goes live, and deep tests', () => {
  /** Transactions of the app as the engine finds them in blocks. */
  const samples = (b: Bench, n: number) => {
    for (let i = 0; i < n; i++) pay(b, b.chain.slot % 2 ? ben.wallet : wallet(`user ${i}`))
  }
  test('an upload that fits one app is tested, and nothing runs again when it goes live', async () => {
    const b = await bench({}, true)
    const one = person('own key')
    b.engine.db.prepare('update programs set used = 40').run()
    // the app has a key of its own, so its upload can only be for this app
    const { programDataAddress } = await import('@clavis/core')
    b.chain.hand(programDataAddress(APP), DEV, one.wallet)
    await b.look()
    samples(b, 6)
    const { takeBlock } = await import('../src/usage.ts')
    for (const t of b.chain.txs.filter(t => t.transaction.message.accountKeys.includes(APP) && !t.transaction.message.accountKeys[0]!.startsWith('BPF')).slice(-6)) takeBlock(b.engine.db, t.slot, { blockTime: t.blockTime, transactions: [t as any] })
    const pass = await b.enter(ada, GATE)
    await b.call('PUT', '/v1/holder/picks', { programs: [APP] }, pass)
    await b.call('POST', '/v1/holder/alerts', { url: 'https://hooks.example/ada', topics: ['tests'] }, pass)
    const upload = b.chain.upload('soon', memoTwo(), one.wallet)
    b.engine.watcher.takeUploads([])
    b.engine.watcher.takeUploads([{ address: upload, authority: one.wallet, size: memoTwo().length } as any])
    await b.engine.pipeline.upload(upload)
    await b.engine.pipeline.upload(upload)
    const tests = async () => (await b.call('GET', '/v1/holder/tests', undefined, pass)).body
    await until(async () => (await tests()).early[0]?.done)
    const [early] = (await tests()).early
    expect(early).toMatchObject({ app: { program: APP }, code: { state: 'waiting' }, tried: 6, ran: 6, same: 6, failed: 0 })
    await until(() => b.posts.some(p => /tested before it goes live/.test(p.body.title ?? '')))
    const runs = () => (b.engine.db.prepare('select count(*) n from runs where from_hash <> to_hash').get() as { n: number }).n
    const before = runs()
    b.chain.tick(60)
    b.chain.upgrade(APP, upload, one.wallet)
    b.engine.db.prepare('update uploads set gone = 1 where address = ?').run(upload)
    await b.look()
    await until(async () => (await tests()).deep[0]?.done)
    expect((await tests()).deep[0]).toMatchObject({ kind: 'change', base: false, differs: 0, failed: 0 })
    expect((await tests()).deep[0].ran).toBeGreaterThanOrEqual(6)
    expect((b.engine.db.prepare('select count(*) n, count(distinct program || from_hash || to_hash || signature) d from runs').get() as any)).toMatchObject({ n: (b.engine.db.prepare('select count(*) n from runs').get() as any).n })
    expect(runs()).toBeGreaterThanOrEqual(before)
    // somebody with a lower level sees nothing of it
    const low = await b.enter(ben, BOLT)
    expect((await b.call('GET', '/v1/holder/tests', undefined, low)).body).toMatchObject({ early: [], deep: [], open: [] })
  }, 90_000)

  test('a test that never came to an end goes back in line at the start, a done one does not', async () => {
    const b = await bench()
    const up = b.engine.db.prepare('insert into uploads (address, size, first_seen, last_seen, gone) values (?, 5000, 1, 1, ?)')
    const plan = b.engine.db.prepare("insert into early (upload, program, from_hash, to_hash, made_at, done) values (?, ?, 'a', 'b', ?, ?)")
    for (const [name, gone, done] of [['half', 0, 0], ['gone', 1, 0], ['done', 0, 1]] as const) {
      up.run(name, gone)
      plan.run(name, APP, now(), done)
    }
    b.engine.levels.tests.resume()
    expect(b.engine.db.prepare("select key from jobs where kind = 'test'").all()).toEqual([{ key: 'early|half' }])
    // nobody has the level, so the plan is forgotten and made again when somebody does
    await b.engine.levels.tests.run('early|half')
    expect(b.engine.db.prepare("select 1 from early where upload = 'half'").get()).toBeUndefined()
  })

  test('Keystone keeps one app under test, and gets a report about it', async () => {
    const b = await bench({}, true)
    samples(b, 5)
    const pass = await b.enter(ada, KEYSTONE)
    expect((await b.call('PUT', '/v1/holder/focus', { program: APP }, pass)).body.focus.program).toBe(APP)
    await until(async () => {
      b.engine.levels.reports.plan()
      return (await b.call('GET', '/v1/holder', undefined, pass)).body.reports.some((r: any) => r.kind === 'app')
    })
    const deep = (await b.call('GET', '/v1/holder/tests', undefined, pass)).body.deep[0]
    expect(deep).toMatchObject({ kind: 'week', base: true, ran: 5, same: 5 })
    b.engine.levels.tests.plan()
    expect(b.engine.db.prepare('select count(*) n from deep').get()).toEqual({ n: 1 })
    b.engine.db.prepare('update deep set made_at = made_at - 8 * 86400').run()
    b.engine.levels.tests.plan()
    expect(b.engine.db.prepare('select count(*) n from deep').get()).toEqual({ n: 2 })
  })

  test('Keystone goes first in the queue, and a level that fell stops the work', async () => {
    const b = await bench()
    const tests = b.engine.levels.tests as any
    expect([4, 3, 2, 1].map(l => tests.place(l))).toEqual([0, 2, 4, 6])
    const pass = await b.enter(ada, GATE)
    await b.call('PUT', '/v1/holder/picks', { programs: [APP] }, pass)
    tests.deep(APP, 'a'.repeat(64), 'b'.repeat(64), 'change', null, 3)
    const id = (b.engine.db.prepare('select id from deep').get() as { id: number }).id
    b.chain.give(ada.wallet, LATCH)
    later(b.engine, ada.wallet, 3600)
    await b.engine.levels.members.refresh(ada.wallet)
    later(b.engine, ada.wallet, 60)
    await b.engine.levels.tests.run(`deep|${id}`)
    expect(b.engine.db.prepare('select count(*) n from deep').get()).toEqual({ n: 0 })
    expect(b.engine.db.prepare('select count(*) n from runs').get()).toEqual({ n: 0 })
  })
})

describe('what everybody sees of the tests', () => {
  test('only changes with a result count, and the numbers are the real ones', async () => {
    const b = await bench()
    b.engine.db.prepare('update programs set used = 3 where program = ?').run(APP)
    const event = b.engine.db.prepare("insert into events (kind, program, slot, time, seen) values ('change', ?, ?, ?, ?)")
    const [one, two] = [Number(event.run(APP, 5, now(), now()).lastInsertRowid), Number(event.run(APP, 6, now(), now()).lastInsertRowid)]
    const put = b.engine.db.prepare('insert into replays (event, body, made_at) values (?, ?, ?)')
    put.run(one, JSON.stringify([{ same: true }, { same: false }, { same: null }]), now())
    put.run(two, JSON.stringify([{ same: null }]), now())
    expect((await b.call('GET', '/v1/levels')).body.tested).toMatchObject([{ event: one, app: { program: APP }, ran: 2, same: 1 }])
  })

  test('accounts that a transaction makes itself are not there when it runs again', async () => {
    const b = await bench()
    const [there, made] = [wallet('there'), wallet('made')]
    for (const a of [there, made]) b.chain.accounts.set(a, { owner: '11111111111111111111111111111111', data: new Uint8Array(3) })
    const tx = { slot: 9, blockTime: now(), transaction: { signatures: ['s'], message: { accountKeys: [there, made], instructions: [] } }, meta: { err: null, preBalances: [5, 0], postBalances: [2, 3] } }
    const shot = await b.engine.pipeline.trials.gather(tx as never)
    expect(typeof shot === 'string' ? shot : shot.accounts.map(a => a.address)).toEqual([there])
  })
})

describe('what was paid and received', () => {
  test('a payment in tokens shows on both versions, and a reason is plain when nothing runs', async () => {
    const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
    const { addressBytes } = await import('@clavis/core')
    const [mint, from, to] = [wallet('coin'), wallet('from'), wallet('to')]
    const holder = (owner: string, amount: bigint) => {
      const d = new Uint8Array(165)
      d.set(addressBytes(mint), 0)
      d.set(addressBytes(owner), 32)
      new DataView(d.buffer).setBigUint64(64, amount, true)
      d[108] = 1
      return d
    }
    const data = new Uint8Array(9)
    data[0] = 3
    new DataView(data.buffer).setBigUint64(1, 250n, true)
    const keys = [ada.wallet, from, to, TOKEN, APP]
    const tx: any = {
      slot: 5, blockTime: now(), meta: { err: null, innerInstructions: [], preTokenBalances: [{ accountIndex: 1, mint, owner: ada.wallet, uiTokenAmount: { amount: '900', decimals: 2 } }] },
      transaction: { signatures: ['sig'], message: { accountKeys: keys, header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 2 }, instructions: [{ programIdIndex: 3, accounts: [1, 2, 0], data: base58encode(data) }, { programIdIndex: 4, accounts: [0], data: base58encode(enc.encode('hello')) }] } },
    }
    const input = { program: APP, tx, accounts: [{ address: from, lamports: 2_039_280n, owner: TOKEN, executable: false, data: holder(ada.wallet, 900n) }, { address: to, lamports: 2_039_280n, owner: TOKEN, executable: false, data: holder(ben.wallet, 0n) }], codes: [], before: memoOne(), after: memoTwo(), slot: 400_000_000, time: 1_800_000_000 }
    const r = tryReplay(input).result!
    expect(r).toMatchObject({ mode: 'whole', same: true, before: { ok: true, moves: [{ owner: ada.wallet, mint, amount: '-250', decimals: 2 }] } })
    expect(r.after.moves).toEqual(r.before.moves)
    // the account that receives is gone
    const gone = tryReplay({ ...input, accounts: [input.accounts[0]!], tx: { ...tx, transaction: { ...tx.transaction, message: { ...tx.transaction.message, instructions: tx.transaction.message.instructions.slice(0, 1) } } } })
    expect(gone).toMatchObject({ result: null })
    expect(gone.why).not.toBeNull()
  })
  test('errors become plain reasons', () => {
    expect(reasonOf('Slippage tolerance exceeded', false)).toBe('price')
    expect(reasonOf('custom program error: 0x1771', false, 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')).toBe('price')
    expect(reasonOf('custom program error: 0x1771', false, APP)).toBe('refused')
    expect(reasonOf('The program expected this account to be already initialized: AccountNotInitialized', false)).toBe('accounts')
    expect(reasonOf('anything', true)).toBe('flash')
    expect(reasonOf('Transaction expired', false)).toBe('time')
    expect(reasonOf(null, false)).toBe('refused')
  })
})

describe('nobody reads what belongs to somebody else', () => {
  test('reports, wallets, alerts and settings answer only to their own pass', async () => {
    const b = await bench()
    const [pa, pb] = [await b.enter(ada, KEYSTONE), await b.enter(ben, KEYSTONE)]
    await b.call('POST', '/v1/holder/wallets', { address: wallet('secret one'), label: 'Secret' }, pa)
    const hook = (await b.call('POST', '/v1/holder/alerts', { url: 'https://hooks.example/ada' }, pa)).body
    b.engine.db.prepare('insert into tracked_apps values (?, ?, 1, 1, 1)').run(ada.wallet, APP)
    const report = b.engine.levels.reports.week(ada.wallet)
    expect((await b.call('GET', `/v1/holder/reports/${report}`, undefined, pa)).status).toBe(200)
    for (const [m, path, body] of [
      ['GET', `/v1/holder/reports/${report}`, undefined], ['GET', `/v1/holder/wallets/${wallet('secret one')}`, undefined], ['PUT', `/v1/holder/alerts/${hook.id}`, { topics: ['radar'] }], ['DELETE', `/v1/holder/alerts/${hook.id}`, undefined],
    ] as const) {
      expect((await b.call(m, path, body, pb)).status, path).toBe(404)
      expect((await b.call(m, path, body)).status, path).toBe(401)
    }
    // no name in a body or an address changes who asks
    const r = await b.call('PUT', '/v1/holder/card', { on: true, wallet: ada.wallet, member: ada.wallet }, pb)
    expect(r.body.wallet).toBe(ben.wallet)
    expect(b.engine.levels.members.get(ada.wallet)!.card).toBeNull()
    // the secret of a holder's webhook opens nothing on the address for everybody
    const res = await b.call('GET', `/v1/webhooks/${hook.id}`)
    expect(res.status).toBe(404)
    const text = JSON.stringify([(await b.call('GET', '/v1/holder', undefined, pb)).body, (await b.call('GET', '/v1/levels')).body, (await b.call('GET', '/v1/status')).body])
    for (const secret of [wallet('secret one'), 'Secret', ada.wallet, 'hooks.example']) expect(text).not.toContain(secret)
  })

  test('remove everything really removes it, and every pass ends', async () => {
    const b = await bench({}, true)
    pay(b, ada.wallet)
    const pass = await b.enter(ada, KEYSTONE)
    await b.call('PUT', '/v1/holder/name', { name: 'Blue Heron' }, pass)
    await b.call('PUT', '/v1/holder/vote', { program: APP }, pass)
    await b.call('PUT', '/v1/holder/picks', { programs: [APP] }, pass)
    await b.call('POST', '/v1/holder/wallets', { address: ben.wallet, label: 'other' }, pass)
    await b.call('POST', '/v1/holder/alerts', { url: 'https://hooks.example/ada' }, pass)
    b.engine.levels.wallets.plan()
    await until(() => (b.engine.db.prepare('select count(*) n from tracked where read_at is not null').get() as { n: number }).n === 2)
    b.engine.levels.reports.week(ada.wallet)
    const at = now()
    const signature = ada.sign(holderSignIn(ada.wallet, at, 'clavislock.app'))
    expect((await b.call('DELETE', '/v1/holder', undefined, pass)).body).toEqual({ removed: true })
    for (const t of b.engine.db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]) {
      if (['jobs', 'uploads', 'holders', 'programs', 'events'].includes(t.name)) continue
      const rows = JSON.stringify(b.engine.db.prepare(`select * from ${t.name}`).all())
      for (const x of [ada.wallet, ben.wallet, 'hooks.example', 'Blue Heron']) expect(rows.includes(x), `${t.name} has ${x.slice(0, 6)}`).toBe(false)
    }
    expect((await b.call('GET', '/v1/holder', undefined, pass)).status).toBe(401)
    // the text that was signed before does not bring it back
    expect((await b.call('POST', '/v1/holder', { wallet: ada.wallet, at, signature })).status).toBe(400)
    await new Promise(r => setTimeout(r, 1100))
    expect((await b.call('GET', '/v1/holder', undefined, await b.enter(ada))).body).toMatchObject({ level: 'keystone', name: null, vote: null })
  })
})

describe('kind limits', () => {
  test('changes and new wallets are paced, and the answer says when to go on', async () => {
    const b = await bench({ CLAVIS_REQUESTS_PER_MINUTE: '100000' })
    const pass = await b.enter(ada, KEYSTONE)
    const seen: number[] = []
    let text = ''
    for (let i = 0; i < 9; i++) seen.push((await b.call('POST', '/v1/holder/wallets', { address: wallet(`w ${i}`) }, pass)).status)
    for (let i = 0; i < 9 && !text; i++) {
      await b.call('DELETE', `/v1/holder/wallets/${wallet(`w ${i}`)}`, undefined, pass)
      const r = await b.call('POST', '/v1/holder/wallets', { address: wallet(`more ${i}`) }, pass)
      if (r.status === 429) text = r.body.error.message
    }
    expect(seen.every(s => s === 200)).toBe(true)
    expect(text).toMatch(/^One moment\. The next change fits in \d+ (minutes|seconds)\.$/)
    let slow = 0
    for (let i = 0; i < 80; i++) slow += (await b.call('PUT', '/v1/holder/vote', { program: APP }, pass, `8.8.8.${i}`)).status === 429 ? 1 : 0
    expect(slow).toBeGreaterThan(10)
    // another holder is not held up by that
    const other = await b.enter(ben, LATCH)
    expect((await b.call('PUT', '/v1/holder/vote', { program: APP }, other)).status).toBe(200)
  })
  test('large and strange bodies are refused', async () => {
    const b = await bench()
    const pass = await b.enter(ada, KEYSTONE)
    const send = (path: string, body: unknown, method = 'PUT') => b.call(method, path, body, pass)
    expect((await send('/v1/holder/picks', { programs: Array(6).fill(0).map((_, i) => wallet(String(i))) })).status).toBe(400)
    expect((await send('/v1/holder/picks', { programs: 'x' })).status).toBe(400)
    expect((await send('/v1/holder/picks', { programs: [APP, APP] })).body.picks).toHaveLength(1)
    expect((await send('/v1/holder/picks', { programs: [{ toString: 1 }] })).status).toBe(400)
    expect((await send('/v1/holder/focus', { program: "' or 1=1 --" })).status).toBe(400)
    expect((await send('/v1/holder/alerts', { url: 'https://127.0.0.1/x' }, 'POST')).status).toBe(400)
    expect((await send('/v1/holder/alerts', { url: 'http://hooks.example/x' }, 'POST')).status).toBe(400)
    expect((await send('/v1/holder/alerts', { topics: ['everything'], url: 'https://hooks.example/x' }, 'POST')).status).toBe(400)
    expect((await send('/v1/holder/alerts', { topics: [], url: 'https://hooks.example/x' }, 'POST')).status).toBe(400)
    expect((await send('/v1/holder/name', null)).status).toBe(400)
    await b.call('PUT', '/v1/holder/name', { name: 'x'.repeat(9000) }, pass).then(r => expect(r.status).toBe(413), () => {})
  })
})

describe('the live stream', () => {
  test('is for Keystone, carries the radar, and ends when the level falls or everything is removed', async () => {
    const b = await bench()
    const low = await b.enter(ben, GATE)
    expect((await b.call('GET', '/v1/holder/stream', undefined, low)).status).toBe(403)
    const pass = await b.enter(ada, KEYSTONE)
    const base = `http://127.0.0.1:${(b.api.server.address() as AddressInfo).port}`
    const listen = async () => {
      const res = await fetch(`${base}/v1/holder/stream`, { headers: { 'x-clavis-holder': pass } })
      let text = ''
      const done = (async () => {
        for await (const c of res.body as any) text += Buffer.from(c).toString()
      })().catch(() => {})
      return { status: res.status, read: () => text, done }
    }
    const s = await listen()
    for (const l of b.engine.levels.listeners) l('radar', { hello: 1 })
    await until(() => s.read().includes('"hello":1'))
    expect(s.read()).toContain('event: radar')
    const more = await Promise.all([1, 2, 3, 4].map(listen))
    expect(more.map(m => m.status)).toEqual([200, 200, 200, 200])
    expect((await b.call('GET', '/v1/holder/stream', undefined, pass)).status).toBe(429)
    await b.call('DELETE', '/v1/holder', undefined, pass)
    await Promise.all([s, ...more].map(x => x.done))
    expect(s.read()).toContain('event: end')
  })
})
