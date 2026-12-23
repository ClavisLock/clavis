import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { base58encode, hashCode } from '@clavis/core'
import { afterEach, describe, expect, test } from 'vitest'
import { createEngine, type Engine, maintain } from '../src/app.ts'
import { readConfig } from '../src/config.ts'
import type { Explanation } from '../src/explain/evidence.ts'
import type { ExplainModel } from '../src/explain/model.ts'
import { joinPieces } from '../src/pipeline.ts'
import type { EventRow } from '../src/watch.ts'
import { buildProgram, fixture } from './build.ts'
import { FakeChain, offCurve, wallet } from './fake-chain.ts'

const open: { engine: Engine; dir: string }[] = []
function start(chain: FakeChain, model: ExplainModel | null = null): Engine {
  const dir = mkdtempSync(join(tmpdir(), 'clavis-test-'))
  const engine = createEngine(readConfig({ CLAVIS_DATA_DIR: dir, CLAVIS_WATCH: '0' }), { node: chain.node(), model })
  open.push({ engine, dir })
  return engine
}
afterEach(() => {
  for (const { engine, dir } of open.splice(0)) {
    engine.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
const until = async (what: () => unknown, ms = 30_000) => {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('waited too long')
    await new Promise(r => setTimeout(r, 40))
  }
}
const events = (e: Engine, program: string) => e.db.prepare('select * from events where program = ? order by slot, id').all(program) as EventRow[]
const explained = (e: Engine, id: number) => JSON.parse((e.db.prepare('select body from explanations where event = ?').get(id) as { body: string }).body) as Explanation

const app = wallet('app')
const dev = wallet('dev')
const team = offCurve('team')
const v1 = buildProgram({ instructions: ['Swap', 'Deposit'], texts: ['Fee is above the limit'], numbers: [25, 10_000], filler: 40 })
const v2 = buildProgram({ instructions: ['Swap', 'Deposit', 'SetAdmin'], texts: ['Fee is above the limit'], numbers: [30, 10_000], filler: 40 })

describe('from a change on chain to an explained change', () => {
  test('an app that changes while the engine watches', async () => {
    const chain = new FakeChain()
    chain.deploy(app, chain.upload('one', v1, dev), dev)
    const e = start(chain)
    await e.watcher.start()
    expect(e.watcher.apps).toBe(1)
    expect(events(e, app)).toEqual([]) // what was there before is not news
    await e.pipeline.save(app)
    const seen: string[] = []
    e.listeners.add((x, stage) => seen.push(`${x.kind} ${stage}`))
    chain.tick(60)
    const up = chain.upload('two', v2, dev)
    chain.tick(30)
    chain.upgrade(app, up, dev)
    const window = await chain.node().call('getProgramAccounts', ['BPFLoaderUpgradeab1e11111111111111111111111', {}])
    expect(window).toHaveLength(2)
    e.pipeline.start()
    await e.watcher.takeHeaders(headersOf(chain), true)
    const [change] = events(e, app)
    expect(change).toMatchObject({ kind: 'change', live: 1, from_key: dev, to_key: dev })
    await until(() => seen.includes('change ready') && events(e, app)[0]!.upload_from)
    const c = e.pipeline.comparison(change!.id)!
    expect(c.instructions.added).toEqual(['SetAdmin'])
    expect(c.numbers.map(n => [n.from, n.to])).toEqual([['25', '30']])
    const done = events(e, app)[0]!
    expect(done).toMatchObject({ level: 'control', time_exact: 1, upload: up })
    expect(done.time - done.upload_from!).toBeGreaterThanOrEqual(30)
    const x = explained(e, change!.id)
    expect(x.headline).toBe('New instruction SetAdmin, the number 25 became 30')
    expect(x.sentences.every(s => s.evidence.length > 0 && s.evidence.every(id => x.evidence.some(v => v.id === id)))).toBe(true)
  })

  test('the version before is put together again from public uploads', async () => {
    const chain = new FakeChain()
    const old = new Uint8Array(v1.length + 3000)
    old.set(v1)
    chain.deploy(app, chain.upload('one', old, dev, { skipZeros: true }), dev)
    chain.tick(4000)
    chain.upgrade(app, chain.upload('two', v2, dev), dev)
    const e = start(chain)
    await e.watcher.start()
    e.pipeline.start()
    await e.pipeline.asked(app)
    await until(() => events(e, app).some(x => x.kind === 'change' && x.level))
    const all = events(e, app)
    expect(all.map(x => [x.kind, x.live])).toEqual([['new', 0], ['change', 0]])
    const versions = e.db.prepare('select hash, source from versions where program = ? order by slot').all(app)
    expect(versions).toEqual([{ hash: hashCode(v1), source: 'rebuilt' }, { hash: hashCode(v2), source: 'chain' }])
  })

  test('the same code deployed again, a key that moves, a key that is removed, an app that closes', async () => {
    const chain = new FakeChain()
    chain.deploy(app, chain.upload('one', v1, dev), dev)
    const e = start(chain)
    await e.watcher.start()
    await e.pipeline.save(app)
    e.pipeline.start()
    chain.tick(100)
    chain.upgrade(app, chain.upload('again', v1, dev), dev)
    await e.watcher.takeHeaders(headersOf(chain), true)
    await until(() => events(e, app)[0]?.level)
    expect(events(e, app)[0]).toMatchObject({ level: 'same' })
    expect(explained(e, events(e, app)[0]!.id).sentences[0]!.text).toBe('This deploy holds exactly the same code as before.')
    expect((e.db.prepare('select count(*) n from codes').get() as { n: number }).n).toBe(1)
    const pda = [...chain.accounts].find(([, a]) => a.data[0] === 3)![0]
    chain.hand(pda, dev, team)
    e.watcher.setSlot(chain.slot)
    await e.watcher.takeHeaders(headersOf(chain), true)
    chain.tick(100)
    chain.hand(pda, team, null)
    e.watcher.setSlot(chain.slot)
    await e.watcher.takeHeaders(headersOf(chain), true)
    chain.close(app)
    e.watcher.setSlot(chain.slot)
    // an empty list is a bad answer, so other apps have to be there
    for (let i = 0; i < 12; i++) chain.deploy(wallet(`other ${i}`), chain.upload(`other ${i}`, v1, dev), dev)
    await e.watcher.takeHeaders(headersOf(chain), true)
    expect(events(e, app).map(x => x.kind)).toEqual(['change', 'key', 'frozen', 'closed'])
    const key = events(e, app)[1]!
    await until(() => e.db.prepare('select 1 from explanations where event = ?').get(key.id))
    expect(explained(e, key.id).headline).toBe('The upgrade key moved')
  })

  test('a short or empty list never closes apps', async () => {
    const chain = new FakeChain()
    for (let i = 0; i < 20; i++) chain.deploy(wallet(`a${i}`), chain.upload(`a${i}`, v1, dev), dev)
    const e = start(chain)
    await e.watcher.start()
    await e.watcher.takeHeaders([], true)
    await e.watcher.takeHeaders(headersOf(chain).slice(0, 10), true)
    expect((e.db.prepare('select count(*) n from programs where closed = 1').get() as { n: number }).n).toBe(0)
  })

  test('a node that is behind does not make an old deploy look new', async () => {
    const chain = new FakeChain()
    chain.deploy(app, chain.upload('one', v1, dev), dev)
    const old = headersOf(chain)
    chain.upgrade(app, chain.upload('two', v2, dev), dev)
    const e = start(chain)
    await e.watcher.start()
    await e.watcher.takeHeaders(old, true)
    await e.watcher.takeHeaders(headersOf(chain), true)
    expect(events(e, app)).toEqual([])
  })

  test('changes made while the engine was off are found when it starts again', async () => {
    const chain = new FakeChain()
    chain.deploy(app, chain.upload('one', v1, dev), dev)
    const dir = mkdtempSync(join(tmpdir(), 'clavis-test-'))
    const make = () => createEngine(readConfig({ CLAVIS_DATA_DIR: dir, CLAVIS_WATCH: '0' }), { node: chain.node(), model: null })
    const first = make()
    await first.watcher.start()
    first.stop()
    chain.tick(100)
    chain.upgrade(app, chain.upload('two', v2, dev), dev)
    const second = make()
    open.push({ engine: second, dir })
    await second.watcher.start()
    expect(events(second, app).map(x => x.kind)).toEqual(['change'])
  })
})

describe('early warning', () => {
  test('an upload handed to a team key is matched with the right one of its apps', async () => {
    const chain = new FakeChain()
    const second = wallet('second app')
    const other = buildProgram({ instructions: ['Stake', 'Claim'], texts: ['Nothing to claim yet'], numbers: [1, 2, 3, 4, 5], filler: 9 })
    chain.deploy(app, chain.upload('one', v1, team), team)
    chain.deploy(second, chain.upload('s', other, team), team)
    const e = start(chain)
    await e.watcher.start()
    await until(() => e.db.prepare("select 1 from meta where k = 'uploads_read'").get())
    chain.tick(1000)
    const up = chain.upload('two', v2, dev)
    e.watcher.takeUploads(uploadsOf(chain))
    expect(e.jobs.count().upload ?? 0).toBe(0) // the key of a stranger says nothing
    chain.hand(up, dev, team)
    e.watcher.takeUploads(uploadsOf(chain))
    expect(e.jobs.count().upload).toBe(1)
    await e.pipeline.upload(up)
    const [warn] = events(e, app)
    expect(warn).toMatchObject({ kind: 'upload', upload: up, to_key: team, live: 1 })
    expect(events(e, second)).toEqual([])
    const row = e.db.prepare('select match, likeness from uploads where address = ?').get(up) as { match: string; likeness: number }
    expect(row.match).toBe(app)
    expect(row.likeness).toBeGreaterThan(0.5)
    // and when it goes live, the change remembers how long it was open
    chain.tick(7200)
    chain.upgrade(app, up, team)
    await e.watcher.takeHeaders(headersOf(chain), true)
    const change = events(e, app).find(x => x.kind === 'change')!
    await e.pipeline.eventDetails(change.id)
    const done = events(e, app).find(x => x.kind === 'change')!
    expect(done.time - done.upload_from!).toBeGreaterThanOrEqual(7200)
    expect(done.handed_at).toBeTruthy()
  })
  test('an upload that looks like none of the apps stays unmatched', async () => {
    const chain = new FakeChain()
    chain.deploy(app, chain.upload('one', v1, dev), dev)
    chain.deploy(wallet('second app'), chain.upload('s', buildProgram({ instructions: ['Stake'], texts: ['Nothing to claim yet'], filler: 9 }), dev), dev)
    const e = start(chain)
    await e.watcher.start()
    const up = chain.upload('x', buildProgram({ instructions: ['Vote', 'Close'], texts: ['The vote has ended'], numbers: [7, 8, 9], filler: 2 }), dev)
    e.watcher.takeUploads(uploadsOf(chain))
    await e.pipeline.upload(up)
    expect(e.db.prepare('select match from uploads where address = ?').get(up)).toEqual({ match: null })
    expect(events(e, app)).toEqual([])
  })
})

describe('the same transaction on both versions', () => {
  const MEMO = wallet('memo app')
  const patched = (() => {
    const b = Buffer.from(fixture('memo-new'))
    const at = b.indexOf('Memo (len')
    b.write('Note (len', at)
    return new Uint8Array(b)
  })()
  test('runs real program files with a real memo', async () => {
    const chain = new FakeChain()
    const user = wallet('user')
    chain.accounts.set(user, { owner: '11111111111111111111111111111111', data: new Uint8Array(), lamports: 5_000_000 })
    chain.deploy(MEMO, chain.upload('m1', fixture('memo-new'), dev), dev)
    const e = start(chain)
    await e.watcher.start()
    await e.pipeline.save(MEMO)
    for (let i = 0; i < 3; i++) chain.tx(MEMO, [user], new TextEncoder().encode(`hello ${i}`))
    chain.upgrade(MEMO, chain.upload('m2', patched, dev), dev)
    e.pipeline.start()
    await e.watcher.takeHeaders(headersOf(chain), true)
    const id = events(e, MEMO)[0]!.id
    await until(() => e.pipeline.replays(id).length && !e.db.prepare("select 1 from jobs where kind = 'explain'").get())
    const r = e.pipeline.replays(id)
    expect(r).toHaveLength(3)
    expect(r.every(x => x.before.ok && x.after.ok && x.same)).toBe(true)
    expect(explained(e, id).sentences.map(s => s.text).join(' ')).toContain('In a side by side test, 3 of 3 real transactions gave the same result on both versions.')
  })
  test('says so when the new code refuses the transaction', async () => {
    const chain = new FakeChain()
    const user = wallet('user')
    chain.accounts.set(user, { owner: '11111111111111111111111111111111', data: new Uint8Array(), lamports: 5_000_000 })
    chain.deploy(MEMO, chain.upload('m1', fixture('memo-new'), dev), dev)
    const e = start(chain)
    await e.watcher.start()
    await e.pipeline.save(MEMO)
    for (let i = 0; i < 2; i++) chain.tx(MEMO, [user], new TextEncoder().encode(`hello ${i}`))
    chain.upgrade(MEMO, chain.upload('m2', fixture('ata'), dev), dev)
    e.pipeline.start()
    await e.watcher.takeHeaders(headersOf(chain), true)
    const id = events(e, MEMO)[0]!.id
    await until(() => e.pipeline.replays(id).length && !e.db.prepare("select 1 from jobs where kind = 'explain'").get())
    expect(e.pipeline.replays(id).every(x => x.before.ok && !x.after.ok)).toBe(true)
    expect(events(e, MEMO)[0]!.facts).toContain('behaviour')
    expect(explained(e, id).sentences.some(s => /2 of 2 real transactions ran on the old code and stopped on the new code/.test(s.text))).toBe(true)
  })
})

describe('small parts', () => {
  test('pieces are joined, gaps of zeros are fine, big gaps are not', () => {
    const code = new Uint8Array(5000).fill(3)
    code.set([0x7f, 0x45, 0x4c, 0x46])
    const cut = (skip: number[]) => Array.from({ length: 10 }, (_, i) => ({ offset: i * 500, bytes: code.slice(i * 500, i * 500 + 500) })).filter((_, i) => !skip.includes(i))
    expect(joinPieces(cut([]))).toEqual(code)
    expect(joinPieces(cut([3]))!.subarray(1500, 2000).every(b => b === 0)).toBe(true)
    expect(joinPieces(cut([3, 4]))).toBeNull()
    expect(joinPieces(cut([0]))).toBeNull()
    expect(joinPieces([])).toBeNull()
    expect(joinPieces([{ offset: 4_000_000_000, bytes: new Uint8Array(4) }])).toBeNull()
  })
  test('jobs survive a crash, repeat when added again, and give up in the end', async () => {
    const e = start(new FakeChain())
    let runs = 0
    void e.jobs.work('explain', async () => {
      runs++
      if (runs === 1) e.jobs.add('explain', 'x', 1)
    })
    e.jobs.add('explain', 'x', 1)
    await until(() => runs === 2)
    await until(() => !e.jobs.count().explain)
    let bad = 0
    void e.jobs.work(
      'handover',
      async () => {
        bad++
        throw new Error('no')
      },
      { tries: 2 },
    )
    e.jobs.add('handover', 'y')
    await until(() => bad === 1)
    e.db.prepare("update jobs set not_before = 0 where kind = 'handover'").run()
    e.jobs.add('handover', 'y')
    await until(() => bad === 2)
    await until(() => !e.jobs.count().handover)
  })
  test('old numbers fade', () => {
    const e = start(new FakeChain())
    e.db.prepare('insert into programs (program, pda, slot, first_seen, used) values (?, ?, 1, 1, 100)').run(app, 'x')
    maintain(e.db)
    expect(e.db.prepare('select used from programs').get()).toEqual({ used: 90 })
  })
})

function headersOf(chain: FakeChain) {
  return [...chain.accounts].filter(([, a]) => a.data[0] === 3 && a.owner.startsWith('BPFLoaderUp')).map(([pda, a]) => ({ pda, slot: Number(new DataView(a.data.buffer, a.data.byteOffset).getBigUint64(4, true)), authority: a.data[12] ? base58encode(a.data.subarray(13, 45)) : null }))
}
function uploadsOf(chain: FakeChain) {
  return [...chain.accounts].filter(([, a]) => a.data[0] === 1 && a.owner.startsWith('BPFLoaderUp')).map(([address, a]) => ({ address, authority: a.data[4] ? base58encode(a.data.subarray(5, 37)) : null, size: a.data.length - 37 }))
}
