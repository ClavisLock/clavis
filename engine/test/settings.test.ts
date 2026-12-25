import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Clavis, type FeedEvent, serializeTransaction } from 'clavis-sdk'
import { afterEach, describe, expect, test } from 'vitest'
import { pushText } from '../src/api/alerts.ts'
import { createEngine, type Engine } from '../src/app.ts'
import { readConfig } from '../src/config.ts'
import { isBig, kindOfField, settingsTypes } from '../src/settings/layout.ts'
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
    // the books of an app, as they are called in apps on Solana
    for (const name of ['base_side.fees.ledger.operator_claimable', 'base_side.fees.ledger.protocol_unpaid', 'quote_side.fees.ledger.operator_fraction_q64', 'quote_side.fees.junior.carry.swap_remainder_bps', 'fees.swap_buyback_fee_liability', 'fees.fee_auction.virtual_sold_reserve', 'fees.fee_auction.sold_rate_per_day', 'fees.interest_fraction_q64', 'accounting.performance_fees', 'conversion_rate', 'sol_exchange_rate']) expect(kindOfField(name, 'u64'), name).toBeNull()
    for (const [name, kind] of [['ledger.max_fee_bps', 'fee'], ['min_claimable_limit', 'limit'], ['carry_fee_bps', 'fee'], ['liquidation_fee_exchange_portion_bps', 'fee'], ['claim_rate_limit', 'fee'], ['reserve_fee_bps', 'fee'], ['min_reserve_ratio', 'limit'], ['launch_rate_limit_max_fee_bps', 'fee']] as const) expect(kindOfField(name, 'u64'), name).toBe(kind)
    expect(settingsTypes(idl(), new Set(['Config.crank_rate']))[0]!.fields.map(f => f.name)).not.toContain('crank_rate')
  })
  test('a list of exchange rates keeps its switch and its small numbers, not the amounts worked out from the rates', () => {
    const rates = [{ name: 'token_limit', type: 'u64' }, { name: 'conversion_rate', type: 'u64' }, { name: 'fee_bps', type: 'u16' }, { name: 'paused', type: 'bool' }, { name: 'admin', type: 'pubkey' }]
    const of = (name: string, fields: unknown[]) => settingsTypes(idl([{ name: 'x', type: 'u8' }] as typeof FIELDS, [{ name, fields }]))[0]!.fields.map(f => f.name)
    expect(of('GlobalRates', rates)).toEqual(['fee_bps', 'paused', 'admin'])
    expect(of('GlobalConfig', rates)).toEqual(['token_limit', 'fee_bps', 'paused', 'admin'])
  })
  test('a reserve is a balance and not empty space, so it is never compared', () => {
    const [t] = settingsTypes(idl([{ name: 'fee_bps', type: 'u16' }, { name: 'reserve', type: 'u64' }, { name: 'reserve_ratio', type: 'u16' }, { name: 'reserved', type: 'u32' }, { name: 'max_leverage', type: 'u16' }] as typeof FIELDS))
    expect(t!.fields.map(f => f.name)).toEqual(['fee_bps', 'reserve_ratio', 'max_leverage'])
    expect(t!.spans).toEqual([[8, 2], [18, 8]])
  })
  test('balances under a heading of fees do not push the real settings out', () => {
    const books = Array.from({ length: 40 }, (_, i) => [{ name: `side_${i}`, type: { defined: { name: 'Fees' } } }]).flat()
    const file = idl([{ name: 'x', type: 'u8' }] as typeof FIELDS, [{ name: 'GlobalState', fields: [...books, { name: 'volume', type: 'u64' }, { name: 'swap_fee_bps', type: 'u16' }, { name: 'max_leverage', type: 'u16' }] }])
    file.types!.push({ name: 'Fees', type: { kind: 'struct', fields: [{ name: 'fee_liability', type: 'u64' }, { name: 'virtual_reserve', type: 'u128' }] } } as any)
    expect(settingsTypes(file)[0]!.fields.map(f => f.name)).toEqual(['swap_fee_bps', 'max_leverage'])
  })
  test('an address, a switch and a small number are not taken for a balance', () => {
    for (const type of ['pubkey', 'bool', 'u8', 'u16', 'u32']) expect(isBig({ type }), type).toBe(false)
    for (const type of ['u64', 'i64', 'u128']) expect(isBig({ type }), type).toBe(true)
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
  test('an address is told eleven times in a day, and is taken for one that moves by itself after that', async () => {
    const { chain, e, news } = await start()
    await e.settings.learn(app)
    const next = async (i: number) => {
      setSettings(chain, app, { admin: wallet(`receiver ${i}`) })
      await e.settings.round()
    }
    for (let i = 0; i < 11; i++) await next(i)
    expect(news()).toHaveLength(11)
    await next(11)
    expect(news()).toEqual([])
    // the same after the interface was read again, also when the rules changed in between
    e.settings.renew()
    e.db.prepare('update settings_types set read_at = 0').run()
    await e.settings.learn(app)
    expect(e.settings.of(app).types[0]!.fields.map(f => f.name)).not.toContain('admin')
    await next(12)
    expect(news()).toEqual([])
    setSettings(chain, app, { feed: wallet('other feed') })
    await e.settings.round()
    expect(news()[0]!.settings).toMatchObject([{ name: 'price_feed' }])
  })
  test('a fee of two bytes that changes three times in a day is still a setting', async () => {
    const { chain, e, news } = await start()
    await e.settings.learn(app)
    for (const fee of [40, 50, 60, 70]) {
      setSettings(chain, app, { fee })
      await e.settings.round()
    }
    expect(news()).toHaveLength(4)
  })
  test('after the rules changed, what is no setting leaves the feed, and what is one stays', async () => {
    const { chain, e, news } = await start()
    await e.settings.learn(app)
    setSettings(chain, app, { fee: 40 })
    await e.settings.round()
    const real = news()[0]!
    const wrong = { ...real.settings![0]!, name: 'ledger.operator_claimable', kind: 'fee', type: 'u64' }
    const add = (slot: number, body: unknown[]) => {
      const { lastInsertRowid } = e.db.prepare("insert into events (kind, program, slot, time, seen, live) values ('settings', ?, ?, ?, ?, 1)").run(app, slot, real.time, real.time)
      e.db.prepare('insert into settings_changes (event, body) values (?, ?)').run(lastInsertRowid, JSON.stringify(body))
    }
    add(5, [wrong])
    add(6, [wrong, real.settings![0]])
    expect(news()).toHaveLength(3)
    // a normal reading leaves the past alone
    await e.settings.learn(app)
    expect(news()).toHaveLength(3)
    e.settings.renew()
    expect(e.jobs.count()).toMatchObject({ settings: 1 })
    await e.settings.learn(app)
    expect(news().map(x => x.settings!.map(c => c.name))).toEqual([['trade_fee_bps'], ['trade_fee_bps']])
    // once is enough
    e.db.prepare('delete from jobs').run()
    e.settings.renew()
    expect(e.jobs.count()).toEqual({})
  })
  describe('the transaction behind a change', () => {
    const changed = async (between: (chain: FakeChain) => void) => {
      const s = await start()
      await s.e.settings.learn(app)
      s.chain.tick(30)
      between(s.chain)
      setSettings(s.chain, app, { fee: 500 })
      await s.e.settings.round()
      const { key } = s.e.db.prepare("select key from jobs where kind = 'settings-tx'").get() as { key: string }
      return { ...s, trace: () => s.e.settings.trace(key) }
    }
    test('is named when there is exactly one', async () => {
      let made = ''
      const s = await changed(c => {
        made = c.tx(app, [ADMIN, CONFIG], new Uint8Array([1]))
        c.tick(20)
      })
      const seen = s.news()[0]!
      expect(seen).toMatchObject({ signature: null, timeExact: false })
      await s.trace()
      expect(s.news()[0]).toMatchObject({ signature: made, timeExact: true })
      expect(s.news()[0]!.time).toBeLessThan(s.chain.time - 15)
    })
    test('is not guessed when several can have done it', async () => {
      const s = await changed(c => {
        c.tx(app, [ADMIN, CONFIG], new Uint8Array([1]))
        c.tx(app, [ADMIN, CONFIG], new Uint8Array([2]))
      })
      await s.trace()
      expect(s.news()[0]).toMatchObject({ signature: null, timeExact: false })
    })
    test('is not one that failed, only read the account, or never called the app', async () => {
      let made = ''
      const s = await changed(c => {
        c.tx(app, [ADMIN, CONFIG], new Uint8Array([1]), { err: { InstructionError: [0, 'Custom'] } })
        c.tx(dev, [ADMIN, CONFIG], new Uint8Array([1]))
        c.tx(app, [ADMIN, CONFIG], new Uint8Array([3]))
        // the last account that is no signer is only read
        c.txs.at(-1)!.transaction.message.header.numReadonlyUnsignedAccounts = 2
        made = c.tx(app, [ADMIN, CONFIG], new Uint8Array([2]))
      })
      await s.trace()
      expect(s.news()[0]!.signature).toBe(made)
    })
    test('is looked for again when the node does not have it yet', async () => {
      const s = await changed(() => {})
      await expect(s.trace()).rejects.toThrow('no transaction found')
      expect(s.news()[0]!.signature).toBeNull()
    })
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
