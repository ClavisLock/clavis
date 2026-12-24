'use client'
import type { DeepTest, EarlyTest, HolderHome, HolderLevel, HolderTests } from 'clavis-sdk'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { plural, short } from '@/lib/format'
import { atLeast, hold } from '@/lib/holder'
import { coins } from '@/lib/levels'
import { AppName, Holder } from '../bits'
import { Ago } from '../Time'
import { UploadRow } from '../Uploads'
import { Inside, Locked } from './Inside'
import { Outcome, TestRows } from './Money'

const FIRST = 8

export function TestsPage({ levels, out }: { levels: HolderLevel[]; out: React.ReactNode }) {
  const gate = levels.find(l => l.level === 'gate')
  return <Inside what="the tests" from={coins(gate?.amount ?? '5000000')} out={out}>{home => <Signed home={home} gate={gate} />}</Inside>
}

function Early({ test: t }: { test: EarlyTest }) {
  const u = t.upload
  return (
    <li className="trow">
      <div className="who"><AppName app={t.app} /><p>{t.code.state === 'waiting' ? <>Uploaded <Ago at={t.code.time} />, not live yet</> : t.code.state === 'live' ? <Link className="tlink" href={t.code.event ? `/changes/${t.code.event}` : `/apps/${t.app.program}`}>Live now</Link> : 'Taken away again'}. <a className="mono" href={`https://explorer.solana.com/address/${u.address}`} rel="noreferrer">{short(u.address)}</a></p></div>
      <div className="cell2"><span className="label">Can switch it on</span><Holder holder={u.key} small /></div>
      <Result {...t} differs={t.ran - t.same - t.failed} wait={t.done ? 'None of its last transactions could be run again, so there is no result.' : 'Waiting for its turn.'} />
    </li>
  )
}
function Result({ tried, ran, same, differs, failed, planned, tests, wait }: { tried: number; ran: number; same: number; differs: number; failed: number; planned?: number; tests: EarlyTest['tests']; wait: string }) {
  if (!tried) return <p className="mut tw">{wait}</p>
  return <div className="tres"><Outcome planned={planned} tried={tried} ran={ran} same={same} differs={differs} failed={failed} />{tests.length > 0 && <details><summary>{plural(tests.length, 'transaction')}</summary><TestRows tests={tests} /></details>}</div>
}

export function DeepRow({ test: t }: { test: DeepTest }) {
  return (
    <li className="trow deep">
      <div className="who"><AppName app={t.app} /><p>{t.kind === 'week' ? 'Weekly round' : 'New code'}, <Ago at={t.at} />{t.event && t.kind === 'change' ? <>. <Link className="tlink" href={`/changes/${t.event}`}>What changed</Link></> : null}</p></div>
      <Result {...t} planned={t.done ? undefined : t.planned} wait="Waiting for its turn." />
      {t.base && t.ran > 0 && <p className="mut tw">The code is the same as last week, so this shows which of its transactions run today.</p>}
      {t.instructions.length > 0 && <ul className="insts">{t.instructions.slice(0, 8).map(i => <li key={i.name}><b>{i.name === 'unnamed' ? 'Without a name' : i.name}</b><span>{i.same} of {i.ran} the same</span></li>)}</ul>}
    </li>
  )
}

function Signed({ home, gate }: { home: HolderHome; gate?: HolderLevel }) {
  const [d, setD] = useState<HolderTests | null>(null)
  const [error, setError] = useState('')
  const [all, setAll] = useState(false)
  useEffect(() => {
    let here = true
    const load = () => hold<HolderTests>('/v1/holder/tests').then(x => { if (here) { setD(x); setError('') } }, e => here && setError(e instanceof Error ? e.message : 'That did not work.'))
    void load()
    const t = setInterval(load, 30_000)
    return () => {
      here = false
      clearInterval(t)
    }
  }, [])
  if (!atLeast(home, 'gate'))
    return (
      <section className="band tight"><div className="wrap hgrid">
        <div className="half">
          <Locked title="New code tested before it goes live" text="Uploads are public. Real transactions of the app run on the waiting code, so you know more before its key holder switches it on." level="Gate" amount={coins(gate?.amount ?? '0')} />
          <Locked title={`Deep tests on ${gate?.picks ?? 5} apps`} text="You pick the apps. When one of them changes, dozens of its real transactions run on both versions." level="Gate" />
        </div>
        {atLeast(home, 'bolt') && <p className="after">The last swaps of your own wallet on new code are on <Link className="tlink" href="/holder/wallets">the wallet watch</Link>.</p>}
      </div></section>
    )
  if (error && !d) return <section className="band tight"><div className="wrap"><div className="quiet"><b>The tests cannot be shown right now.</b><p>{error}</p></div></div></section>
  if (!d) return <section className="band tight"><div className="wrap"><div className="panel"><ul className="ghost" aria-label="Reading">{[0, 1, 2].map(i => <li key={i}><i /><i /><i /></li>)}</ul></div></div></section>
  // what waits right now comes first, there what came out different, then what has a name, then what has a result
  const rank = (t: EarlyTest) => (t.code.state === 'waiting' ? 0 : 8) + (t.ran > t.same ? 0 : 4) + (t.app.name ? 0 : 2) + (t.ran ? 0 : 1)
  const early = d.early.filter(t => t.code.state === 'waiting' || t.ran > 0).sort((a, b) => rank(a) - rank(b) || b.code.time - a.code.time)
  return (
    <>
      <section className="band tight">
        <div className="wrap">
          <div className="split-h"><div><h2 className="h2s">Before it goes live</h2><p className="lead">New code that waits with its key holder, tried on the last transactions of the app.</p></div>{d.waiting > 0 && <span className="stat">{plural(d.waiting, 'test')} in line, one runs at a time</span>}</div>
          <div className="panel">{early.length ? <><ul>{early.slice(0, all ? undefined : FIRST).map(t => <Early key={t.upload.address} test={t} />)}</ul>{!all && early.length > FIRST && <div className="more"><button className="btn btn-line sm" onClick={() => setAll(true)}>Show all {early.length}</button></div>}</> : <div className="quiet in"><b>No known app has code waiting right now.</b><p>The next upload that can be matched with an app is tested by itself.</p></div>}</div>
          {d.open.length > 0 && <div className="panel"><div className="c-bar"><span>For one of these apps</span><span>Not matched, so not tested</span></div><ul>{d.open.map(u => <UploadRow key={u.address} upload={u} />)}</ul></div>}
        </div>
      </section>
      <section className="band paper tight">
        <div className="wrap">
          <div className="split-h"><div><h2 className="h2s">Deep tests on your apps</h2><p className="lead">Up to 48 real transactions, picked so that every part of the app has its turn.</p></div><Link className="btn btn-line sm" href="/holder">Choose the apps</Link></div>
          <div className="panel">{d.deep.length ? <ul>{d.deep.map(t => <DeepRow key={t.id} test={t} />)}</ul> : <div className="quiet in"><b>{home.picks.length ? 'Your apps have no new code yet.' : 'Pick the apps you care about.'}</b><p>{home.picks.length ? 'The test starts by itself as soon as one of them changes.' : 'The test of the last change starts right away.'}</p></div>}</div>
        </div>
      </section>
    </>
  )
}
