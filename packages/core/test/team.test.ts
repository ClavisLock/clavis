import { ed25519 } from '@noble/curves/ed25519'
import { describe, expect, test } from 'vitest'
import {
  base58encode, canonical, compareLockFiles, makeApproval, newTeam, nextRevision, parseLockFile, type TeamBody, teamMessage, type TeamRevision, toBase64, verifyTeam, writeLockFile,
} from '../src/index.js'

const person = (n: number) => {
  const secret = new Uint8Array(32).fill(n)
  return { address: base58encode(ed25519.getPublicKey(secret)), sign: (body: TeamBody): TeamRevision => ({ body, signature: toBase64(ed25519.sign(new TextEncoder().encode(teamMessage(body)), secret)) }) }
}
const ann = person(1)
const ben = person(2)
const eve = person(3)
const app = (n: number, slot = 100) => makeApproval({ program: base58encode(new Uint8Array(32).fill(n)), slot, codeHash: 'ab'.repeat(32), authority: null }, { now: 1000 })

function chain() {
  const r0 = ann.sign(newTeam({ name: 'Desk', members: [ann.address, ben.address], approvals: [app(5)], signer: ann.address, at: 1 }))
  const r1 = ben.sign(nextRevision(r0.body, { approvals: [app(5), app(6)], signer: ben.address, at: 2 }))
  const r2 = ann.sign(nextRevision(r1.body, { members: [ann.address], signer: ann.address, at: 3 }))
  return { id: r0.body.team, list: [r0, r1, r2] }
}

describe('team lists', () => {
  test('a signed chain is accepted and gives the newest list', () => {
    const { id, list } = chain()
    const r = verifyTeam(id, JSON.parse(JSON.stringify(list)))
    expect(r.body.approvals.length).toBe(2)
    expect(r.body.members).toEqual([ann.address])
    expect(r.pin.seq).toBe(2)
  })
  test('the wallet text names the list and the numbers', () => {
    const { list } = chain()
    expect(teamMessage(list[1]!.body)).toMatch(/^Clavis team lock\nList: Desk\nId: [0-9a-f]{64}\nRevision: 1\nApps: 2\nMembers: 2\nContent: [0-9a-f]{64}$/)
  })
  test('a server cannot change, drop, add or reorder anything', () => {
    const { id, list } = chain()
    const copy = () => JSON.parse(JSON.stringify(list)) as TeamRevision[]
    const broken: [string, TeamRevision[]][] = []
    const edit = (name: string, f: (c: TeamRevision[]) => TeamRevision[] | void) => {
      const c = copy()
      broken.push([name, f(c) ?? c])
    }
    edit('slot swapped', c => void (c[1]!.body.approvals[1]!.slot = 999))
    edit('slot swapped in first', c => void (c[0]!.body.approvals[0]!.slot = 999))
    edit('member added', c => void c[2]!.body.members.push(eve.address))
    edit('first dropped', c => c.slice(1))
    edit('middle dropped', c => [c[0]!, c[2]!])
    edit('order', c => [c[0]!, c[2]!, c[1]!])
    edit('signature of another', c => void (c[1]!.signature = c[2]!.signature))
    edit('stranger signs', c => [...c, eve.sign(nextRevision(c[2]!.body, { approvals: [], signer: eve.address }))])
    edit('stranger signs with a member name', c => [...c, eve.sign(nextRevision(c[2]!.body, { approvals: [], signer: ann.address }))])
    edit('removed member signs', c => [...c, ben.sign(nextRevision(c[2]!.body, { approvals: [], signer: ben.address }))])
    edit('unknown field', c => void ((c[2]!.body as any).note = 'x'))
    for (const [name, c] of broken) expect(() => verifyTeam(id, c), name).toThrow()
    const other = eve.sign(newTeam({ name: 'Desk', members: [eve.address], approvals: [app(5, 7)], signer: eve.address, at: 1 }))
    expect(() => verifyTeam(id, [other])).toThrow()
  })
  test('an older or a different list is refused once a newer one was seen', () => {
    const { id, list } = chain()
    const { pin } = verifyTeam(id, list)
    expect(verifyTeam(id, list, pin).pin).toEqual(pin)
    expect(() => verifyTeam(id, list.slice(0, 2), pin)).toThrow(/older/)
    const fork = [list[0]!, ann.sign(nextRevision(list[0]!.body, { approvals: [], signer: ann.address, at: 5 }))]
    expect(() => verifyTeam(id, fork, verifyTeam(id, list.slice(0, 2)).pin)).toThrow(/different/)
    const longer = [...list, ann.sign(nextRevision(list[2]!.body, { name: 'Desk two', signer: ann.address }))]
    expect(verifyTeam(id, longer, pin).pin.seq).toBe(3)
  })
  test('a closed list stays closed', () => {
    const { id, list } = chain()
    const closed = [...list, ann.sign(nextRevision(list[2]!.body, { closed: true, signer: ann.address }))]
    expect(verifyTeam(id, closed).body.closed).toBe(true)
    expect(() => verifyTeam(id, [...closed, ann.sign(nextRevision(closed[3]!.body, { signer: ann.address }))])).toThrow(/closed/)
  })
})

test('canonical JSON', () => {
  expect(canonical({ b: 1, a: [true, null, 'x"'], c: undefined })).toBe('{"a":[true,null,"x\\""],"b":1}')
  expect(() => canonical({ a: 1.5 })).toThrow()
})

describe('clavis.lock', () => {
  const file = { apps: [app(9), app(4)] }
  test('is written the same way every time and read back', () => {
    const text = writeLockFile(file)
    expect(writeLockFile(parseLockFile(text))).toBe(text)
    expect(writeLockFile({ apps: [...file.apps].reverse() })).toBe(text)
  })
  test('refuses anything it does not fully understand', () => {
    for (const bad of ['', '[]', '{}', '{"clavis":2,"apps":[]}', '{"clavis":1,"apps":{}}', '{"clavis":1,"apps":[],"x":1}', JSON.stringify({ clavis: 1, apps: [app(4), app(4)] }), JSON.stringify({ clavis: 1, apps: [{ ...app(4), slot: '9' }] })])
      expect(() => parseLockFile(bad), bad).toThrow()
  })
  test('names every kind of difference', () => {
    const b = app(4)
    const changes = compareLockFiles({ apps: [b, app(5)] }, { apps: [{ ...b, slot: 7, authority: base58encode(new Uint8Array(32).fill(8)), rule: { code: 'any', key: true }, expiresAt: 9, name: 'x' }, app(6)] })
    expect(changes.map(c => c.kind).sort()).toEqual(['added', 'key', 'label', 'removed', 'rule', 'time-limit', 'version'])
  })
})
