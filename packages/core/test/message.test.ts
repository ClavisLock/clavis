import { readFileSync } from 'node:fs'
import { getAddressEncoder, getBase58Decoder, getCompiledTransactionMessageDecoder, getProgramDerivedAddress, getTransactionDecoder } from '@solana/kit'
import * as L from 'lighthouse-sdk'
import { describe, expect, test } from 'vitest'
import {
  addressBytes, base58decode, base58encode, clockSlotCheck, clockTimeCheck, decodeCheck, isAddress, parseLoaderAccount, parseTransaction, programDataAddress, programDataCheck,
  serializeTransaction, toHex, UPGRADEABLE_LOADER,
} from '../src/index.js'

const fixtures: { version: 'legacy' | 0 | 1; tx: string }[] = JSON.parse(readFileSync(new URL('./fixtures/transactions.json', import.meta.url), 'utf8'))
const JUP = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'

describe('wire format', () => {
  test('there are real transactions of every version', () => {
    for (const v of ['legacy', 0, 1]) expect(fixtures.filter(f => f.version === v).length).toBeGreaterThan(10)
  })

  test('real transactions survive reading and writing byte for byte', () => {
    for (const f of fixtures) {
      const bytes = new Uint8Array(Buffer.from(f.tx, 'base64'))
      const tx = parseTransaction(bytes)
      expect(tx.version).toBe(f.version)
      expect(toHex(serializeTransaction(tx))).toBe(toHex(bytes))
    }
  })

  test('reads the same accounts and instructions as Solana Kit', () => {
    for (const f of fixtures) {
      const bytes = new Uint8Array(Buffer.from(f.tx, 'base64'))
      const tx = parseTransaction(bytes)
      const kit = getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(bytes).messageBytes) as any
      expect(tx.accounts).toEqual([...kit.staticAccounts])
      expect(tx.signerCount).toBe(kit.header.numSignerAccounts)
      if (kit.version === 1) {
        expect(tx.instructions.map(i => i.program)).toEqual(kit.instructionHeaders.map((h: any) => h.programAccountIndex))
        expect(tx.instructions.map(i => toHex(i.data))).toEqual(kit.instructionPayloads.map((p: any) => toHex(p.instructionData)))
      } else {
        expect(tx.instructions.map(i => [i.program, i.accounts, toHex(i.data)])).toEqual(
          kit.instructions.map((i: any) => [i.programAddressIndex, [...(i.accountIndices ?? [])], toHex(i.data ?? new Uint8Array())]),
        )
      }
    }
  })

  test('cut, longer and damaged transactions are refused, never misread', () => {
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (const f of fixtures.slice(0, 60)) {
      const bytes = new Uint8Array(Buffer.from(f.tx, 'base64'))
      for (let i = 0; i < 12; i++) expect(() => parseTransaction(bytes.subarray(0, rnd(bytes.length)))).toThrow()
      expect(() => parseTransaction(new Uint8Array([...bytes, 0]))).toThrow()
      for (let i = 0; i < 40; i++) {
        const broken = new Uint8Array(bytes)
        broken[rnd(bytes.length)] = rnd(256)
        try {
          expect(toHex(serializeTransaction(parseTransaction(broken)))).toBe(toHex(broken))
        } catch (e) {
          expect((e as Error).name).toBe('TransactionFormatError')
        }
      }
    }
    expect(() => parseTransaction(new Uint8Array([130, 1, 0, 0]))).toThrow(/version 2/)
    expect(() => parseTransaction(new Uint8Array())).toThrow()
  })
})

describe('addresses', () => {
  test('base58 round trip', () => {
    for (let i = 0; i < 200; i++) {
      const b = new Uint8Array(32).map((_, j) => (j < i % 5 ? 0 : (i * 31 + j * 17) & 255))
      expect(toHex(base58decode(base58encode(b)))).toBe(toHex(b))
      expect(base58encode(b)).toBe(getBase58Decoder().decode(b))
    }
    expect(isAddress(JUP)).toBe(true)
    expect(isAddress(JUP + '1')).toBe(false)
    expect(isAddress('0OIl')).toBe(false)
    expect(isAddress(`${JUP} `)).toBe(false)
  })
  test('ProgramData address matches Solana Kit', async () => {
    const programs = [...new Set(fixtures.slice(0, 80).flatMap(f => { const t = parseTransaction(new Uint8Array(Buffer.from(f.tx, 'base64'))); return t.instructions.map(i => t.accounts[i.program]!) }))]
    expect(programs.length).toBeGreaterThan(8)
    for (const p of programs) {
      const [pda] = await getProgramDerivedAddress({ programAddress: UPGRADEABLE_LOADER as any, seeds: [getAddressEncoder().encode(p as any)] })
      expect(programDataAddress(p)).toBe(pda)
    }
  })
})

describe('Lighthouse instruction data is the same as the official SDK', () => {
  const state = (value: any) => L.upgradeableLoaderStateAssertion('ProgramData', [value])
  const slot = (n: bigint) => state({ __kind: 'Slot', value: n, operator: L.IntegerOperator.Equal })
  const auth = (a: string | null) => state({ __kind: 'UpgradeAuthority', value: a, operator: L.EquatableOperator.Equal })
  const one = (a: any) => toHex(new Uint8Array(L.getAssertUpgradeableLoaderAccountInstructionDataEncoder().encode({ logLevel: 0, assertion: a })))
  const many = (...a: any[]) => toHex(new Uint8Array(L.getAssertUpgradeableLoaderAccountMultiInstructionDataEncoder().encode({ logLevel: 0, assertions: a })))
  const clock = (kind: any, value: bigint, operator: any) =>
    toHex(new Uint8Array(L.getAssertSysvarClockInstructionDataEncoder().encode({ logLevel: 0, assertion: { __kind: kind, value, operator } as any })))

  test('slot, key, nobody, both', () => {
    for (const n of [1, 484256245, 4294967296, 9007199254740991]) expect(toHex(programDataCheck({ slot: n }))).toBe(one(slot(BigInt(n))))
    expect(toHex(programDataCheck({ authority: JUP }))).toBe(one(auth(JUP)))
    expect(toHex(programDataCheck({ authority: null }))).toBe(one(auth(null)))
    expect(toHex(programDataCheck({ slot: 5, authority: JUP }))).toBe(many(slot(5n), auth(JUP)))
    expect(toHex(programDataCheck({ slot: 5, authority: null }))).toBe(many(slot(5n), auth(null)))
  })
  test('clock', () => {
    expect(toHex(clockSlotCheck(484751401))).toBe(clock('Slot', 484751401n, L.IntegerOperator.GreaterThanOrEqual))
    expect(toHex(clockTimeCheck(1798000000))).toBe(clock('UnixTimestamp', 1798000000n, L.IntegerOperator.LessThanOrEqual))
  })
  test('checks can be read back', () => {
    expect(decodeCheck(programDataCheck({ slot: 9, authority: JUP }))).toEqual({ kind: 'programData', slot: 9, authority: JUP })
    expect(decodeCheck(programDataCheck({ authority: null }))).toEqual({ kind: 'programData', authority: null })
    expect(decodeCheck(clockSlotCheck(77))).toEqual({ kind: 'clockSlot', slot: 77 })
    expect(decodeCheck(clockTimeCheck(77))).toEqual({ kind: 'clockTime', time: 77 })
    expect(decodeCheck(new Uint8Array([13, 0, 3, 1]))).toBeNull()
    // "not equal" looks almost the same and must not count as a lock
    const other = programDataCheck({ slot: 9 })
    other[other.length - 1] = 1
    expect(decodeCheck(other)).toBeNull()
  })
})

test('loader accounts', () => {
  const pd = new Uint8Array(45)
  pd[0] = 3
  pd[4] = 200
  pd[12] = 1
  pd.set(addressBytes(JUP), 13)
  expect(parseLoaderAccount(pd)).toEqual({ kind: 'programData', slot: 200, authority: JUP })
  pd[12] = 0
  expect(parseLoaderAccount(pd)).toEqual({ kind: 'programData', slot: 200, authority: null })
  pd[12] = 7
  expect(parseLoaderAccount(pd)).toBeNull()
  expect(parseLoaderAccount(new Uint8Array([3, 0, 0, 0, 1]))).toBeNull()
  expect(parseLoaderAccount(new Uint8Array([0, 0, 0, 0]))).toEqual({ kind: 'closed' })
})
