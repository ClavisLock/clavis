'use client'
import type { WeeklyReport } from 'clavis-sdk'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { day, plural } from '@/lib/format'
import { hold, useHolder } from '@/lib/holder'
import { AppName, Holder, nameOf, PageHead } from '../bits'
import { EventRow } from '../Feed'
import { Ago } from '../Time'
import { SignIn } from './SignIn'
import { DeepRow } from './Tests'

export function Report({ id }: { id: number }) {
  const { is } = useHolder()
  const [r, setR] = useState<WeeklyReport | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (is !== 'in') return
    let here = true
    hold<WeeklyReport>(`/v1/holder/reports/${id}`).then(x => here && setR(x), e => here && setError(e instanceof Error ? e.message : 'That did not work.'))
    return () => {
      here = false
    }
  }, [is, id])
  const moved = r?.apps.filter(a => a.changes.length) ?? []
  const still = r?.apps.filter(a => !a.changes.length) ?? []
  return (
    <>
      <PageHead label={r ? `${day(r.from)} to ${day(r.to)}` : 'Weekly report'} title={r ? (r.kind === 'app' && r.app ? `A week of ${nameOf(r.app)}` : r.headline) : 'Your weekly report'} lead={r ? (r.kind === 'app' ? r.headline : 'Every app your wallets used, and what happened to it this week.') : undefined} group="holders" photo="bolt" />
      <section className="band tight">
        <div className="wrap">
          {is === 'out' ? <div className="quiet"><b>Reports are only for the wallet they are about.</b><p>Sign in with that wallet to read this one.</p><SignIn compact /></div>
            : error ? <div className="quiet"><b>{error}</b><Link className="tlink" href="/holder">Your reports</Link></div>
            : !r ? <div className="panel"><ul className="ghost" aria-label="Reading">{[0, 1, 2, 3].map(i => <li key={i}><i /><i /><i /></li>)}</ul></div> : (
              <>
                {r.kind === 'week' && (
                  <dl className="nums big wnums">
                    <div><dd>{r.numbers.apps}</dd><dt>apps used</dt></div>
                    <div><dd>{r.numbers.changed}</dd><dt>got new code this week</dt></div>
                    <div><dd>{r.numbers.keys}</dd><dt>got a new key holder</dt></div>
                    <div><dd>{r.numbers.uploads}</dd><dt>have code waiting</dt></div>
                    <div><dd>{r.numbers.fixed}</dd><dt>can never change</dt></div>
                  </dl>
                )}
                {r.deep.length > 0 && <div className="panel"><div className="c-bar"><span>Deep tests this week</span></div><ul>{r.deep.map(t => <DeepRow key={t.id} test={t} />)}</ul></div>}
                {moved.length > 0 && <div className="panel"><div className="c-bar"><span>What changed</span><span>{plural(moved.reduce((n, a) => n + a.changes.length, 0), 'new version')}</span></div><ul className="erows">{moved.flatMap(a => a.changes).sort((a, b) => b.time - a.time).map(e => <EventRow key={e.id} event={e} />)}</ul></div>}
                {r.events.length > 0 && <div className="panel"><div className="c-bar"><span>Also this week</span></div><ul className="erows">{r.events.map(e => <EventRow key={e.id} event={e} />)}</ul></div>}
                {!moved.length && !r.events.length && !r.deep.length && <div className="quiet"><b>Nothing changed this week.</b><p>Every app runs the code it ran a week ago.</p></div>}
                {still.length > 0 && (
                  <div className="panel"><div className="c-bar"><span>{r.kind === 'app' ? 'The app' : 'No new code'}</span></div><ul>{still.map(a => (
                    <li key={a.app.program} className="urow three-c"><div className="who"><AppName app={a.app} />{a.times > 0 && <p>In {plural(a.times, 'transaction')}</p>}</div><div className="cell2"><span className="label">Can be changed by</span><Holder holder={a.key} small /></div><div className="cell2"><span className="label">Code last changed</span><b>{a.deployedAt ? <Ago at={a.deployedAt} /> : 'Being read'}</b>{a.openUploads > 0 && <small>New code waits</small>}</div></li>
                  ))}</ul></div>
                )}
                <p className="after"><Link className="tlink" href="/holder">Back to your level</Link></p>
              </>
            )}
        </div>
      </section>
    </>
  )
}
