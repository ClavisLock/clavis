import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Clavis, type FeedEvent, serializeTransaction } from 'clavis-sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { pushText } from '../src/api/alerts.ts'
import { createEngine, type Engine } from '../src/app.ts'
import { readConfig } from '../src/config.ts'
import { kindOfField, settingsTypes } from '../src/settings/layout.ts'
import { settingsText } from '../src/settings/index.ts'
import { View } from '../src/view.ts'
import { buildProgram } from './build.ts'
import { FakeChain, wallet } from './fake-chain.ts'
import { ADMIN, callWith, CONFIG, CONFIG2, FEED, FIELDS, idl, publish, setSettings } from './settings-app.ts'
import { APP, startStack } from './stack.ts'

const app = wallet('app')
const dev = wallet('dev')
const open: { engine: Engine; dir: string }[] = []
afterEach(() => {
  for (const { engine, dir } of open.splice(0)) {
    engine.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
async function start(chain = new FakeChain()) {
  chain.deploy(app, chain.upload('one', buildProgram({ instructions: ['Swap'], filler: 5 }), dev), dev)
  publish(chain, app)
  setSettings(chain, app)
  const dir = mkdtempSync(join(tmpdir(), 'clavis-settings-'))
  const e = createEngine(readConfig({ CLAVIS_DATA_DIR: dir, CLAVIS_WATCH: '0' }), { node: chain.node(), model: null })
  open.push({ engine: e, dir })
  await e.watcher.start()
  e.db.prepare('update programs set used = 5').run()
  const told: string[] = []
  e.listeners.add((x, stage) => told.push(`${x.kind} ${stage}`))
  const news = (): FeedEvent[] => new View(e).feed({ kinds: ['settings'], limit: 50 }).events
  return { chain, e, told, news }
}

describe('finding the settings in an interface file', () => {
  const only = (fields: unknown[]) => settingsTypes(idl(fields as typeof FIELDS))[0]
  test('both forms of the file give the same places', () => {
    const [a] = settingsTypes(idl())
    const [b] = settingsTypes(idl(FIELDS, [], false))
    expect(a).toEqual(b)
    expect(a!.fields.map(f => [f.name, f.kind, f.at])).toEqual([['trade_fee_bps', 'fee', 8], ['paused', 'switch', 10], ['admin', 'admin', 11], ['price_feed', 'price', 51], ['max_leverage', 'limit', 83], ['crank_rate', 'fee', 87]])
    // the volume lies between two settings and is left out
    expect(a!.spans).toEqual([[8, 35], [51, 44]])
  })
  test('what belongs to one person or one pool is not a setting of the app', () => {
    const types = settingsTypes(idl(FIELDS, [{ name: 'UserPosition', fields: FIELDS }, { name: 'PoolState', fields: FIELDS }, { name: 'GlobalConfig', fields: FIELDS }]))
    expect(types.map(t => [t.name, t.wide])).toEqual([['Config', true], ['PoolState', false], ['GlobalConfig', true]])
  })
  test('nothing is read behind a part with a changing length', () => {
    expect(only([{ name: 'fee_bps', type: 'u16' }, { name: 'names', type: { vec: 'string' } }, { name: 'admin', type: 'pubkey' }])!.fields.map(f => f.name)).toEqual(['fee_bps'])
    expect(only([{ name: 'label', type: 'string' }, { name: 'fee_bps', type: 'u16' }])).toBeUndefined()
  })
  test('numbers that move by themselves are not settings', () => {
    for (const name of ['total_fees', 'last_update', 'fee_growth_global', 'protocol_fees_owed', 'accrued_fee', 'fees_token_0', 'cumulative_volume']) expect(kindOfField(name, 'u64'), name).toBeNull()
    for (const [name, type, kind] of [['fee_rate', 'u32', 'fee'], ['max_open_interest', 'u64', 'limit'], ['pyth_feed', 'pubkey', 'price'], ['pending_admin', 'pubkey', 'admin'], ['is_paused', 'bool', 'switch']] as const) expect(kindOfField(name, type), name).toBe(kind)
    expect(settingsTypes(idl(), new Set(['Config.crank_rate']))[0]!.fields.map(f => f.name)).not.toContain('crank_rate')
  })
  test('a hostile file does no harm', () => {
    const loop = { ...idl(), types: [{ name: 'Config', type: { kind: 'struct', fields: [{ name: 'fee', type: { defined: { name: 'Config' } } }] } }] }
    expect(settingsTypes(loop)).toEqual([])
    for (const x of [null, 5, [], {}, { accounts: 'x' }, { accounts: [null, { name: 5 }, { name: 'Config' }] }, { accounts: [{ name: '__proto__', type: {} }], types: [{ name: 'constructor' }] }]) expect(settingsTypes(x)).toEqual([])
    const wide = only(Array.from({ length: 900 }, (_, i) => (i % 2 ? { name: `volume_${i}`, type: 'u64' } : { name: `fee_${i}_bps`, type: 'u16' })))!
    expect(wide.spans.length).toBeLessThanOrEqual(8)
    expect(wide.fields.length).toBeGreaterThan(0)
  })
})

describe('watching settings', () => {
  test('finds the accounts, and tells about a change with the old and the new value', async () => {
    const { chain, e, told, news } = await start()
    expect(e.settings.of(app).state).toBe('reading')
    await e.settings.learn(app)
    expect(e.settings.count()).toEqual({ apps: 1, accounts: 1 })
    expect(e.settings.of(app)).toMatchObject({ state: 'ready', accounts: [{ address: CONFIG, type: 0, values: ['30', 'false', ADMIN, FEED, '20', '1'] }] })
    expect(news()).toEqual([]) // what was there before is not news
    setSettings(chain, app, { fee: 500 })
    await e.settings.round()
    await e.settings.round()
    expect(told).toEqual(['settings seen'])
    expect(news()).toMatchObject([{ kind: 'settings', headline: 'The trade fee went from 0.3% to 5%', summary: 'The code of the app is the same.', settings: [{ account: CONFIG, name: 'trade_fee_bps', from: '30', to: '500' }] }])
    // several at once are one event
    setSettings(chain, app, { admin: wallet('thief'), feed: wallet('other feed'), paused: true })
    await e.settings.round()
    expect(news()[0]!.settings!.map(c => c.kind).sort()).toEqual(['admin', 'price', 'switch'])
    expect(news()).toHaveLength(2)
  })
  test('numbers of trading are no news', async () => {
    const { chain, e, news } = await start()
    await e.settings.learn(app)
    setSettings(chain, app, { volume: 9_000_000 })
    await e.settings.round()
    expect(news()).toEqual([])
  })
  test('a setting that keeps changing is left out, also from what was told before', async () => {
    const { chain, e, news } = await start()
    await e.settings.learn(app)
    setSettings(chain, app, { crank: 2 })
    await e.settings.round()
    setSettings(chain, app, { crank: 3, fee: 40 })
    await e.settings.round()
    expect(news()).toHaveLength(2)
    setSettings(chain, app, { crank: 4 })
    await e.settings.round()
    expect(news().map(x => x.settings!.map(c => c.name))).toEqual([['trade_fee_bps']])
    await e.settings.learn(app)
    expect(e.settings.of(app).types[0]!.fields.map(f => f.name)).not.toContain('crank_rate')
    setSettings(chain, app, { crank: 5 })
    await e.settings.round()
    expect(news()).toHaveLength(1)
    // the layout is another one now, and a real change is still seen
    setSettings(chain, app, { fee: 60 })
    await e.settings.round()
    expect(news()[0]!.settings).toMatchObject([{ name: 'trade_fee_bps', from: '40', to: '60' }])
  })
  test('an answer from a node that is behind changes nothing', async () => {
    const { chain, e, news } = await start()
    await e.settings.learn(app)
    setSettings(chain, app, { fee: 500 })
    await e.settings.round()
    setSettings(chain, app, { fee: 30 })
    const slot = chain.slot
    chain.slot -= 5000
    await e.settings.round()
    expect(news()).toHaveLength(1)
    expect(e.settings.of(app).accounts[0]!.values[0]).toBe('500')
    chain.slot = slot
    await e.settings.round()
    expect(news()).toHaveLength(2)
  })
  test('an account that is gone is no longer listed, and one that belongs to another program never was', async () => {
    const { chain, e, news } = await start()
    setSettings(chain, dev, { fee: 9 }, CONFIG2)
    await e.settings.learn(app)
    expect(e.settings.count().accounts).toBe(1)
    chain.accounts.delete(CONFIG)
    chain.tick()
    await e.settings.round()
    expect(e.settings.of(app)).toMatchObject({ state: 'none', accounts: [] })
    expect(news()).toEqual([])
  })
  test('a new interface file with other places gives no false news', async () => {
    const { chain, e, news } = await start()
    await e.settings.learn(app)
    publish(chain, app, idl([{ name: 'withdraw_fee_bps', type: 'u16' }, ...FIELDS.slice(1)] as typeof FIELDS))
    await e.settings.learn(app)
    publish(chain, app, idl([FIELDS[1]!, FIELDS[0]!, ...FIELDS.slice(2)]))
    await e.settings.learn(app)
    await e.settings.round()
    expect(news()).toEqual([])
    publish(chain, app, {})
    await e.settings.learn(app)
    expect(e.settings.of(app).state).toBe('none')
  })
  test('without a list from the node, the accounts that are known stay', async () => {
    const { chain, e } = await start()
    await e.settings.learn(app)
    chain.broken = m => (m === 'getProgramAccounts' ? Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32010, message: 'excluded' } }) : null)
    await e.settings.learn(app)
    expect(e.settings.count().accounts).toBe(1)
  })
  test('kinds with an account for everybody are not settings of the app', async () => {
    const { chain, e } = await start()
    for (let i = 0; i < 45; i++) setSettings(chain, app, { fee: i }, wallet(`many ${i}`))
    await e.settings.learn(app)
    expect(e.settings.of(app).state).toBe('none')
  })
})

test('the words name both values, and an address is short', () => {
  const c = { account: CONFIG, of: 'Config', type: 'pubkey', from: ADMIN, to: dev }
  expect(settingsText([{ ...c, name: 'admin', kind: 'admin' }])).toEqual({ headline: 'The admin is another address now', summary: `It was ${ADMIN.slice(0, 4)}...${ADMIN.slice(-4)} and is ${dev.slice(0, 4)}...${dev.slice(-4)}. The code of the app is the same.` })
  expect(settingsText([{ ...c, name: 'price_feed', kind: 'price' }]).headline).toBe('The price feed was switched for another one')
  expect(settingsText([{ ...c, name: 'paused', kind: 'switch', type: 'bool', from: 'false', to: 'true' }]).headline).toBe('Paused was turned on')
  expect(settingsText([{ ...c, name: '', kind: null, type: '', from: '', to: '' }]).headline).toBe('Its settings changed')
})

test('from the engine to a transaction that stops', async () => {
  const s = await startStack()
  try {
    publish(s.world, APP)
    setSettings(s.world, APP)
    const get = async (path: string) => (await fetch(s.api + path)).json() as Promise<any>
    expect((await get(`/v1/apps/${APP}/settings`)).state).toBe('reading')
    await s.engine.settings.learn(APP)
    expect(await get(`/v1/apps/${APP}/settings`)).toMatchObject({ state: 'ready', types: [{ name: 'Config' }], accounts: [{ address: CONFIG }] })
    expect((await get('/v1/status')).settings).toEqual({ apps: 1, accounts: 1, changes: 0 })
    const clavis = new Clavis({ node: s.node, api: s.api })
    for (const [what, change, back] of [['fee', { fee: 500 }, { fee: 30 }], ['admin key', { admin: dev }, { admin: ADMIN }], ['price feed', { feed: dev }, { feed: FEED }]] as const) {
      const approval = await clavis.approve(APP, { settings: true })
      expect(approval.settings!.accounts).toHaveLength(1)
      const plain = serializeTransaction(callWith(APP))
      const r = await clavis.lock(plain)
      if (!r.ok) throw new Error(r.message)
      expect(r.settings).toEqual({ locked: [CONFIG], leftOut: false })
      expect(s.world.run(r.transaction).ok).toBe(true)
      setSettings(s.world, APP, change)
      const stopped = s.world.run(r.transaction)
      expect(stopped.ok, what).toBe(false)
      expect(await clavis.whyStopped(stopped.error, r.transaction)).toMatchObject({ reason: 'settings', program: APP })
      expect(s.world.run(plain).ok).toBe(true) // without the lock it runs
      expect(await clavis.lock(plain)).toMatchObject({ ok: false, code: 'changed' })
      setSettings(s.world, APP, back)
    }
    await s.engine.settings.round()
    setSettings(s.world, APP, { fee: 500 })
    await s.engine.settings.round()
    const { events } = await get('/v1/feed?kinds=settings')
    expect(events).toHaveLength(1)
    expect((await get(`/v1/changes/${events[0].id}`)).event.settings[0]).toMatchObject({ name: 'trade_fee_bps', from: '30', to: '500' })
    expect(pushText(events[0], 'settings')).toMatchObject({ title: expect.stringMatching(/ changed its settings$/), body: 'The trade fee went from 0.3% to 5%.', path: `/changes/${events[0].id}` })
  } finally {
    s.close()
  }
})
