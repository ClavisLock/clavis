import type { Comparison } from '../program/compare.ts'
import type { ReplayResult } from '../program/replay.ts'
import type { EventRow } from '../watch.ts'

export type Level = 'same' | 'control' | 'interface' | 'behaviour' | 'logic' | 'rebuild' | 'unknown'
export const LEVEL_NAME: Record<Level, string> = {
  same: 'Same code',
  control: 'Control changed',
  interface: 'Instructions changed',
  behaviour: 'Behaviour changed',
  logic: 'Logic changed',
  rebuild: 'Rebuilt',
  unknown: 'Not compared',
}

/** Words in an instruction's name that speak of who controls the app or its funds. */
const CONTROL = /(admin|authorit|owner|pause|freeze|withdraw|sweep|migrat|rescue|emergency|upgrade|multisig|governance)/i

/** Everyday user actions that contain one of those words. */
const EVERYDAY = /^(withdraw|withdraw_?(sol|liquidity|stake|tokens?|obligation_?collateral.*|obligation.*|reserve_?liquidity.*|single_?token.*|all_?token.*))$/i
export const isControlName = (name: string): boolean => CONTROL.test(name) && !EVERYDAY.test(name)

export interface Levelled {
  level: Level
  facts: Level[]
}

/** Fixed rules, first match wins. See docs/specs/change-levels.md. */
export function levelOf(e: Pick<EventRow, 'kind' | 'from_key' | 'to_key'>, c: Comparison | null, replays: ReplayResult[]): Levelled {
  if (e.kind === 'key' || e.kind === 'frozen') return { level: 'control', facts: ['control'] }
  const keyMoved = e.kind === 'change' && e.from_key !== null && e.to_key !== e.from_key
  if (!c) return keyMoved ? { level: 'control', facts: ['control'] } : { level: 'unknown', facts: [] }
  const facts: Level[] = []
  const names = [...c.instructions.added, ...c.instructions.removed]
  if (keyMoved || names.some(isControlName)) facts.push('control')
  if (names.length || c.shape.length) facts.push('interface')
  if (behaviourChanged(replays)) facts.push('behaviour')
  if (!c.sameCode && !c.rebuilt && (c.functions.changed || c.functions.added || c.functions.removed || c.texts.added.length || c.texts.removed.length || c.numbers.length || c.constants.length)) facts.push('logic')
  if (c.rebuilt && (c.texts.added.length || c.texts.removed.length || c.mentions.added.length || c.mentions.removed.length)) facts.push('logic')
  if (c.rebuilt) facts.push('rebuild')
  if (c.sameCode && !facts.length) facts.push('same')
  // another file with the same functions, texts and numbers in it
  if (!facts.length) facts.push('rebuild')
  return { level: facts[0]!, facts }
}

/** The new code gave other results, or refused what the old code did, for the same transaction. */
export const behaviourChanged = (list: ReplayResult[]): boolean => list.some(r => r.before.ok && (!r.after.ok || r.differences.length > 0))
