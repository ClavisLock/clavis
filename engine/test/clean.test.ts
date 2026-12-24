import { hashCode } from '@clavis/core'
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { clean, used } from '../src/clean.ts'
import { type Db, openDb } from '../src/db.ts'
import { CodeStore } from '../src/store.ts'
import { buildProgram } from './build.ts'

let dir: string
let db: Db
let store: CodeStore
/** Code that packs badly on its own and well against its neighbour, like real versions of one app. */
const noise = Buffer.from(Array.from({ length: 60_000 }, (_, i) => hashCode(new Uint8Array([i & 255, i >> 8, 1]))).slice(0, 1500).join(''), 'hex')
const code = (n: number) => new Uint8Array(buildProgram({ instructions: ['Swap'], numbers: [n], extra: noise, filler: 40 }))
const files = () => readdirSync(join(dir, 'code'), { recursive: true }).map(String).filter(f => f.includes('.'))
/** As if everything was written long ago. */
const old = () => {
  const t = Date.now() / 1000 - 9 * 86_400
  for (const f of files()) utimesSync(join(dir, 'code', f), t, t)
}
const app = (name: string, slot: number, more: { used?: number; closed?: number } = {}) => db.prepare('insert into programs (program, pda, slot, authority, first_seen, used, closed) values (?, ?, ?, null, 1, ?, ?)').run(name, `pda ${name}`, slot, more.used ?? 0, more.closed ?? 0)
const change = (name: string, from: number, to: number) => db.prepare("insert into events (kind, program, slot, time, seen, from_slot) values ('change', ?, ?, 1, 1, ?)").run(name, to, from)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'clavis-clean-'))
  db = openDb(join(dir, 'c.db'))
  store = new CodeStore(db, join(dir, 'code'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('packing old versions', () => {
  test('takes a fraction of the room and gives back every byte', () => {
    const [a, b] = [store.put(code(1)).hash, store.put(code(2)).hash]
    const saved = store.pack(a, b)
    expect(saved).toBeGreaterThan(5000)
    expect(files().filter(f => f.endsWith('.diff'))).toHaveLength(1)
    expect(store.has(a)).toBe(true)
    expect(store.packedOn(a)).toBe(b)
    // read by path, as the worker does, it is a normal file again
    expect(store.path(a)).toMatch(/\.zst$/)
    expect(hashCode(store.get(a)!)).toBe(a)
    expect(store.packedOn(a)).toBeNull()
    expect(files().every(f => f.endsWith('.zst'))).toBe(true)
  })
  test('never in a circle, never a base away from under a packed file', () => {
    const [a, b, c] = [1, 2, 3].map(n => store.put(code(n)).hash) as [string, string, string]
    expect(store.pack(a, b)).toBeGreaterThan(0)
    expect(store.pack(b, a)).toBe(0)
    expect(store.pack(b, c)).toBeGreaterThan(0)
    expect(store.pack(c, a)).toBe(0)
    expect(store.drop(b)).toBe(0)
    expect(store.drop(c)).toBe(0)
    // the chain is put back from the far end
    expect(hashCode(store.get(a)!)).toBe(a)
    // the same code arriving again does not make a second copy
    store.pack(a, c)
    expect(store.put(code(1)).fresh).toBe(false)
    expect(files().filter(f => f.includes(a))).toHaveLength(1)
  })
})

describe('making room', () => {
  test('half uploads go, everything something points at stays', async () => {
    app('one', 20, { used: 5 })
    const live = store.addVersion('one', 20, code(1), 'chain')
    const before = store.addVersion('one', 10, code(2), 'chain')
    change('one', 10, 20)
    const [half, openUpload, gone, kept, fresh] = [3, 4, 5, 6, 7].map(n => store.put(code(n)).hash) as [string, string, string, string, string]
    db.prepare("insert into uploads (address, size, first_seen, last_seen, hash, gone) values ('u', 1, 1, 1, ?, 0), ('v', 1, 1, 1, ?, 9)").run(openUpload, gone)
    db.prepare("insert into swaps (wallet, signature, slot, time, program, swap) values ('w', 's', 1, 1, 'one', 1)").run()
    db.prepare("insert into captures values ('s', 1, 1, x'00', 1), ('t', 1, 1, x'00', 1)").run()
    db.prepare("insert into capture_codes values ('s', 'x', ?), ('t', 'x', ?)").run(kept, half)
    old()
    const t = Date.now() / 1000
    utimesSync(store.path(fresh), t, t)
    writeFileSync(join(dir, 'code', half.slice(0, 2), `${'0'.repeat(64)}.part`), 'x')
    utimesSync(join(dir, 'code', half.slice(0, 2), `${'0'.repeat(64)}.part`), 1, 1)
    const r = await clean(db, store, store.dir, () => 0.2)
    expect(r).toMatchObject({ dropped: 2, packed: 0 })
    for (const h of [live, before, openUpload, kept, fresh]) expect(store.has(h)).toBe(true)
    for (const h of [half, gone]) expect(store.has(h)).toBe(false)
    expect(files().some(f => f.endsWith('.part'))).toBe(false)
    expect(db.prepare('select signature from captures').all()).toEqual([{ signature: 's' }])
  })

  test('when the disk fills up old versions are packed, and what an event shows is never deleted', async () => {
    app('one', 30, { used: 5 })
    const shown = [store.addVersion('one', 10, code(1), 'chain'), store.addVersion('one', 20, code(2), 'chain')]
    const live = store.addVersion('one', 30, code(3), 'chain')
    change('one', 10, 20)
    change('one', 20, 30)
    // nobody uses this one. An event shows the middle version, nothing shows the first.
    app('two', 300)
    const loose = store.addVersion('two', 100, code(11), 'chain')
    const only = store.addVersion('two', 200, code(12), 'chain')
    const current = store.addVersion('two', 300, code(13), 'chain')
    change('two', 200, 300)
    old()
    const r = await clean(db, store, store.dir, () => 0.99)
    expect(r.packed).toBeGreaterThanOrEqual(4)
    expect(store.tight).toBe(true)
    for (const h of [...shown, live, only, current]) expect(hashCode(store.get(h)!)).toBe(h)
    expect(store.has(loose)).toBe(false)
    expect(db.prepare("select slot from versions where program = 'two' order by slot").all()).toEqual([{ slot: 200 }, { slot: 300 }])
    // the live ones are never packed, so nothing that is asked for often has to be put back
    expect(store.packedOn(live)).toBeNull()
    expect(store.packedOn(current)).toBeNull()
  })

  test('stops when there is room again', async () => {
    app('one', 50, { used: 5 })
    for (const n of [10, 20, 30, 40, 50]) store.addVersion('one', n, code(n), 'chain')
    old()
    let share = 0.8
    const r = await clean(db, store, store.dir, () => (share -= 0.09))
    expect(r.packed).toBeGreaterThan(0)
    expect(r.packed).toBeLessThan(4)
    expect(store.tight).toBe(false)
  })

  test('asks the system how full the disk is', () => {
    const n = used(dir)!
    expect(n).toBeGreaterThan(0)
    expect(n).toBeLessThan(1)
    expect(used('/no/such/place')).toBeNull()
    expect(existsSync(dir)).toBe(true)
  })
})
