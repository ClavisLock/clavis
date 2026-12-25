'use client'
import { type Approval, type AppState, type AppStatus, compareAllSettings, compareApproval, measureSlotMs, readStates } from 'clavis-sdk'
import { useCallback, useEffect, useState } from 'react'
import { rpc } from './client'

export interface Checked {
  approval: Approval
  state: AppState
  status: AppStatus
}
export const fine = (s: AppStatus) => s.status === 'same' || s.status === 'accepted'

/** Compares approvals with Solana now, again every minute while the page is open, and when the page is looked at again. */
export function useChecks(list: Approval[] | null): { checks: Checked[] | null; error: boolean; at: number; again: () => void } {
  const [result, set] = useState<{ of: Approval[]; checks: Checked[]; at: number } | null>(null)
  const [error, setError] = useState(false)
  const [round, again] = useState(0)
  useEffect(() => {
    if (!list?.length) return
    let off = false
    const run = async () => {
      try {
        const node = rpc()
        const [states, slot, slotMs, settings] = await Promise.all([readStates(node, [...new Set(list.map(a => a.program))]), node.call<number>('getSlot', [{ commitment: 'confirmed' }]), list.some(a => a.rule.code === 'wait') ? measureSlotMs(node) : undefined, compareAllSettings(node, list)])
        if (off) return
        const stateOf = (a: Approval): AppState => ({ ...states.get(a.program)!, ...(settings.get(a) ? { settings: settings.get(a)! } : {}) })
        set({ of: list, at: Date.now(), checks: list.map(approval => ({ approval, state: stateOf(approval), status: compareApproval(approval, stateOf(approval), { slot, ...(slotMs ? { slotMs } : {}) }) })) })
        setError(false)
      } catch {
        if (!off) setError(true)
      }
    }
    void run()
    const t = setInterval(run, 60_000)
    const look = () => { if (document.visibilityState === 'visible') void run() }
    document.addEventListener('visibilitychange', look)
    return () => {
      off = true
      clearInterval(t)
      document.removeEventListener('visibilitychange', look)
    }
  }, [list, round])
  const checks = !list ? null : !list.length ? [] : result ? result.checks.filter(c => list.includes(c.approval)) : null
  return { checks, error, at: result?.at ?? 0, again: useCallback(() => again(n => n + 1), []) }
}
