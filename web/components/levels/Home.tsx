'use client'
import type { HolderHome, HolderLevel } from 'clavis-sdk'
import Link from 'next/link'
import { useState } from 'react'
import { API, SITE } from '@/lib/config'
import { day, short } from '@/lib/format'
import { atLeast, change, removeAll, signOut } from '@/lib/holder'
import { adds, coins } from '@/lib/levels'
import { AppName } from '../bits'
import { Copy } from '../Copy'
import { Ago } from '../Time'
import { useHolder } from '@/lib/holder'
import { HolderAlerts } from './HolderAlerts'
import { Inside } from './Inside'
import { LevelGate } from './LevelGate'
import { Pick } from './Pick'
import { useSave, Vote } from './Vote'
import { WalletRows } from './Watch'

export function Home({ levels, out }: { levels: HolderLevel[]; out: React.ReactNode }) {
  return <Inside what="your level" from={coins(levels[0]?.amount ?? '250000')} out={out}>{home => <Signed home={home} levels={levels} />}</Inside>
}

/** Every wallet was read, and none of them used an app lately. Then there is nothing to report yet. */
const quiet = (home: HolderHome) => home.wallets.length > 0 && home.wallets.every(w => w.readAt && !w.reading && !w.apps)

function Top({ home, levels }: { home: HolderHome; levels: HolderLevel[] }) {
  const { busy, save, problem } = useSave()
  const next = home.next
  const votes = home.vote?.weight ?? levels.find(l => l.level === home.level)?.votes ?? 0
  const from = home.level ? Number(levels.find(l => l.level === home.level)?.amount ?? 0) : 0
  const share = next ? Math.min(1, Math.max(0.02, (Number(home.held) - from) / (Number(next.amount) - from))) : 1
  return (
    <section className={`band cypress htop${home.level === 'keystone' ? ' is-key' : ''}`}>
      <div className="wrap">
        <LevelGate level={home.level ?? 'latch'} className={home.level ? '' : 'off'} />
        <div className="ht-m">
          <p className="label">Your level</p>
          <h2>{home.title ?? 'No level right now'}</h2>
          <p className="held"><b>{coins(home.held)}</b> $CLAVIS in {short(home.wallet)}</p>
          {next ? (
            <div className="ht-n"><div className="bar" aria-hidden="true"><i style={{ width: `${share * 100}%` }} /></div><p>{home.level ? `${next.title} starts at ${coins(next.amount)}, ${coins(next.missing)} more.` : `Your settings are kept. ${next.title} starts at ${coins(next.amount)}.`}</p></div>
          ) : <p className="ht-n">The highest level. Everything below comes with it.</p>}
          <div className="cta"><button className="btn btn-line sm" disabled={!!busy} onClick={() => void save('read', () => change('/v1/holder/refresh', 'POST', {}))}>{busy ? 'Reading Solana' : 'Read my balance again'}</button><button className="tlink" onClick={signOut}>Sign out</button></div>
          <small className="mut">{home.checkedAt ? <>Read from Solana <Ago at={home.checkedAt} />, and again on its own.</> : 'Your balance has not been read yet.'}</small>
          {problem('read')}
        </div>
        <dl className="ht-f">
          <div><dt>API room</dt><dd>{home.room} times</dd></div>
          <div><dt>Your vote counts</dt><dd>{votes === 1 ? 'Once' : `${votes} times`}</dd></div>
          {home.limits.wallets > 0 && <div><dt>Wallets on watch</dt><dd>{home.wallets.filter(w => w.active).length} of {home.limits.wallets}</dd></div>}
          {home.limits.picks > 0 && <div><dt>Deep tests</dt><dd>{home.picks.length + (home.focus ? 1 : 0)} of {home.limits.picks + (home.level === 'keystone' ? 1 : 0)}</dd></div>}
          <div><dt>Weekly report</dt><dd>{home.reports.length ? home.reports.length : quiet(home) ? 'With the first app' : 'On its way'}</dd></div>
        </dl>
      </div>
    </section>
  )
}

function Card({ home }: { home: HolderHome }) {
  const { busy, save, problem } = useSave()
  const [name, setName] = useState(home.name ?? '')
  const c = home.card
  const link = c ? `${SITE}/card/${c.id}` : ''
  return (
    <div className="panel in hcard">
      <h3>Your card</h3>
      {c ? (
        <>
          <Link href={`/card/${c.id}`}><img src={`/card/${c.id}/opengraph-image?v=${c.level}${encodeURIComponent(c.name ?? '')}`} width={1200} height={630} alt={`Your holder card, ${c.title}`} /></Link>
          <div className="cta"><a className="btn btn-ink sm" href={`https://x.com/intent/post?text=${encodeURIComponent(`My $CLAVIS level is ${c.title}.`)}&url=${encodeURIComponent(link)}`} target="_blank" rel="noreferrer">Share on X</a><Copy text={link} label="Copy the link" className="btn btn-line sm" /><button className="tlink quiet-l" disabled={!!busy} onClick={() => void save('card', () => change('/v1/holder/card', 'PUT', { on: false }))}>Take it down</button></div>
          <small className="mut">It shows your level and since when, never your wallet or how much you hold.</small>
        </>
      ) : <><p>A picture of your level with a link of its own. It never shows your wallet or how much you hold.</p><div className="cta"><button className="btn btn-ink sm" disabled={!!busy || !home.level} onClick={() => void save('card', () => change('/v1/holder/card', 'PUT', { on: true }))}>Make my card</button></div></>}
      {atLeast(home, 'keystone') && (
        <form className="cta namef" onSubmit={e => { e.preventDefault(); void save('card', () => change('/v1/holder/name', 'PUT', { name: name.trim() || null })) }}>
          <input value={name} onChange={e => setName(e.target.value)} maxLength={20} placeholder="A name for the wall" aria-label="Your name on the wall and on your card" spellCheck={false} /><button className="btn btn-line sm" disabled={!!busy || name.trim() === (home.name ?? '')}>{home.name && !name.trim() ? 'Take it off' : 'Save the name'}</button>
        </form>
      )}
      {problem('card')}
    </div>
  )
}

function DeepPicks({ home }: { home: HolderHome }) {
  const { busy, save, problem } = useSave()
  const set = (programs: string[]) => void save('picks', () => change('/v1/holder/picks', 'PUT', { programs }))
  const own = home.picks.map(p => p.program)
  return (
    <div className="panel in">
      <h3>Deep tests on your apps</h3>
      <p>When one of these gets new code, dozens of its real transactions run on both versions.</p>
      <ul className="slots">{home.picks.map(p => <li key={p.program}><AppName app={p} /><button className="tlink quiet-l" disabled={!!busy} onClick={() => set(own.filter(x => x !== p.program))}>Remove</button></li>)}</ul>
      {own.length < home.limits.picks ? <Pick text={own.length ? `Add an app, ${home.limits.picks - own.length} more fit` : 'Find the first app'} busy={!!busy} onPick={p => set([...own, p])} /> : <small className="mut">All {home.limits.picks} places are taken. Remove one to add another.</small>}
      {problem('picks')}
      <Link className="tlink" href="/holder/tests">See the tests</Link>
    </div>
  )
}
function Focus({ home }: { home: HolderHome }) {
  const { busy, save, problem } = useSave()
  return (
    <div className="panel in">
      <h3>One app under constant tests</h3>
      <p>Tested on every change and once a week with fresh transactions. It gets a weekly report of its own.</p>
      {home.focus && <ul className="slots"><li><AppName app={home.focus} /><button className="tlink quiet-l" disabled={!!busy} onClick={() => void save('focus', () => change('/v1/holder/focus', 'PUT', { program: null }))}>Remove</button></li></ul>}
      <Pick text={home.focus ? 'Choose another app' : 'Find an app'} busy={!!busy} onPick={program => void save('focus', () => change('/v1/holder/focus', 'PUT', { program }))} />
      {problem('focus')}
    </div>
  )
}

export function Reports({ home }: { home: HolderHome }) {
  return (
    <div className="panel">
      <div className="c-bar"><span>Your weekly reports</span></div>
      {home.reports.length ? <ul>{home.reports.map(r => <li key={r.id} className="mrow"><div><Link href={`/holder/reports/${r.id}`}><b>{r.headline}</b></Link><small>{r.app ? `${r.app.name ?? short(r.app.program)}, ` : ''}{day(r.from)} to {day(r.to)}</small></div><Link className="tlink" href={`/holder/reports/${r.id}`}>Read it</Link></li>)}</ul> : <div className="quiet in"><b>{quiet(home) ? 'It starts with the first app you use.' : 'The first one is on its way.'}</b><p>{quiet(home) ? 'There is no app in the last transactions of your wallet. Clavis looks again by itself.' : 'Clavis reads the last transactions of your wallet first. After that you get one every week, without asking.'}</p></div>}
    </div>
  )
}

function Room({ home }: { home: HolderHome }) {
  const { pass } = useHolder()
  if (!pass) return null
  const head = `x-clavis-holder: ${pass.pass}`
  const example = atLeast(home, 'keystone') ? ['The radar and the key watch as a live stream for your bots.', `curl -N ${API}/v1/holder/stream`] : atLeast(home, 'gate') ? ['The radar without the delay, for your bots.', `curl ${API}/v1/radar`] : null
  return (
    <div className="panel in">
      <h3>{home.room} times the API room</h3>
      <p>Send this header with your requests. It works until this pass ends, a day after you signed in. Treat it like a password.</p>
      <div className="snip"><pre className="hide-p">x-clavis-holder: {pass.pass.slice(0, 6)}{'\u2026'}{pass.pass.slice(-4)}</pre><Copy text={head} /></div>
      {example && <><p className="gap">{example[0]}</p><div className="snip"><pre>{example[1]} -H &quot;x-clavis-holder: PASS&quot;</pre><Copy text={`${example[1]} -H "${head}"`} /></div></>}
      <Link className="tlink" href="/docs/api">The API</Link>
    </div>
  )
}

function Forget() {
  const { busy, save, problem } = useSave()
  const [sure, setSure] = useState(false)
  return (
    <div className="forget">
      <div><h3>Remove everything</h3><p>Your level, card, name, vote, watched wallets, reports and alerts are deleted from the server, and every pass of your wallet ends. Your tokens and approvals are not touched.</p></div>
      <div className="cta">{sure ? <><button className="btn btn-ink sm" disabled={!!busy} onClick={() => void save('all', removeAll)}>{busy ? 'Removing' : 'Yes, remove it all'}</button><button className="tlink" onClick={() => setSure(false)}>Keep it</button></> : <button className="btn btn-line sm" onClick={() => setSure(true)}>Remove everything</button>}</div>
      {problem('all')}
    </div>
  )
}

function Signed({ home, levels }: { home: HolderHome; levels: HolderLevel[] }) {
  const of = (l: HolderLevel['level']) => levels.find(x => x.level === l)
  const next = home.next && of(home.next.level)
  // which panel stands on which side depends on the level, so that both sides end at the same height
  const [any, gate, top] = [!!home.level, atLeast(home, 'gate'), atLeast(home, 'keystone')]
  return (
    <>
      <Top home={home} levels={levels} />
      <section className="band tight">
        <div className="wrap hgrid">
          <WalletRows home={home} />
          <Reports home={home} />
          <div className="cols">
            <div>
              <Vote />
              {gate && <DeepPicks home={home} />}
              {top || !gate ? any && <HolderAlerts home={home} /> : <Room home={home} />}
            </div>
            <div>
              <Card key={home.name ?? ''} home={home} />
              {top && <Focus home={home} />}
              {top || !gate ? any && <Room home={home} /> : <HolderAlerts home={home} />}
            </div>
          </div>
          {next && (
            <div className="panel nextl"><LevelGate level={next.level} /><div><span className="label">Next, from {coins(next.amount)} $CLAVIS</span><h3>{next.title} adds</h3><ul>{adds(next).map(([t, x]) => <li key={t}><b>{t}</b><p>{x}</p></li>)}</ul></div></div>
          )}
          <Forget />
        </div>
      </section>
    </>
  )
}
