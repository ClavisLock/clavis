import { base58encode, hashCode, sha256 } from '@clavis/core'
import { describe, expect, test } from 'vitest'
import { checkSentences } from '../src/explain/check.ts'
import { buildEvidence, explainByRules } from '../src/explain/evidence.ts'
import { compare, likeness, unpack } from '../src/program/compare.ts'
import { analyse, indexKnown, readSecurityText, snake, summariseIdl } from '../src/program/findings.ts'
import { murmur3 } from '../src/program/sbpf.ts'
import { buildProgram, fixture } from './build.ts'

const base = { instructions: ['Swap', 'Deposit'], texts: ['Fee is above the limit'], numbers: [25, 10_000], filler: 40 }
const cmp = (a: Uint8Array, b: Uint8Array, more = {}) => compare(analyse(a), analyse(b), { sameCode: hashCode(a) === hashCode(b), ...more })

describe('reading programs', () => {
  test('system call numbers', () => {
    expect(murmur3('sol_log_')).toBe(0x207559bd)
    expect(murmur3('abort')).toBe(0xb6fc1a11)
    expect(murmur3('sol_invoke_signed_rust')).toBe(0xd7449092)
  })
  test('finds instructions, tags, texts and functions', () => {
    const f = analyse(buildProgram(base)).findings
    expect(f.sbpf).toBe(3)
    expect(f.instructions).toEqual([{ name: 'Deposit', source: 'code', tag: true }, { name: 'Swap', source: 'code', tag: true }])
    expect(f.texts).toEqual(['Fee is above the limit'])
    expect(f.functionCount).toBe(43)
    expect(f.syscalls).toEqual(['sol_log_'])
    expect(f.anchor).toBe(true)
  })
  test('reads real programs of the older format', () => {
    const lighthouse = analyse(fixture('lighthouse')).findings
    expect(lighthouse.sbpf).toBe(0)
    expect(lighthouse.functionCount).toBeGreaterThan(100)
    expect(analyse(fixture('memo-new')).findings.texts.join(' ')).toMatch(/Memo \(len/)
    expect(analyse(fixture('ata')).findings.syscalls).toContain('sol_invoke_signed_rust')
  })
  test('app addresses written into the program', () => {
    const address = Buffer.from(Array.from({ length: 32 }, (_, i) => 200 - i))
    const known = indexKnown(new Map([['6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', new Uint8Array(32).fill(1)]]))
    expect(analyse(buildProgram({ ...base, addresses: [address] }), known).findings.mentions).toEqual([])
    const a = analyse(buildProgram({ ...base, addresses: [address] }), undefined).findings
    expect(a.mentions).toEqual([])
  })
  test('security.txt, without contact lines', () => {
    const extra = Buffer.from('=======BEGIN SECURITY.TXT V1=======\0name\0Tarn Swap\0project_url\0https://tarn.example\0contacts\0email:someone@tarn.example\0policy\0none\0=======END SECURITY.TXT V1=======\0')
    const s = readSecurityText(buildProgram({ ...base, extra }))
    expect(s).toEqual({ name: 'Tarn Swap', project_url: 'https://tarn.example', policy: 'none' })
  })
  test('broken files are refused quickly and never crash', () => {
    const good = buildProgram(base)
    expect(() => analyse(new Uint8Array(10))).toThrow()
    expect(() => analyse(new Uint8Array(5000).fill(7))).toThrow(/not a program/)
    let seed = 11
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const t = Date.now()
    for (const file of [good, fixture('memo-new')])
      for (let i = 0; i < 150; i++) {
        const b = new Uint8Array(file)
        for (let k = 0; k < 6; k++) b[rnd(i % 2 ? 200 : b.length)] = rnd(256)
        try {
          analyse(b)
        } catch (e) {
          expect((e as Error).name).toBe('ProgramFormatError')
        }
      }
    expect(Date.now() - t).toBeLessThan(30_000)
  })
})

describe('comparing', () => {
  test('two small numbers in one word are read as the one that changed', () => {
    expect(unpack([47244640257n, 51539607553n])).toEqual([11n, 12n])
    // amounts stay amounts
    for (const p of [[5_000_000_000n, 6_000_000_000n], [25n, 30n], [25n, 47244640257n]] as const) expect(unpack(p)).toBe(p)
  })
  test('same code', () => expect(cmp(buildProgram(base), buildProgram(base))).toMatchObject({ sameCode: true, rebuilt: false, functions: { changed: 0, added: 0, removed: 0 } }))
  test('added and removed instructions', () => {
    const c = cmp(buildProgram(base), buildProgram({ ...base, instructions: ['Swap', 'SetAdmin'] }))
    expect(c.instructions).toMatchObject({ added: ['SetAdmin'], removed: ['Deposit'], from: 2, to: 2, known: true })
    expect(c.rebuilt).toBe(false)
  })
  test('a short name inside a longer one is still seen', () => {
    const c = cmp(buildProgram({ ...base, instructions: ['Swap', 'SwapExactOut'] }), buildProgram({ ...base, instructions: ['SwapExactOut'] }))
    expect(c.instructions.removed).toEqual(['Swap'])
  })
  test('a changed number is named, and nothing else', () => {
    const c = cmp(buildProgram(base), buildProgram({ ...base, numbers: [30, 10_000] }))
    expect(c.numbers.map(n => [n.from, n.to])).toEqual([['25', '30']])
    expect(c.functions).toMatchObject({ same: 42, changed: 1, added: 0, removed: 0 })
    expect(c.instructions.added.length + c.instructions.removed.length + c.texts.added.length).toBe(0)
  })
  test('a changed address shows as long constants, not as amounts', () => {
    const wide = (a: bigint, b: bigint) => {
      const at = (n: bigint) => buildProgram({ ...base, long: [n, 0x1122334455667788n] })
      return cmp(at(a), at(b))
    }
    const c = wide(0xf0e1d2c3b4a59687n, 0x1f2e3d4c5b6a7988n)
    expect(c.numbers).toEqual([])
    expect(c.constants).toEqual([{ from: '0xf0e1d2c3b4a59687', to: '0x1f2e3d4c5b6a7988' }])
  })
  test('another address at the same place is named, before and after', () => {
    const one = Buffer.from(sha256(Buffer.from('one')))
    const two = Buffer.from(sha256(Buffer.from('two')))
    const c = cmp(buildProgram({ ...base, keys: [one] }), buildProgram({ ...base, keys: [two] }))
    expect(c.addresses).toEqual([{ from: base58encode(one), to: base58encode(two) }])
    expect(c.numbers).toEqual([])
    // only moved
    expect(cmp(buildProgram({ ...base, keys: [one] }), buildProgram({ ...base, extra: Buffer.alloc(64, 7), texts: ['Fee is above the limit', 'Something new'], keys: [one] })).addresses).toBeUndefined()
    const evidence = buildEvidence({ kind: 'change', from_key: null, to_key: null }, c, [])
    expect(explainByRules(evidence)).toMatchObject({ headline: 'An address in the code changed', sentences: [{ text: `An address in the code changed. It was ${base58encode(one)} and is now ${base58encode(two)}.` }, {}] })
    const kept = checkSentences(explainByRules(evidence).sentences, evidence, null)
    expect(kept.dropped).toEqual([])
  })
  test('texts', () => {
    const c = cmp(buildProgram(base), buildProgram({ ...base, texts: ['Fee is above the limit', 'Trading is paused'] }))
    expect(c.texts).toEqual({ added: ['Trading is paused'], removed: [] })
  })
  test('an older format before and the new one after counts as rebuilt', () => {
    const c = cmp(fixture('memo-new'), buildProgram(base))
    expect(c.rebuilt).toBe(true)
    expect(c.numbers).toEqual([])
  })
  test('interface files show changed inputs', () => {
    const idl = (args: object[], accounts: string[]) => summariseIdl(JSON.stringify({ instructions: [{ name: 'swap', accounts: accounts.map(name => ({ name })), args }] }))!
    const a = idl([{ name: 'amount', type: 'u64' }], ['user', 'pool'])
    const b = idl([{ name: 'amount', type: 'u64' }, { name: 'fee', type: { option: 'u16' } }], ['user', 'pool', 'treasury'])
    expect(cmp(buildProgram(base), buildProgram({ ...base, numbers: [1] }), { idlFrom: a, idlTo: b }).shape).toEqual([{ name: 'swap', accounts: { added: ['treasury'], removed: [] }, args: { added: ['fee: option<u16>'], removed: [] } }])
  })
  test('likeness tells apps apart', () => {
    const a = analyse(buildProgram(base))
    const next = analyse(buildProgram({ ...base, instructions: ['Swap', 'Deposit', 'Close'], numbers: [30, 9] }))
    const other = analyse(buildProgram({ instructions: ['Mint', 'Burn'], texts: ['Supply is fixed'], numbers: [1, 2, 3, 4], filler: 3 }))
    expect(likeness(a, next)).toBeGreaterThan(0.6)
    expect(likeness(a, other)).toBeLessThan(0.3)
  })
  test('names in one form', () => expect(['SwapExactOut', 'swapExactOut', 'swap_exact_out', 'SetURI'].map(snake)).toEqual(['swap_exact_out', 'swap_exact_out', 'swap_exact_out', 'set_uri']))
})
