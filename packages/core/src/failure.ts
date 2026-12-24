import type { AppLock } from './approvals.js'
import { decodeCheck, failedPart } from './lighthouse.js'
import { programDataAddress } from './loader.js'
import { type ParsedTransaction } from './message.js'
import { LIGHTHOUSE } from './programs.js'

export interface LockStop {
  /** The app whose check failed, or null when it was a time limit or a wait. */
  program: string | null
  reason: 'code' | 'key' | 'settings' | 'wait' | 'time-limit'
  /** The settings account that is not as approved. */
  account?: string
}

/**
 * Tells whether a failed transaction was stopped by the lock, from the error a node returns
 * (`{ InstructionError: [index, { Custom: code }] }`). Any other failure returns null.
 */
export function readStop(error: unknown, tx: ParsedTransaction, locks: AppLock[]): LockStop | null {
  const e = (error as { InstructionError?: [number, { Custom?: number } | string] } | null)?.InstructionError
  if (!Array.isArray(e) || typeof e[1] !== 'object' || e[1] === null) return null
  const code = e[1].Custom
  const ix = tx.instructions[e[0]]
  const part = code === undefined ? null : failedPart(code)
  if (!ix || part === null || tx.accounts[ix.program] !== LIGHTHOUSE) return null
  const check = decodeCheck(ix.data)
  if (!check) return null
  if (check.kind === 'clockSlot') return { program: null, reason: 'wait' }
  if (check.kind === 'clockTime') return { program: null, reason: 'time-limit' }
  const account = tx.accounts[ix.accounts[0] ?? -1]
  if (check.kind === 'account') {
    const app = locks.find(l => l.settings?.some(s => s.account === account))
    return app ? { program: app.program, reason: 'settings', account: account! } : null
  }
  const lock = locks.find(l => programDataAddress(l.program) === account)
  return { program: lock?.program ?? null, reason: check.slot === undefined || part === 1 ? 'key' : 'code' }
}
