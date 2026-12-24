'use client'
import { type HolderHome, type HolderLevel, isAddress, type WatchedWallet, type WatchedWalletDetail } from 'clavis-sdk'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { plural, short } from '@/lib/format'
import { atLeast, change, hold } from '@/lib/holder'
import { coins } from '@/lib/levels'
import { AppName, Holder } from '../bits'
import { Ago } from '../Time'
import { Inside, Locked } from './Inside'
import { SwapCard, SwapRow, verdictOf } from './Money'
import { useSave } from './Vote'

const nameOfWallet = (w: WatchedWallet) => w.label ?? (w.own ? 'Your wallet' : short(w.address))

export function AddWallet({ home }: { home: HolderHome }) {
  const { busy, save, problem } = useSave()
  const [address, setAddress] = useState('')
  const [label, setLabel] = useState('')
  const count = home.wallets.filter(w => home.limits.wallets > 0 && w).length
  if (!home.limits.wallets) return null
  if (count >= home.limits.wallets) return <p className="mut addw">{home.limits.wallets === 1 ? 'Your level watches one wallet.' : `All ${home.limits.wallets} places are taken.`} Remove one to watch another.</p>
  return (
    <form className="mform addw" onSubmit={async e => { e.preventDefault(); if (await save('add', () => change('/v1/holder/wallets', 'POST', { address: address.trim(), label: label.trim() || null }))) { setAddress(''); setLabel('') } }}>
      <input value={address} onChange={e => setAddress(e.target.value)} placeholder="Another wallet address" aria-label="Wallet address" spellCheck={false} aria-invalid={address !== '' && !isAddress(address.trim())} />
      <input className="lbl" value={label} onChange={e => setLabel(e.target.value)} maxLength={24} placeholder="Its name, only for you" aria-label="Name of this wallet" />
      <button className="btn btn-ink sm" disabled={!!busy || !isAddress(address.trim())}>{busy ? 'Adding' : 'Watch it'}</button>
      {problem('add')}
    </form>
  )
}
export function WalletRows({ home }: { home: HolderHome }) {
  const { busy, save, problem } = useSave()
  const watch = home.limits.wallets > 0
  return (
    <div className="panel">
      <div className="c-bar"><span>{watch ? 'The wallet watch' : 'Your wallet'}</span>{watch ? <Link href="/holder/wallets">Apps and swaps</Link> : <span>For your weekly report</span>}</div>
      <ul>
        {home.wallets.map(w => (
          <li key={w.address} className={`wwrow${w.active || w.own ? '' : ' rest'}`}>
            <div className="who"><Link href={`/holder/wallets#${w.address}`}><b>{nameOfWallet(w)}</b></Link><p>{w.label || w.own ? <span className="mono">{short(w.address)}</span> : null}{!w.active && watch ? ' Rests until your level has room for it' : w.reading ? ' Being read' : w.readAt ? <> Read <Ago at={w.readAt} /></> : null}</p></div>
            <dl className={w.reading && !w.apps ? 'wait' : ''}><div><dd>{w.apps}</dd><dt>apps</dt></div><div><dd>{w.changeable}</dd><dt>can change</dt></div><div className={w.changedWeek ? 'hot' : ''}><dd>{w.changedWeek}</dd><dt>changed this week</dt></div></dl>
            <div className="acts"><Link className="btn btn-line sm" href={`/holder/wallets#${w.address}`}>Open</Link>{watch && <button className="tlink quiet-l" disabled={!!busy} onClick={() => void save('off', () => change(`/v1/holder/wallets/${w.address}`, 'DELETE'))}>Remove</button>}</div>
          </li>
        ))}
        {!home.wallets.length && <li className="quiet in"><b>No wallet is watched.</b><p>Add your own or any other. Everything on Solana is public, and only you see your list.</p></li>}
      </ul>
      <AddWallet home={home} />
      {problem('off')}
    </div>
  )
}

export function Watch({ levels, out }: { levels: HolderLevel[]; out: React.ReactNode }) {
  const bolt = levels.find(l => l.level === 'bolt')
  return <Inside what="the wallet watch" from={coins(bolt?.amount ?? '1000000')} out={out}>{home => <Signed home={home} bolt={bolt} />}</Inside>
}

function Signed({ home, bolt }: { home: HolderHome; bolt?: HolderLevel }) {
  const [hash, setHash] = useState('')
  useEffect(() => {
    const read = () => setHash(location.hash.slice(1))
    const t = setTimeout(read, 0)
    addEventListener('hashchange', read)
    return () => {
      clearTimeout(t)
      removeEventListener('hashchange', read)
    }
  }, [])
  const at = home.wallets.find(w => w.address === hash) ?? home.wallets[0]
  return (
    <section className="band tight">
      <div className="wrap hgrid">
        {home.wallets.length > 1 && <nav className="wtabs" aria-label="Your wallets">{home.wallets.map(w => <a key={w.address} href={`#${w.address}`} aria-current={w === at ? 'true' : undefined}><b>{nameOfWallet(w)}</b><span className="mono">{short(w.address)}</span></a>)}</nav>}
        {at ? <Detail key={at.address} wallet={at} home={home} /> : <WalletRows home={home} />}
        {!atLeast(home, 'bolt') && <Locked title="Alerts, and your last swaps on new code" text="Clavis then watches this wallet all the time, tells you the moment one of its apps changes, and runs its last swaps on the new version." level="Bolt" amount={coins(bolt?.amount ?? '0')} />}
        {at && home.limits.wallets > 1 && <div className="panel"><div className="c-bar"><span>Watch another wallet</span><Link href="/holder">All your wallets</Link></div><AddWallet home={home} /></div>}
      </div>
    </section>
  )
}

/** Swaps that have not met new code yet. */
function Waiting({ swaps, more }: { swaps: WatchedWalletDetail['swaps']; more: boolean }) {
  const [all, setAll] = useState(false)
  const ready = swaps.filter(s => s.state === 'ready').length
  const list = all ? swaps : swaps.slice(0, more ? 4 : 8)
  return (
    <div className="panel swapw">
      <div className="c-bar"><span>{ready ? `${plural(ready, 'swap')} ready for the next new code` : 'Being prepared for the next new code'}</span><span>As they happened on Solana</span></div>
      <ul>{list.map(s => <SwapRow key={s.signature} swap={s} />)}</ul>
      {list.length < swaps.length && <div className="more"><button className="btn btn-line sm" onClick={() => setAll(true)}>Show all {swaps.length}</button></div>}
    </div>
  )
}

function Detail({ wallet: w, home }: { wallet: WatchedWallet; home: HolderHome }) {
  const [d, setD] = useState<WatchedWalletDetail | null>(null)
  const [error, setError] = useState('')
  const [all, setAll] = useState(false)
  const [cardsAll, setCardsAll] = useState(false)
  useEffect(() => {
    let here = true
    const load = () => hold<WatchedWalletDetail>(`/v1/holder/wallets/${w.address}`).then(x => { if (here) { setD(x); setError('') } }, e => here && setError(e instanceof Error ? e.message : 'That did not work.'))
    void load()
    const t = setInterval(load, 30_000)
    return () => {
      here = false
      clearInterval(t)
    }
  }, [w.address])
  if (error && !d) return <div className="quiet"><b>This wallet cannot be shown right now.</b><p>{error}</p></div>
  if (!d) return <div className="panel"><ul className="ghost" aria-label="Reading">{[0, 1, 2, 3].map(i => <li key={i}><i /><i /><i /></li>)}</ul></div>
  // tested ones first, those that came out different before the others, then the newest
  const rank = (s: WatchedWalletDetail['swaps'][number]) => (s.tests.length ? (s.tests.some(t => ['ch', 'no'].includes(verdictOf(t).tone)) ? 0 : 1) : s.state === 'ready' ? 2 : s.state === 'waiting' ? 3 : 4)
  const swaps = [...d.swaps].sort((a, b) => rank(a) - rank(b) || b.time - a.time)
  const tested = swaps.filter(s => s.tests.some(t => t.ran)).length
  const ran = swaps.filter(s => s.tests.length)
  const cards = cardsAll ? ran : ran.slice(0, 3)
  const rows = swaps.filter(s => !s.tests.length)
  const used = all ? d.used : d.used.slice(0, 12)
  return (
    <>
      <dl className="nums big wnums">
        <div><dd>{d.apps}</dd><dt>apps used lately by {nameOfWallet(d) === 'Your wallet' ? 'your wallet' : nameOfWallet(d)}</dt></div>
        <div><dd>{d.changeable}</dd><dt>can still be changed</dt></div>
        <div><dd>{d.changedWeek}</dd><dt>changed in the last seven days</dt></div>
        <div><dd>{tested}</dd><dt>of its last swaps ran on new code</dt></div>
      </dl>
      {atLeast(home, 'bolt') && d.active && (
        <div className="swaps">
          <div className="split-h"><div><h2 className="h2s">Its last swaps, on new code</h2><p className="lead">The real transaction with the same accounts, run on the old and the new version on a machine of Clavis. Nothing is sent.</p></div></div>
          {swaps.length ? <>{cards.length > 0 && <ul className="swapl">{cards.map(s => <SwapCard key={s.signature} swap={s} />)}</ul>}{cards.length < ran.length && <div className="more swapm"><button className="btn btn-line sm" onClick={() => setCardsAll(true)}>Show all {ran.length} that ran</button></div>}{rows.length > 0 && <Waiting swaps={rows} more={cards.length > 0} />}</> : <div className="quiet"><b>{d.reading ? 'Its last transactions are being read.' : 'No swap in its last transactions.'}</b><p>{d.reading ? 'That takes a few minutes for a new wallet.' : 'The next one shows up here a few minutes after it happens.'}</p></div>}
          {swaps.length > 0 && <p className="mut foot-n">SOL amounts are what the wallet itself gained or lost, so small deposits for new coin accounts are part of them. The fee for the network is left out. Pools are used as they were when the transaction was saved, or set back to right before it.</p>}
        </div>
      )}
      <div className="panel">
        <div className="c-bar"><span>{plural(d.used.length, 'app')} it used</span>{d.readAt ? <span>Read <Ago at={d.readAt} /></span> : <span>Being read</span>}</div>
        {used.length ? <ul>{used.map(u => (
          <li key={u.app.program} className="wrow">
            <div className="who"><AppName app={u.app} /><p>In {plural(u.times, 'transaction')}, last <Ago at={u.last} /></p></div>
            <div className="cell2"><span className="label">Can be changed by</span><Holder holder={u.app.key} small /></div>
            <div className="cell2"><span className="label">Code last changed</span><b>{u.app.deployedAt ? <Ago at={u.app.deployedAt} /> : 'Being read'}</b>{!!u.app.openUploads && <small><Link href={`/apps/${u.app.program}#uploads`}>New code waits</Link></small>}</div>
            <div className="acts">{u.app.last && <Link className="tlink" href={u.app.last.kind === 'upload' ? `/apps/${u.app.program}` : `/changes/${u.app.last.id}`}>Last change</Link>}</div>
          </li>
        ))}</ul> : <div className="quiet in"><b>{d.reading ? 'Being read.' : 'No apps in its last transactions.'}</b></div>}
        {d.used.length > 12 && !all && <div className="more"><button className="btn btn-line sm" onClick={() => setAll(true)}>Show all {d.used.length}</button></div>}
      </div>
    </>
  )
}
