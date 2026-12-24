'use client'
import { type AppSummary, isAddress } from 'clavis-sdk'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { useApprovals } from '@/lib/approvals'
import { plural, short } from '@/lib/format'
import { scan, type Scan, type UsedApp } from '@/lib/scan'
import { ApproveButtons } from '../Approve'
import { AppName, Holder, PageHead } from '../bits'
import { useSummaries } from '../MyApps'
import { Ago } from '../Time'
import { useWallet } from '../Wallet'

const LATELY = 30 * 86_400
const fromHash = () => {
  const a = decodeURIComponent(location.hash.slice(1))
  return isAddress(a) ? a : null
}

function Row({ app: a, info, since, slot, mine }: { app: UsedApp; info?: AppSummary; since: number; slot: number | null; mine: boolean }) {
  const lately = !!info?.deployedAt && info.deployedAt > since
  return (
    <li className={`wrow${lately ? ' lately' : ''}`}>
      <div className="who"><AppName app={{ program: a.program, name: info?.name ?? null, nameFrom: null }} /><p>{a.direct ? `In ${plural(a.times, 'transaction')}` : `Reached through other apps, ${plural(a.times, 'time')}`}{a.last ? <>, last <Ago at={a.last} /></> : null}</p></div>
      <div className="cell2"><span className="label">Can be changed by</span><Holder holder={info?.key ?? null} small /></div>
      <div className="cell2"><span className="label">Code last changed</span><b>{info?.deployedAt ? <Ago at={info.deployedAt} /> : 'Being read'}</b>{!!info?.openUploads && <small><Link href={`/apps/${a.program}#uploads`}>New code waits</Link></small>}</div>
      <div className="acts">{lately && info?.last?.kind === 'change' && <Link className="btn btn-line sm" href={`/changes/${info.last.id}`}>What changed</Link>}{mine ? <span className="stat ok">Locked</span> : <ApproveButtons program={a.program} name={info?.name ?? null} slot={slot} small />}</div>
    </li>
  )
}

/** One look at any wallet, free and without signing in. The address stays in the part of the link that is never sent. */
export function WalletCheck({ popular, now }: { popular: AppSummary[]; now: number }) {
  const wallet = useWallet()
  const own = useApprovals()
  const [typed, setTyped] = useState('')
  const [address, setAddress] = useState<string | null>(null)
  const [found, setFound] = useState<{ of: string; scan: Scan } | null>(null)
  useEffect(() => {
    const read = () => {
      const a = fromHash()
      setAddress(a)
      if (a) setTyped(a)
    }
    const t = setTimeout(read, 0)
    addEventListener('hashchange', read)
    return () => {
      clearTimeout(t)
      removeEventListener('hashchange', read)
    }
  }, [])
  useEffect(() => {
    if (!address) return
    const stop = new AbortController()
    void scan(address, s => setFound({ of: address, scan: s }), stop.signal)
    return () => stop.abort()
  }, [address])
  const s = address && found?.of === address ? found.scan : null
  const info = useSummaries((s?.apps ?? []).map(a => a.program))
  const mine = useMemo(() => new Set((own ?? []).map(a => a.program)), [own])
  const since = now - LATELY
  const age = (a: UsedApp) => info[a.program]?.deployedAt ?? 0
  const sorted = [...(s?.apps ?? [])].sort((a, b) => age(b) - age(a))
  const lately = sorted.filter(a => age(a) > since).length
  const alone = sorted.filter(a => info[a.program]?.key?.kind === 'wallet').length
  const go = (a: string) => {
    if (isAddress(a)) location.hash = a
  }
  const bad = typed.trim() !== '' && !isAddress(typed.trim())
  return (
    <>
      <PageHead label="Wallet check" title="Which of your apps can still change?" lead="Paste a Solana address. Clavis reads its last transactions and lists every app in them, who can change each one, and when that last happened. Free, and nothing is signed." group="yours">
        <form className="wform" onSubmit={e => { e.preventDefault(); go(typed.trim()) }}>
          <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="A Solana wallet address" aria-label="Wallet address" spellCheck={false} autoComplete="off" aria-invalid={bad} />
          <button className="btn btn-ink" disabled={!isAddress(typed.trim())}>Check it</button>
          {wallet.address ? <button type="button" className="tlink" onClick={() => { setTyped(wallet.address!); go(wallet.address!) }}>Use my wallet</button> : null}
        </form>
        {bad && <p className="err">That is not a Solana address yet.</p>}
      </PageHead>
      <section className="band tight">
        <div className="wrap">
          {address ? (
            <>
              <dl className="nums big wnums" aria-live="polite">
                <div><dd>{s ? s.apps.length + s.fixed.length : '0'}</dd><dt>apps used lately by {short(address)}</dt></div>
                <div><dd>{s?.apps.length ?? 0}</dd><dt>can still be changed</dt></div>
                <div><dd>{lately}</dd><dt>changed in the last 30 days</dt></div>
                <div><dd>{alone}</dd><dt>can be changed by one person alone</dt></div>
              </dl>
              <div className="panel">
                <div className="c-bar">
                  <span>{s?.done ? `Read from its last ${plural(s.total || 60, 'transaction')}` : 'Reading its last transactions'}</span>
                  {s && !s.done && <span className="prog"><i style={{ width: `${s.total ? (s.read / s.total) * 120 : 8}px` }} />{s.total ? `${s.read} of ${s.total}` : 'Asking Solana'}</span>}
                </div>
                {s?.error ? <div className="quiet in"><b>{s.error}</b><p>Nothing was found out about this wallet yet.</p></div>
                  : sorted.length ? <ul>{sorted.map(a => <Row key={a.program} app={a} info={info[a.program]} since={since} slot={s!.states[a.program]?.slot ?? null} mine={mine.has(a.program)} />)}</ul>
                  : s?.done ? <div className="quiet in"><b>{s.fixed.length ? 'No app it used can be changed.' : 'No apps found in the last transactions of this wallet.'}</b><p>{s.fixed.length ? 'All of them are final.' : 'It may be new, or have been quiet for a long time.'}</p></div>
                  : <ul className="ghost" aria-label="Reading transactions">{[0, 1, 2, 3].map(i => <li key={i}><i /><i /><i /></li>)}</ul>}
                {!!s?.fixed.length && <div className="allbar"><p><b>{plural(s.fixed.length, 'app')} can never change.</b> Solana&apos;s own programs and apps whose key was given up. There is nothing to lock.</p></div>}
              </div>
              <div className="split-h after-w"><div><h2 className="h2s">This was one look</h2><p className="lead">Lock the apps you use, so your transactions stop when their code changes. That is free. Or have the wallet watched all the time, with alerts.</p></div><div className="cta"><Link className="btn btn-ink" href="/my-apps">Lock my apps</Link><Link className="btn btn-line" href="/holder/wallets">The wallet watch</Link></div></div>
            </>
          ) : (
            <>
              <ol className="how-l four">
                <li><b>Paste an address</b><p>Any wallet. Everything on Solana is public, so nothing has to be signed or shared.</p></li>
                <li><b>See its apps</b><p>From its last 60 transactions, also those reached through other apps.</p></li>
                <li><b>See who holds the keys</b><p>One person, a team that signs together, or nobody any more.</p></li>
                <li><b>See what is new</b><p>The apps whose code changed lately come first, with what changed in them.</p></li>
              </ol>
              {popular.length > 0 && (
                <div className="panel wpop">
                  <div className="c-bar"><span>In most wallets right now</span><Link href="/apps">All apps</Link></div>
                  <ul>{popular.map(a => (
                    <li key={a.program} className="urow three-c">
                      <div className="who"><AppName app={a} /></div>
                      <div className="cell2"><span className="label">Can be changed by</span><Holder holder={a.key} small /></div>
                      <div className="cell2"><span className="label">Code last changed</span><b>{a.deployedAt ? <Ago at={a.deployedAt} /> : 'Being read'}</b></div>
                    </li>
                  ))}</ul>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </>
  )
}
