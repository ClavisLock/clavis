import { beforeEach, describe, expect, test } from 'vitest'
import { type Approval, base58encode, makeApproval, mergeApprovals, sameApprovals, type SyncBox, SyncKey, type SyncServer, type SyncState, syncApprovals, verifySyncBox } from '../src/index.js'

const program = (n: number) => base58encode(new Uint8Array(32).fill(n))
const approve = (n: number, at = 1000, more: object = {}): Approval => makeApproval({ program: program(n), slot: 5, codeHash: 'ab'.repeat(32), authority: null }, { now: at, ...more })
const names = (l: Approval[]) => l.map(a => a.program).sort()

/** A server as ours, and as a bad one would be. */
class Server implements SyncServer {
  box: SyncBox | null = null
  before: (() => Promise<void>) | null = null
  saves = 0
  async readSync(_id: string, after = 0) {
    return this.box && this.box.seq <= after ? { seq: this.box.seq } : this.box
  }
  async saveSync(id: string, b: SyncBox) {
    const f = this.before
    this.before = null
    await f?.()
    if (!verifySyncBox(id, b)) throw new Error('refused')
    if (this.box && b.seq <= this.box.seq) return false
    this.box = b
    this.saves++
    return true
  }
}
/** One phone or computer. */
class Device {
  state: SyncState = { base: [], seq: 0 }
  constructor(readonly server: Server, readonly key: SyncKey, public list: Approval[] = []) {}
  async round() {
    const r = await syncApprovals(this.server, this.key, this.state, this.list)
    if (!r) return null
    this.list = r.list
    this.state = { base: r.base, seq: r.seq }
    return r
  }
}

describe('the code', () => {
  test('makes the same keys on every device, alone and in its link', () => {
    const k = SyncKey.create()
    expect(k.code).toMatch(/^[A-Za-z0-9_-]{43}$/)
    for (const t of [k.code, ` ${k.link('https://clavislock.app')}\n`, k.link('http://localhost:3000')]) expect(SyncKey.parse(t).id).toBe(k.id)
    expect(k.link('https://clavislock.app')).toBe(`https://clavislock.app/app/link#${k.code}`)
    expect(SyncKey.create().id).not.toBe(k.id)
    expect(new SyncKey(new Uint8Array(32).fill(7)).id).toBe(new SyncKey(new Uint8Array(32).fill(7)).id)
  })
  test('anything else is refused', () => {
    const k = SyncKey.create()
    for (const t of ['', 'hello', k.code.slice(1), `${k.code}A`, `https://clavislock.app/app/link`, `javascript:x#${k.code}`, `${k.code.slice(0, 42)}_`.replace(/.$/, c => (k.code.endsWith(c) ? '-' : c)), k.id]) {
      if (t === k.code) continue
      let id: string | null = null
      try {
        id = SyncKey.parse(t).id
      } catch {
        /* refused */
      }
      expect(id === k.id, t).toBe(false)
    }
    expect(() => new SyncKey(new Uint8Array(31))).toThrow()
  })
})

describe('the box', () => {
  const k = SyncKey.create()
  test('opens with the code and with nothing else', async () => {
    const b = await k.close([approve(1), approve(2)], 3)
    expect(verifySyncBox(k.id, b)).toBe(true)
    expect(names((await k.open(b))!)).toEqual(names([approve(1), approve(2)]))
    expect(atob(b.box)).not.toContain(program(1))
    await expect(SyncKey.create().open(b)).rejects.toThrow('did not pass')
  })
  test('does not say how many apps are in it', async () => {
    const size = async (l: Approval[]) => (await k.close(l, 1)).box.length
    expect(await size([])).toBe(await size([approve(1), approve(2), approve(3)]))
  })
  test('cannot be changed, renumbered or moved to another list', async () => {
    const b = await k.close([approve(1)], 3)
    const other = SyncKey.create()
    expect(verifySyncBox(k.id, { ...b, seq: 4 })).toBe(false)
    expect(verifySyncBox(other.id, b)).toBe(false)
    expect(verifySyncBox(k.id, { ...b, box: `A${b.box.slice(1)}` === b.box ? `B${b.box.slice(1)}` : `A${b.box.slice(1)}` })).toBe(false)
    expect(verifySyncBox(k.id, { ...b, box: '' })).toBe(false)
    for (const x of [{}, { ...b, seq: 0 }, { ...b, seq: 1.5 }, { ...b, signature: '' }, { ...b, box: null }, { ...b, signature: 'zz'.repeat(64) }]) expect(verifySyncBox(k.id, x as SyncBox)).toBe(false)
    expect(verifySyncBox('x', b)).toBe(false)
  })
})

describe('bringing two lists together', () => {
  const [a, b, c] = [approve(1), approve(2), approve(3)]
  test('a change on one side counts', () => {
    expect(names(mergeApprovals([], [a], [b]))).toEqual(names([a, b]))
    expect(names(mergeApprovals([a, b], [a, b, c], [a, b]))).toEqual(names([a, b, c]))
    expect(names(mergeApprovals([a, b], [a], [a, b]))).toEqual(names([a]))
    expect(names(mergeApprovals([a, b], [a, b], [b]))).toEqual(names([b]))
    expect(names(mergeApprovals([a, b], [b], [a, c]))).toEqual(names([c]))
  })
  test('both changed the same app: the later approval counts, from either side', () => {
    const [x, y] = [approve(1, 2000), approve(1, 3000)]
    expect(mergeApprovals([a], [x], [y])).toEqual([y])
    expect(mergeApprovals([a], [y], [x])).toEqual([y])
    expect(mergeApprovals([], [x], [y])).toEqual([y])
  })
  test('an app that was taken off comes back only with a new approval, not with a new rule', () => {
    const rule = { ...a, rule: { code: 'any', key: true } as const }
    expect(mergeApprovals([a], [], [rule])).toEqual([])
    expect(mergeApprovals([a], [rule], [])).toEqual([])
    expect(mergeApprovals([a], [], [approve(1, 2000)])).toEqual([approve(1, 2000)])
  })
})

describe('devices', () => {
  let server: Server, computer: Device, phone: Device
  beforeEach(() => {
    const key = SyncKey.create()
    server = new Server()
    computer = new Device(server, key, [approve(1), approve(2)])
    phone = new Device(server, SyncKey.parse(key.code), [approve(3)])
  })
  test('end with the same list, and nothing is saved when nothing changed', async () => {
    await computer.round()
    await phone.round()
    await computer.round()
    expect(names(phone.list)).toEqual(names([approve(1), approve(2), approve(3)]))
    expect(sameApprovals(phone.list, computer.list)).toBe(true)
    const n = server.saves
    for (const d of [phone, computer, phone]) await d.round()
    expect(server.saves).toBe(n)
    // the phone approves a new version, the computer knows it
    phone.list = [...phone.list.filter(a => a.program !== program(1)), approve(1, 5000)]
    await phone.round()
    await computer.round()
    expect(computer.list.find(a => a.program === program(1))!.approvedAt).toBe(5000)
    computer.list = []
    await computer.round()
    await phone.round()
    expect(phone.list).toEqual([])
  })
  test('two that save at the same moment lose nothing', async () => {
    await computer.round()
    await phone.round()
    await computer.round()
    computer.list = [...computer.list, approve(4)]
    phone.list = [...phone.list, approve(5)]
    server.before = async () => void (await phone.round())
    await computer.round()
    await phone.round()
    expect(names(phone.list)).toEqual(names([1, 2, 3, 4, 5].map(n => approve(n))))
    expect(sameApprovals(phone.list, computer.list)).toBe(true)
  })
  test('an older list from the server is refused, and so is one it made up', async () => {
    await computer.round()
    const old = server.box!
    computer.list = [approve(1)]
    await computer.round()
    server.box = old
    await expect(computer.round()).rejects.toThrow('older list')
    server.box = await SyncKey.create().close([approve(9)], 50)
    await expect(computer.round()).rejects.toThrow('did not pass')
    expect(names(computer.list)).toEqual(names([approve(1)]))
  })
  test('a server that lost everything gets the list back from any device', async () => {
    await computer.round()
    await phone.round()
    server.box = null
    await phone.round()
    await computer.round()
    expect(computer.list).toHaveLength(3)
  })
  test('sharing ends for every device, and each one keeps its own list', async () => {
    await computer.round()
    await phone.round()
    server.box = phone.key.end(server.box!.seq + 1)
    expect(await computer.round()).toBeNull()
    expect(computer.list).toHaveLength(2)
  })
})
