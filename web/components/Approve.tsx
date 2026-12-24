'use client'
import type { Approval, LockRule } from 'clavis-sdk'
import { useEffect, useRef, useState } from 'react'
import { approveApp, changeRule } from '@/lib/approvals'
import { day, length } from '@/lib/format'

const HOUR = 3600
export const EXACT: LockRule = { code: 'exact', key: false }
export function ruleText(a: { rule: LockRule; expiresAt?: number; settings?: unknown }): string {
  const code = a.rule.code === 'exact' ? 'Only this version' : a.rule.code === 'wait' ? `New versions after ${length(a.rule.waitSeconds ?? 0)}` : 'Any version'
  return `${code}${a.rule.key ? ', same key holder' : ''}${a.settings ? ', same settings' : ''}${a.expiresAt ? `, until ${day(a.expiresAt)}` : ''}`
}

/** The rules of one approval, in a window. */
export function Rules({ name, start, action, onDone, onClose }: { name: string; start: { rule: LockRule; expiresAt?: number; settings?: unknown }; action: string; onDone: (rule: LockRule, expiresAt: number | undefined, settings: boolean) => Promise<void> | void; onClose: () => void }) {
  const [code, setCode] = useState(start.rule.code)
  const [wait, setWait] = useState(start.rule.waitSeconds ?? 24 * HOUR)
  const [key, setKey] = useState(start.rule.key)
  const [settings, setSettings] = useState(!!start.settings)
  const [end, setEnd] = useState<number>(start.expiresAt ? -1 : 0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.querySelector('input')?.focus(), [])
  const go = async () => {
    setBusy(true)
    setError('')
    try {
      const rule: LockRule = { code, key: code === 'any' ? true : key, ...(code === 'wait' ? { waitSeconds: wait } : {}) }
      await onDone(rule, end === -1 ? start.expiresAt : end ? Math.floor(Date.now() / 1000) + end * 86_400 : undefined, settings)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.')
      setBusy(false)
    }
  }
  return (
    <div className="over" role="dialog" aria-modal="true" aria-label={`Rules for ${name}`} onClick={e => e.target === e.currentTarget && onClose()} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="box rules" ref={box}>
        <h3>{name}</h3>
        <fieldset>
          <legend className="label">Which code may run</legend>
          <label><input type="radio" name="code" checked={code === 'exact'} onChange={() => setCode('exact')} /><span><b>Only this version</b><small>Every new deploy stops your transaction until you approve it.</small></span></label>
          <label><input type="radio" name="code" checked={code === 'wait'} onChange={() => setCode('wait')} /><span><b>New versions too, after a wait</b><small>Others go first. Your lock takes new code once it has been live that long.</small></span></label>
          {code === 'wait' && <div className="opts">{[[6, '6 hours'], [24, '24 hours'], [72, '3 days'], [168, '7 days']].map(([h, t]) => <button key={h} type="button" aria-pressed={wait === Number(h) * HOUR} onClick={() => setWait(Number(h) * HOUR)}>{t}</button>)}</div>}
          <label><input type="radio" name="code" checked={code === 'any'} onChange={() => setCode('any')} /><span><b>Any version from the same key holder</b><small>Only stops when the upgrade key moves.</small></span></label>
        </fieldset>
        <fieldset>
          <legend className="label">Who holds the key</legend>
          <label><input type="checkbox" checked={code === 'any' || key} disabled={code === 'any'} onChange={e => setKey(e.target.checked)} /><span><b>Stop when the key moves</b><small>Also stops when a new wallet or team can change the app.</small></span></label>
        </fieldset>
        <fieldset>
          <legend className="label">Fees, limits, admin keys, price feeds</legend>
          <label><input type="checkbox" checked={settings} onChange={e => setSettings(e.target.checked)} /><span><b>Stop when its settings change</b><small>Works for apps whose settings can be read. A team can move them without new code.</small></span></label>
        </fieldset>
        <fieldset>
          <legend className="label">How long the approval lasts</legend>
          <div className="opts">
            {end === -1 && <button type="button" aria-pressed>Until {day(start.expiresAt!)}</button>}
            {[[0, 'No limit'], [7, '7 days'], [30, '30 days'], [90, '90 days']].map(([d, t]) => <button key={d} type="button" aria-pressed={end === d} onClick={() => setEnd(Number(d))}>{t}</button>)}
          </div>
        </fieldset>
        {error && <p className="err" role="alert">{error}</p>}
        <div className="cta"><button className="btn btn-ink" disabled={busy} onClick={() => void go()}>{busy ? 'Asking two Solana nodes' : action}</button><button className="tlink" onClick={onClose}>Cancel</button></div>
      </div>
    </div>
  )
}

/** Approve with one click, or open the rules first. */
export function ApproveButtons({ program, name, slot, again, onlySettings, small, onError }: { onlySettings?: boolean; program: string; name: string | null; slot: number | null; again?: Approval; small?: boolean; onError?: (text: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const start = again ? { rule: again.rule, settings: again.settings, ...(again.expiresAt && again.expiresAt * 1000 > Date.now() ? { expiresAt: again.expiresAt } : {}) } : { rule: EXACT, settings: true }
  const fail = (e: unknown) => {
    const text = e instanceof Error ? e.message : 'That did not work.'
    setError(text)
    onError?.(text)
  }
  const one = async () => {
    setBusy(true)
    setError('')
    await approveApp(program, { slot }, { name, rule: start.rule, ...('expiresAt' in start && start.expiresAt ? { expiresAt: start.expiresAt } : {}) }).catch(fail)
    setBusy(false)
  }
  return (
    <span className="apv">
      <button className={`btn btn-ink${small ? ' sm' : ''}`} disabled={busy} onClick={() => void one()}>{busy ? 'Reading the code' : again ? (onlySettings ? 'Approve new settings' : 'Approve new version') : 'Approve'}</button>
      <button className={`btn btn-line${small ? ' sm' : ''}`} disabled={busy} onClick={() => setOpen(true)}>Rules</button>
      {error && <small className="err" role="alert">{error}</small>}
      {open && <Rules name={name ?? program} start={start} action={again ? 'Approve new version' : 'Approve'} onClose={() => setOpen(false)} onDone={async (rule, expiresAt, settings) => void (await approveApp(program, { slot }, { name, rule, ...(settings ? {} : { settings }), ...(expiresAt ? { expiresAt } : {}) }))} />}
    </span>
  )
}
export function RuleButton({ approval }: { approval: Approval }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="rule" onClick={() => setOpen(true)} title="Change the rules">{ruleText(approval)}</button>
      {open && <Rules name={approval.name ?? approval.program} start={approval} action="Save" onClose={() => setOpen(false)} onDone={(rule, end, settings) => changeRule(approval.program, rule, end, settings)} />}
    </>
  )
}
