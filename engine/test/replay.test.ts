import { describe, expect, test } from 'vitest'
import { type Step, stepsInPlace } from '../src/program/replay.ts'

const APP = 'KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD'
const BOT = 'CYCLEeEkSEeZQYFJKdNmEHsbVQAZJDwTXQTvLaKcXQBh'
const BUDGET = 'ComputeBudget111111111111111111111111111111'
const SYSTEM = '11111111111111111111111111111111'
const step = (program: string, ...data: number[]): Step => ({ program, accounts: [], data: Uint8Array.from(data) })

// borrow is at place 3 and the repay names that place
const tx = [step(BUDGET, 2, 1, 0, 0, 0), step(SYSTEM, 4, 0, 0, 0), step(BOT, 9), step(APP, 1), step(BOT, 8), step(APP, 2, 3)]

describe('transactions that look at their own shape', () => {
  test('the whole transaction keeps every instruction at its place', () => {
    const out = stepsInPlace(tx, null)
    expect(out.map(s => s.program)).toEqual(tx.map(s => s.program))
    expect(out[3]).toBe(tx[3])
    expect(out[5]).toBe(tx[5])
    // the used up nonce became a payment of nothing, the limit the highest there is
    expect([...out[1]!.data]).toEqual([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(new DataView(out[0]!.data.buffer).getUint32(1, true)).toBe(1_400_000)
  })
  test('without the other apps the borrow and the repay stay where they were', () => {
    const out = stepsInPlace(tx, APP)
    expect(out.length).toBe(tx.length)
    expect(out.flatMap((s, i) => (s.program === APP ? [i] : []))).toEqual([3, 5])
    expect(out.some(s => s.program === BOT)).toBe(false)
  })
})
