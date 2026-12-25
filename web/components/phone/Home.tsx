'use client'
import { describeStatus, isAddress } from 'clavis-sdk'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { useApprovals, useApprovalsBroken } from '@/lib/approvals'
import { plural, short } from '@/lib/format'
import { scan, type Scan } from '@/lib/scan'
import { type Checked, fine, useChecks } from '@/lib/status'
import { useSync } from '@/lib/sync'
import { setWallet, useAddress } from '@/lib/phone'
import { ApproveButtons } from '../Approve'
import { useSummaries } from '../MyApps'
import { SearchBox } from '../Search'
import { Ago } from '../Time'
import { Bar, Door } from './Frame'
import { GoIcon, ScanIcon } from './icons'

function Row({ c, name, program }: { c: Checked | undefined; name: string | null; program: string }) {
  const shut = c && !fine(c.status)
  return (
    <li className={shut ? 'shut' : ''}>
      <Link className="prow" href={`/app/apps/${program}`}>
        <span className={`gatebit ${!c ? '' : shut ? 'shut' : 'open'}`}><i /></span>
        <span className="who"><b className={name ? '' : 'mono'}>{name ?? short(program)}</b><small>{!c ? 'Asking Solana' : shut ? describeStatus(c.status) : 'The code you approved'}</small></span>
        {shut ? <span className="pgo">Read</span> : <GoIcon />}
      </Link>
    </li>
  )
}

export function Home() {
  const list = useApprovals()
  const broken = useApprovalsBroken()
  const { checks, error, at, again } = useChecks(list)
  const sync = useSync()
  const address = useAddress()
  const [typed, type] = useState('')
  const [found, setFound] = useState<{ of: string; scan: Scan } | null>(null)
  useEffect(() => {
    if (!address) return
    const stop = new AbortController()
    void scan(address, s => setFound({ of: address, scan: s }), stop.signal)
    return () => stop.abort()
  }, [address])
  const now = address && found?.of === address ? found.scan : null
  const open = useMemo(() => (now?.apps ?? []).filter(a => !(list ?? []).some(x => x.program === a.program)), [now, list])
  const info = useSummaries([...(list ?? []).map(a => a.program), ...open.map(a => a.program)])
  const shut = (checks ?? []).filter(c => !fine(c.status))
  const bad = new Set(shut.map(c => c.approval.program))
  const name = (p: string) => list?.find(a => a.program === p)?.name ?? info[p]?.name ?? null
  const sorted = [...(list ?? [])].sort((a, b) => Number(bad.has(b.program)) - Number(bad.has(a.program)) || (name(a.program) ?? a.program).localeCompare(name(b.program) ?? b.program))
  useEffect(() => {
    const n = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
    if (checks) void (shut.length ? n.setAppBadge?.(shut.length) : n.clearAppBadge?.())?.catch(() => {})
  }, [checks, shut.length])

  const ready = !!checks?.length
  return (
    <>
      <Bar right={<Link className="pico" href="/app/link" aria-label="Scan a code"><ScanIcon /></Link>} />
      <Door open={ready && !shut.length} {...(shut.length ? { bar: shut.length === 1 ? 'Shut' : `${shut.length} shut` } : {})} />
      <section className="phead2">
        <h1>{!list ? 'Clavis' : !list.length ? 'Start with the apps you use' : !checks ? 'Checking your apps' : shut.length ? (shut.length === 1 ? 'One gate is shut' : `${plural(shut.length, 'gate')} are shut`) : 'Every gate is open'}</h1>
        <p>{!list ? '' : !list.length ? 'Approve an app as it is today. If its code changes, the gate shuts until you have read what is new.' : error ? <>Solana did not answer. <button className="tlink" onClick={again}>Try again</button></> : !checks ? 'Solana is being asked which code they run.' : shut.length ? 'Something is not what you approved. Read it, then decide.' : <>{plural(list.length, 'app')}, checked <Ago at={at / 1000} /></>}</p>
      </section>
      {broken && <div className="note wn"><b>Your list could not be read</b>It is kept aside on this phone. Take the list from your computer again, or approve your apps once more.</div>}
      {!!list?.length && <ul className="plist">{sorted.map(a => <Row key={a.program} program={a.program} name={name(a.program)} c={checks?.find(c => c.approval === a)} />)}</ul>}
      {list && !list.length && (
        <div className="pways">
          <Link href="/app/link"><b>I use Clavis on my computer</b><small>Scan the code there. Both have one list from then on.</small><GoIcon /></Link>
        </div>
      )}
      {list && !address && (
        <form className="pform" onSubmit={e => { e.preventDefault(); if (isAddress(typed.trim())) setWallet(typed.trim()) }}>
          <label htmlFor="pw">Find the apps you use</label>
          <div><input id="pw" value={typed} onChange={e => type(e.target.value)} placeholder="Your wallet address" spellCheck={false} autoComplete="off" autoCapitalize="none" /><button className="btn btn-ink" disabled={!isAddress(typed.trim())}>Look</button></div>
          <small>It only reads public transactions. Nothing is signed.</small>
        </form>
      )}
      {address && (open.length > 0 || !now?.done) && (
        <section className="psec">
          <h2>Not approved yet</h2>
          <p>{now?.error || (now?.done ? `Used by ${short(address)}` : now?.total ? `${now.read} of ${now.total} transactions read` : 'Reading your last transactions')}</p>
          <ul className="plist">
            {open.slice(0, 12).map(a => (
              <li key={a.program} className="papp"><Link className="who" href={`/app/apps/${a.program}`}><b className={info[a.program]?.name ? '' : 'mono'}>{info[a.program]?.name ?? short(a.program)}</b><small>{plural(a.times, 'transaction')}{a.last ? <>, last <Ago at={a.last} /></> : null}</small></Link><ApproveButtons program={a.program} name={info[a.program]?.name ?? null} slot={now!.states[a.program]?.slot ?? null} small /></li>
            ))}
          </ul>
        </section>
      )}
      {list && <section className="psec"><h2>Add an app</h2><SearchBox to="/app/apps" /></section>}
      {sync.on && <p className="pfoot">{sync.error || <>One list with your other devices{sync.at ? <>, in step <Ago at={sync.at} /></> : ''}</>}</p>}
    </>
  )
}
