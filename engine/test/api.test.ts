import { base58encode, makeApproval, newTeam, nextRevision, SyncKey, teamMessage, type FeedEvent } from '@clavis/core'
import { ed25519 } from '@noble/curves/ed25519'
import { sha256 } from '@noble/hashes/sha256'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { RETRY, sign } from '../src/api/alerts.ts'
import { badgeSvg, badgeText } from '../src/api/badge.ts'
import { Fairness, visitor } from '../src/api/http.ts'
import { type Api, createApi } from '../src/api/index.ts'
import { checkTarget, isPublicAddress, outsidePost, type Post, publicAddresses } from '../src/api/outside.ts'
import { oldMessage as holderMessage } from '../src/levels/members.ts'
import { createEngine, type Engine } from '../src/app.ts'
import { readConfig } from '../src/config.ts'
import { buildProgram } from './build.ts'
import { FakeChain, wallet } from './fake-chain.ts'

const app = wallet('app')
const dev = wallet('dev')
const v1 = buildProgram({ instructions: ['Swap', 'Deposit'], numbers: [25], filler: 40 })
const v2 = buildProgram({ instructions: ['Swap', 'Deposit', 'SetAdmin'], numbers: [30], filler: 40 })

let chain: FakeChain
let engine: Engine
let api: Api
let base: string
let dir: string
let posts: { url: string; body: any; raw: string; headers: Record<string, string> }[]
let answer: (body: any) => { status: number; text: string }
let pushes: { target: any; body: any }[]
let pushStatus = 201

async function begin(env: Record<string, string> = {}) {
  dir = mkdtempSync(join(tmpdir(), 'clavis-api-'))
  chain = new FakeChain()
  chain.deploy(app, chain.upload('one', v1, dev), dev)
  engine = createEngine(readConfig({ CLAVIS_DATA_DIR: dir, CLAVIS_WATCH: '0', CLAVIS_TRUSTED_PROXIES: '1', ...env }), { node: chain.node(), model: null })
  posts = []
  pushes = []
  pushStatus = 201
  answer = b => ({ status: 200, text: b.challenge ?? 'ok' })
  const post: Post = async (url, raw, headers) => {
    const body = JSON.parse(raw)
    posts.push({ url, body, raw, headers })
    return answer(body)
  }
  api = createApi(engine, { post, push: async (target, body) => (pushes.push({ target, body: JSON.parse(body) }), { status: pushStatus }) })
  await new Promise<void>(r => api.server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`
  await engine.watcher.start()
  await engine.pipeline.save(app)
}
beforeEach(() => begin())
afterEach(() => {
  api.close()
  engine.stop()
  rmSync(dir, { recursive: true, force: true })
})
const restart = async (env: Record<string, string>) => {
  api.close()
  engine.stop()
  rmSync(dir, { recursive: true, force: true })
  await begin(env)
}
const get = async (path: string, headers: Record<string, string> = {}) => {
  const r = await fetch(base + path, { headers })
  return { status: r.status, headers: r.headers, body: (await r.json()) as any }
}
const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
  return { status: r.status, body: (await r.json()) as any }
}
const until = async (what: () => unknown, ms = 20_000) => {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('waited too long')
    await new Promise(r => setTimeout(r, 25))
  }
}
const headers = () => [...chain.accounts].filter(([, a]) => a.data[0] === 3 && a.owner.startsWith('BPFLoaderUp')).map(([pda, a]) => ({ pda, slot: Number(new DataView(a.data.buffer, a.data.byteOffset).getBigUint64(4, true)), authority: a.data[12] ? base58encode(a.data.subarray(13, 45)) : null }))
async function changeIt(code = v2) {
  chain.tick(60)
  chain.upgrade(app, chain.upload(`v ${chain.slot}`, code, dev), dev)
  await engine.watcher.takeHeaders(headers(), true)
}

describe('reading', () => {
  test('an answer that did not change is not sent twice', async () => {
    const ask = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers, cache: 'no-store' })
    for (const path of ['/v1/feed', `/v1/apps/${app}/changes`, '/v1/token', `/v1/badge/${app}.svg`]) {
      const first = await ask(path)
      const tag = first.headers.get('etag')!
      expect(tag, path).toMatch(/^W\/"[\w-]{22}"$/)
      const again = await ask(path, { 'if-none-match': `"other", ${tag}` })
      expect(again.status, path).toBe(304)
      expect(await again.text()).toBe('')
      expect(again.headers.get('etag')).toBe(tag)
      expect(again.headers.get('access-control-allow-origin')).toBe('*')
      expect((await ask(path, { 'if-none-match': 'W/"something-else"' })).status, path).toBe(200)
    }
    const before = (await ask('/v1/feed')).headers.get('etag')!
    chain.deploy(app, chain.upload('etag', v2, dev), dev)
    await engine.watcher['news']()
    expect((await ask('/v1/feed', { 'if-none-match': before })).status).toBe(200)
    // errors and answers for one caller are never kept
    for (const path of ['/v1/changes/99999', '/v1/alerts/key', '/health']) {
      const r = await ask(path)
      expect(r.headers.get('etag'), path).toBeNull()
      expect(r.headers.get('cache-control'), path).toBe('no-store')
    }
  })
  test('app, feed, change, search, badge, status', async () => {
    engine.pipeline.start()
    const stream = await fetch(`${base}/v1/stream?apps=${app}`)
    const reader = stream.body!.getReader()
    await changeIt()
    await until(() => engine.db.prepare("select 1 from explanations").get() && !engine.db.prepare("select 1 from jobs where kind in ('compare', 'replay', 'explain')").get())
    const feed = (await get('/v1/feed?kinds=change')).body
    expect(feed).toMatchObject({ next: null, events: [{ kind: 'change', state: 'ready', level: 'control', headline: 'New instruction SetAdmin, the number 25 became 30' }] })
    const id = feed.events[0].id
    const c = (await get(`/v1/changes/${id}`)).body
    expect(c.comparison.instructions.added).toEqual(['SetAdmin'])
    expect(c.explanation.sentences.every((s: any) => s.evidence.every((e: string) => c.explanation.evidence.some((x: any) => x.id === e)))).toBe(true)
    expect(c.from.source).toBe('chain')
    const a = (await get(`/v1/apps/${app}`)).body
    expect(a).toMatchObject({ program: app, known: true, closed: false, key: { kind: 'wallet' }, format: 3 })
    expect(a.instructions.map((i: any) => i.name)).toEqual(['Deposit', 'SetAdmin', 'Swap'])
    expect((await get(`/v1/apps/${app}/compare?from=${c.from.slot}`)).body).toMatchObject({ level: 'control', between: 1 })
    expect((await get(`/v1/apps/${app}/compare?from=${c.from.slot + 1}`)).status).toBe(404)
    expect((await get(`/v1/apps?ids=${app},${wallet('nothing')}`)).body.apps.map((x: any) => x.known)).toEqual([true, false])
    expect((await get(`/v1/search?q=${app.slice(0, 6)}`)).body.apps[0].program).toBe(app)
    expect((await get('/v1/search?q=%25')).body.apps).toEqual([])
    expect((await get('/v1/status')).body).toMatchObject({ apps: 1, compared: 1 })
    let text = ''
    while (!text.includes('event: ready')) text += new TextDecoder().decode((await reader.read()).value)
    expect(text).toContain('event: seen')
    await reader.cancel()
    const svg = await (await fetch(`${base}/v1/badge/${app}.svg?theme=dark`)).text()
    expect(svg).toMatch(/^<svg/)
  })
  test('pages of the feed follow each other without gaps or repeats', async () => {
    const put = engine.db.prepare("insert into events (kind, program, slot, time, seen, live) values ('change', ?, ?, ?, 1, 1)")
    for (let i = 0; i < 25; i++) put.run(app, 1000 + i, 5000 + Math.floor(i / 5))
    const seen: number[] = []
    let next: string | null = ''
    while (next !== null) {
      const p: any = (await get(`/v1/feed?limit=7${next ? `&before=${next}` : ''}`)).body
      seen.push(...p.events.map((e: FeedEvent) => e.id))
      next = p.next
    }
    expect(seen).toHaveLength(25)
    expect(new Set(seen).size).toBe(25)
  })
  test('wrong questions get a clear answer', async () => {
    for (const [path, status] of [['/v1/apps/nonsense', 400], [`/v1/apps/${wallet('nothing')}`, 404], ['/v1/feed?kinds=x', 400], ['/v1/feed?before=1;drop', 400], ['/v1/changes/99999', 404], ['/v1/feed?limit=0', 400], ['/nothing', 404], ['/v1/apps/%E0%A4%A', 404], ['/v1/teams/x', 404]] as const) {
      const r = await get(path)
      expect(r.status, path).toBe(status)
      expect(r.body.error.message.length).toBeGreaterThan(10)
    }
    expect((await send('POST', '/v1/feed', {})).status).toBe(405)
    expect((await send('POST', '/v1/node', '{broken')).status).toBe(400)
    expect((await send('POST', '/v1/node', { pad: 'x'.repeat(20_000) }).catch(() => ({ status: 413 }))).status).toBe(413)
  })
})

describe('fairness', () => {
  test('a visitor who asks too fast waits a little, others do not', async () => {
    await restart({ CLAVIS_REQUESTS_PER_MINUTE: '5' })
    const ask = (ip: string) => get('/v1/feed', { 'x-forwarded-for': ip })
    for (let i = 0; i < 5; i++) expect((await ask('9.9.9.9')).status).toBe(200)
    const r = await ask('9.9.9.9')
    expect(r.status).toBe(429)
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await ask('8.8.4.4')).status).toBe(200)
    // made up entries in front of the real one change nothing
    expect((await ask('1.2.3.4, 9.9.9.9')).status).toBe(429)
  })
  test('the bucket refills', () => {
    let t = 0
    const f = new Fairness(60, () => t)
    for (let i = 0; i < 60; i++) expect(f.take('a', 1)).toBe(0)
    expect(f.take('a', 1)).toBe(1)
    t = 2000
    expect(f.take('a', 1)).toBe(0)
  })
  test('one IPv6 network counts once', () => {
    const at = (ip: string) => visitor({ headers: { 'x-forwarded-for': ip }, socket: {} } as any, 1)
    expect(at('2a00:1:2:3:4:5:6:7')).toBe(at('2a00:1:2:3:ffff::1'))
  })
})

describe('questions to a node', () => {
  test('reading is passed on, sending and lists are not', async () => {
    const ask = async (method: string, params: unknown[]) => (await send('POST', '/v1/node', { jsonrpc: '2.0', id: 7, method, params })).body
    expect(await ask('getSlot', [])).toMatchObject({ id: 7, result: chain.slot })
    expect((await ask('getAccountInfo', [app, { encoding: 'base64' }])).result.value.owner).toMatch(/^BPF/)
    for (const [m, p] of [['sendTransaction', ['AAAA']], ['getProgramAccounts', [app]], ['requestAirdrop', [app, 1]], ['constructor', []], ['getAccountInfo', ['x']], ['getAccountInfo', [app, { evil: 1 }]], ['getMultipleAccounts', [Array(101).fill(app)]], ['getSignaturesForAddress', [app, { limit: 1000 }]]] as const)
      expect((await ask(m, [...p])).error.code, m).toBeLessThan(0)
    expect(chain.asked.sendTransaction).toBeUndefined()
  })
})

describe('webhooks', () => {
  const want = { url: 'https://hooks.example.com/clavis', programs: [app], kinds: ['change', 'ready'] }
  test('challenge, signed events, retries, reading, removing', async () => {
    engine.pipeline.start()
    const made = await send('POST', '/v1/webhooks', want)
    expect(made.status).toBe(201)
    const { id, secret } = made.body
    expect(posts[0]!.body).toMatchObject({ type: 'challenge' })
    let fail = true
    answer = () => (fail ? { status: 500, text: '' } : { status: 200, text: '' })
    await changeIt()
    await until(() => posts.length > 1)
    const first = posts[1]!
    expect(first.body).toMatchObject({ type: 'change', event: { app: { program: app } } })
    const [, t, mac] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(first.headers['clavis-signature']!)!
    expect(sign(secret, Number(t), first.headers['clavis-id']!, first.raw)).toBe(mac)
    const auth = { authorization: `Bearer ${secret}` }
    await until(() => (engine.db.prepare('select max(tries) n from deliveries').get() as { n: number }).n === 1)
    fail = false
    engine.db.prepare('update deliveries set next_at = 0').run()
    await api.alerts.send()
    const state = await get(`/v1/webhooks/${id}`, auth)
    expect(state.body.deliveries.at(-1)).toMatchObject({ status: '200', tries: 2 })
    expect(state.body.deliveries.at(-1).doneAt).toBeTruthy()
    expect(posts.filter(p => p.body.type === 'change').map(p => p.body.id)).toEqual([first.body.id, first.body.id]) // same id, so it can be told apart
    expect((await get(`/v1/webhooks/${id}`, { authorization: 'Bearer wrong' })).status).toBe(404)
    expect((await send('PUT', `/v1/webhooks/${id}`, { programs: [dev], kinds: ['key'] }, auth)).body.programs).toEqual([dev])
    expect((await send('DELETE', `/v1/webhooks/${id}`, undefined, auth)).body).toEqual({ removed: true })
    expect(engine.db.prepare('select count(*) n from watching').get()).toEqual({ n: 0 })
  })
  test('gives up on an address that never answers', async () => {
    const { id } = (await send('POST', '/v1/webhooks', want)).body
    answer = () => ({ status: 503, text: '' })
    await changeIt()
    await api.alerts.send()
    for (let i = 1; i <= RETRY.length; i++) {
      engine.db.prepare('update deliveries set next_at = 0').run()
      await api.alerts.send()
    }
    const d = engine.db.prepare('select tries, done_at from deliveries where subscription = ?').get(id) as { tries: number; done_at: number }
    expect(d.tries).toBe(RETRY.length + 1)
    expect(d.done_at).toBeTruthy()
  })
  test('an address without the challenge is refused, and gets nothing', async () => {
    answer = () => ({ status: 200, text: 'hello' })
    expect((await send('POST', '/v1/webhooks', want)).body.error.code).toBe('no-challenge')
    await changeIt()
    expect(posts).toHaveLength(1)
  })
  test('addresses inside our own network are never called', async () => {
    for (const url of ['http://hooks.example.com', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://10.0.0.8/x', 'https://169.254.169.254/latest/meta-data', 'https://192.168.1.1', 'https://engine.railway.internal', 'https://user:pw@hooks.example.com', 'https://hooks.example.com:8443', 'https://[::ffff:127.0.0.1]', 'https://2130706433', 'https://0x7f.1', 'https://[fd00::1]', 'https://[2002:7f00:1::]', 'file:///etc/passwd', 'x'])
      expect((await send('POST', '/v1/webhooks', { ...want, url }, { 'x-forwarded-for': `7.7.7.${url.length}` })).status, url).toBe(400)
    expect(posts).toHaveLength(0)
  })
  test('a public name that points inside is refused at the moment of the call', async () => {
    await expect(publicAddresses('evil.example.com', async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }])).rejects.toThrow(/public internet/)
    await expect(outsidePost(async () => [{ address: '127.0.0.1', family: 4 }])('https://evil.example.com/', '{}', {})).rejects.toThrow(/public internet/)
    expect(checkTarget('https://hooks.example.com/a?b=c').href).toBe('https://hooks.example.com/a?b=c')
    expect(['1.1.1.1', '2606:4700::1111'].every(isPublicAddress)).toBe(true)
    expect(['100.64.1.1', '0.0.0.0', '255.255.255.255', '::', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', 'x'].some(isPublicAddress)).toBe(false)
  })
})

describe('push alerts', () => {
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }
  test('a browser is told once, and forgotten when it is gone', async () => {
    expect((await get('/v1/alerts/key')).body.key.length).toBeGreaterThan(60)
    const one = await send('POST', '/v1/alerts/push', { subscription, programs: [app] })
    expect(one.status).toBe(201)
    expect((await send('POST', '/v1/alerts/push', { subscription, programs: [app, dev] })).body.id).toBe(one.body.id)
    await changeIt()
    await until(() => pushes.length === 1)
    expect(pushes[0]!.body.title).toMatch(/has new code$/)
    expect(pushes[0]!.body.path).toMatch(/^\/changes\/\d+$/)
    pushStatus = 410
    await changeIt(v1)
    await until(() => pushes.length === 2)
    await until(() => (engine.db.prepare('select count(*) n from subscriptions').get() as { n: number }).n === 0)
  })
  test('only real push services are accepted', async () => {
    for (const endpoint of ['https://evil.example.com/x', 'https://fcm.googleapis.com.evil.example/x', 'http://fcm.googleapis.com/x', 'https://127.0.0.1/x'])
      expect((await send('POST', '/v1/alerts/push', { subscription: { ...subscription, endpoint }, programs: [app] })).status).toBe(400)
    expect((await send('POST', '/v1/alerts/push', { subscription, programs: [] })).body.error.code).toBe('no-apps')
    expect((await send('POST', '/v1/alerts/push', { subscription, programs: ['x'] })).body.error.code).toBe('bad-app')
  })
})

describe('one list on several devices', () => {
  const approval = makeApproval({ program: app, slot: 5, codeHash: 'ab'.repeat(32), authority: null }, { name: 'Tarn Swap' })
  test('the newest box is kept, closed, and only its owner can replace it', async () => {
    const key = SyncKey.create()
    const path = `/v1/sync/${key.id}`
    expect((await get(path)).status).toBe(404)
    const one = await key.close([approval], 1)
    expect((await send('PUT', path, one)).status).toBe(200)
    expect((await get(path)).body).toEqual(one)
    expect((await get(`${path}?after=1`)).body).toEqual({ seq: 1 })
    expect(await key.open((await get(path)).body)).toEqual([approval])
    const row = JSON.stringify(engine.db.prepare('select * from sync_lists').get())
    for (const secret of [app, 'Tarn', key.code]) expect(row).not.toContain(secret)
    // the same number twice, a stranger's box, a changed box, a number that does not belong to it
    expect((await send('PUT', path, await key.close([], 1))).body.error.code).toBe('newer-exists')
    const two = await key.close([], 2)
    for (const bad of [await SyncKey.create().close([], 2), { ...two, box: one.box }, { ...two, seq: 3 }, { ...two, seq: '2' }, {}, { ...two, box: 'x'.repeat(2_000_001) }]) expect((await send('PUT', path, bad)).status).toBe(400)
    expect((await send('PUT', path, two)).status).toBe(200)
    expect((await send('PUT', '/v1/sync/nonsense', two)).status).toBe(400)
  })
  test('once it is ended nothing old comes back', async () => {
    const key = SyncKey.create()
    const path = `/v1/sync/${key.id}`
    await send('PUT', path, await key.close([approval], 1))
    expect((await send('PUT', path, key.end(2))).status).toBe(200)
    expect((await get(path)).body.box).toBe('')
    expect((await send('PUT', path, await key.close([approval], 3))).status).toBe(410)
  })
})

describe('team locks', () => {
  const person = (name: string) => {
    const secret = sha256(new TextEncoder().encode(name))
    return { address: base58encode(ed25519.getPublicKey(secret)), sign: (b: any) => Buffer.from(ed25519.sign(new TextEncoder().encode(teamMessage(b)), secret)).toString('base64') }
  }
  const [ada, ben, eve] = ['ada', 'ben', 'eve'].map(person) as [ReturnType<typeof person>, ReturnType<typeof person>, ReturnType<typeof person>]
  const approval = makeApproval({ program: app, slot: 5, codeHash: 'ab'.repeat(32), authority: null })
  test('members change the list, strangers cannot, and two changes at once do not overwrite each other', async () => {
    const first = newTeam({ name: 'Desk', members: [ada.address, ben.address], approvals: [], signer: ada.address })
    const add = (b: any, by: typeof ada) => send('POST', `/v1/teams/${first.team}`, { body: b, signature: by.sign(b) })
    expect((await add(first, ada)).status).toBe(201)
    const second = nextRevision(first, { approvals: [approval], signer: ben.address })
    expect((await add({ ...second, signer: eve.address }, eve)).body.error.message).toMatch(/not a member/)
    expect((await add(second, eve)).body.error.message).toMatch(/signature/)
    expect((await add(second, ben)).status).toBe(201)
    expect((await add(nextRevision(first, { name: 'Other', signer: ada.address }), ada)).status).toBe(409)
    const chainNow = (await get(`/v1/teams/${first.team}`)).body.revisions
    expect(chainNow.map((r: any) => r.body.seq)).toEqual([0, 1])
    expect((await send('POST', `/v1/teams/${'0'.repeat(64)}`, { body: first, signature: ada.sign(first) })).status).toBe(400)
  })
})

describe('token and holders', () => {
  test('nothing about a token exists before one is set', async () => {
    expect((await get('/v1/token')).body).toEqual({ live: false, mint: null, supply: null, burned: null, actions: [], perks: null })
    expect((await send('POST', '/v1/holder', { wallet: dev })).status).toBe(404)
  })
  test('holders prove their wallet with a signature and get more room', async () => {
    await restart({ CLAVIS_TOKEN_MINT: wallet('mint'), CLAVIS_PERK_AMOUNT: '1000', CLAVIS_REQUESTS_PER_MINUTE: '12' })
    const secret = sha256(new TextEncoder().encode('holder'))
    const w = base58encode(ed25519.getPublicKey(secret))
    let held = '249000000'
    const real = chain.answer.bind(chain)
    chain.answer = (m, p) => (m === 'getTokenAccountsByOwner' ? { value: [{ account: { data: { parsed: { info: { tokenAmount: { amount: held, decimals: 6 } } } } } }] } : real(m, p))
    const at = Math.floor(Date.now() / 1000)
    const signature = Buffer.from(ed25519.sign(new TextEncoder().encode(holderMessage(w, at)), secret)).toString('base64')
    const from = (ip: string) => ({ 'x-forwarded-for': ip })
    expect((await send('POST', '/v1/holder', { wallet: w, at, signature }, from('1.1.1.1'))).body.error.code).toBe('not-enough')
    held = '1000000000'
    expect((await send('POST', '/v1/holder', { wallet: dev, at, signature }, from('1.1.1.2'))).status).toBe(400)
    expect((await send('POST', '/v1/holder', { wallet: w, at: at - 9999, signature }, from('1.1.1.3'))).status).toBe(400)
    const { pass } = (await send('POST', '/v1/holder', { wallet: w, at, signature }, from('1.1.1.4'))).body
    let ok = 0
    for (let i = 0; i < 40; i++) ok += (await get('/v1/feed', { ...from('5.5.5.5'), 'x-clavis-holder': pass })).status === 200 ? 1 : 0
    expect(ok).toBe(40)
    expect((await Promise.all(Array.from({ length: 20 }, () => get('/v1/feed', { ...from('5.5.5.6'), 'x-clavis-holder': `${pass.slice(0, -1)}${pass.endsWith('0') ? '1' : '0'}` })))).some(r => r.status === 429)).toBe(true)
    // the app a holder opens stands in front of real changes, an app opened by somebody else does not
    const add = engine.db.prepare('insert into programs (program, pda, slot, authority, first_seen) values (?, ?, 9, null, 1)')
    const [mine, other] = [wallet('of a holder'), wallet('of a visitor')]
    for (const p of [mine, other]) add.run(p, `pda ${p}`)
    const place = (p: string) => (engine.db.prepare("select min(priority) n from jobs where key = ?").get(p) as { n: number }).n
    await get(`/v1/apps/${other}`, from('7.7.7.7'))
    await get(`/v1/apps/${mine}`, { ...from('7.7.7.8'), 'x-clavis-holder': pass })
    expect(place(mine)).toBe(-1)
    expect(place(other)).toBeGreaterThan(1)
    // with an end, so that one holder cannot hold up everybody
    const many = Array.from({ length: 60 }, (_, i) => wallet(`queue ${i}`))
    for (const p of many) add.run(p, `pda ${p}`)
    for (const p of many) await get(`/v1/apps/${p}`, { ...from('7.7.7.9'), 'x-clavis-holder': pass })
    expect(many.filter(p => place(p) === -1).length).toBeLessThan(25)
  })
})

describe('badge', () => {
  test('says a fact, and program text cannot break out', () => {
    const a = { program: app, name: '<script>', nameFrom: null, known: true, closed: false, slot: 1, deployedAt: 1000, key: null, openUploads: 0, calls: 0, last: null }
    expect(badgeText(a, 1000 + 86_400 * 41)).toBe('Same code for 41 days')
    expect(badgeText(a, 1000 + 7300)).toBe('New code 2 hours ago')
    expect(badgeText({ ...a, key: { kind: 'nobody', text: '' } }, 0)).toBe('Code can no longer change')
    expect(badgeSvg(a, 5000, false)).not.toContain('<script>')
  })
})
