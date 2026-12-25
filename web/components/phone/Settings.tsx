'use client'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { exportApprovals, importApprovals, useApprovals } from '@/lib/approvals'
import { plural, short } from '@/lib/format'
import { setWallet, useAddress, usePlace } from '@/lib/phone'
import { type Can, canPush, change, type Kind, KINDS, lookUp, PHONE_LINE, type Shown, type Sub, turnOff, turnOn, USUAL } from '@/lib/push'
import { Ago } from '../Time'
import { Bar } from './Frame'
import { Install } from './Install'
import { ShareCode } from './Share'

function Messages() {
  const list = useApprovals()
  const programs = useMemo(() => [...new Set((list ?? []).map(a => a.program))].slice(0, 500), [list])
  const place = usePlace()
  const [at, set] = useState<{ can: Can; sub: Sub | null; shown: Shown | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let here = true
    void lookUp(PHONE_LINE).then(r => here && set({ can: canPush(), sub: r?.sub ?? null, shown: r?.shown ?? null }))
    return () => {
      here = false
    }
  }, [])
  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    setError('')
    await f().catch(e => setError(e instanceof Error ? e.message : 'That did not work.'))
    setBusy(false)
  }
  const on = !!at?.sub
  const kinds = at?.shown?.kinds ?? USUAL
  const needs = at?.can === 'phone' || (at?.can === 'no' && place?.apple)
  return (
    <section className="psec">
      <h2>Messages</h2>
      <p>{on ? <>On for {plural(at!.shown?.programs.length ?? programs.length, 'app')}{at!.shown?.lastOk ? <>. The last one came <Ago at={at!.shown.lastOk} /></> : ''}.</> : 'A message on this phone when an app you approved gets new code, other settings or a new key holder.'}</p>
      {needs ? <p className="mut">An iPhone sends messages only to apps on the home screen.</p> : at?.can === 'denied' ? <p className="mut">They are blocked for Clavis. Allow them in the settings of your phone.</p> : at?.can === 'no' ? <p className="mut">This browser has none.</p> : !programs.length && !on ? <p className="mut">Approve an app first.</p> : (
        <button className={`btn ${on ? 'btn-line' : 'btn-ink'}`} disabled={!at || busy} onClick={() => void run(async () => {
          if (on) {
            await turnOff(PHONE_LINE, at!.sub!)
            set({ can: 'yes', sub: null, shown: null })
          } else set({ can: 'yes', ...(await turnOn(PHONE_LINE, programs, USUAL)) })
        })}>{busy ? 'One moment' : on ? 'Switch off' : 'Switch on'}</button>
      )}
      {on && at?.shown && <details className="pmore"><summary>What you are told</summary><div className="kinds">{KINDS.map(([k, t, s]) => <label key={k} className="tick"><input type="checkbox" checked={kinds.includes(k)} disabled={busy || (kinds.length === 1 && kinds[0] === k)} onChange={e => void run(async () => {
        const next: Kind[] = e.target.checked ? [...kinds, k] : kinds.filter(x => x !== k)
        const shown = await change(at.sub!, programs, next)
        set(x => ({ ...x!, shown }))
      })} /><span><b>{t}</b><small>{s}</small></span></label>)}</div></details>}
      {error && <p className="err" role="alert">{error}</p>}
      {!on && <p className="mut small">For this the engine keeps the names of the apps and the address of your notification service, until you switch it off. Nothing else about you.</p>}
    </section>
  )
}

function Keep() {
  const list = useApprovals()
  const [said, say] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const save = () => {
    const f = new File([exportApprovals()], 'clavis.lock', { type: 'text/plain' })
    if (navigator.canShare?.({ files: [f] })) return void navigator.share({ files: [f] }).catch(() => {})
    const a = document.createElement('a')
    a.href = URL.createObjectURL(f)
    a.download = 'clavis.lock'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  return (
    <section className="psec">
      <h2>Lock file</h2>
      <p>Your whole list as one file. The command line, the SDK and AI agents read the same one.</p>
      <div className="pcta in"><button className="btn btn-line" disabled={!list?.length} onClick={save}>Save</button><button className="btn btn-line" onClick={() => file.current?.click()}>Import</button></div>
      <input ref={file} type="file" hidden onChange={async e => {
        const f = e.target.files?.[0]
        e.target.value = ''
        if (!f) return
        try {
          say(`${plural(importApprovals(await f.text()), 'approval')} taken from the file.`)
        } catch (x) {
          say(`Nothing was imported. ${x instanceof Error ? x.message : ''}`)
        }
      }} />
      {said && <p role="status">{said}</p>}
    </section>
  )
}

function Look() {
  const [now, set] = useState<string | null>(null)
  useEffect(() => {
    const t = setTimeout(() => set(document.documentElement.getAttribute('data-theme')), 0)
    return () => clearTimeout(t)
  }, [])
  const pick = (t: string) => {
    document.documentElement.setAttribute('data-theme', t)
    localStorage.setItem('clavis-theme', t)
    set(t)
  }
  return <section className="psec"><h2>Look</h2><div className="pseg in"><button aria-pressed={now === 'light'} aria-selected={now === 'light'} onClick={() => pick('light')}>Day</button><button aria-pressed={now === 'dark'} aria-selected={now === 'dark'} onClick={() => pick('dark')}>Night</button></div></section>
}

export function Settings() {
  const place = usePlace()
  const address = useAddress()
  return (
    <>
      <Bar />
      <section className="phead2 hi"><h1>Settings</h1></section>
      {place && !place.installed && <section className="psec"><h2>On your home screen</h2><p>Clavis opens like any other app from there, and can send you messages.</p><Install /></section>}
      <Messages />
      <section className="psec"><h2>Your other devices</h2><ShareCode phone /></section>
      {address && <section className="psec"><h2>Your wallet</h2><p>Used on this phone to find your apps. <span className="mono">{short(address)}</span></p><button className="btn btn-line" onClick={() => setWallet(null)}>Forget it</button></section>}
      <Keep />
      <Look />
      <p className="pfoot"><Link className="tlink" href="/docs/phone">How the phone app works</Link> <Link className="tlink" href="/privacy">Privacy</Link> <Link className="tlink" href="/risk">Own risk</Link></p>
    </>
  )
}
