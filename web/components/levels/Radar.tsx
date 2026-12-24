'use client'
import type { AppLabel, KeyWatch, KeyWatchItem, RadarItem, TeamRadar } from 'clavis-sdk'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api } from '@/lib/client'
import { bytes, day, plural, short } from '@/lib/format'
import { atLeast, useHolder } from '@/lib/holder'
import { nameOf, Holder } from '../bits'
import { Ago } from '../Time'

const Names = ({ apps }: { apps: AppLabel[] }) => <>{apps.map((a, i) => <span key={a.program}>{i > 0 && (i === apps.length - 1 ? ' and ' : ', ')}<Link href={`/apps/${a.program}`}>{nameOf(a)}</Link></span>)}</>
const KIND: Record<RadarItem['kind'], [tag: string, tone: string]> = { launch: ['New app', 'n'], handed: ['Handed over', ''], code: ['New code', 'w'] }

function RadarRow({ item: i, fresh }: { item: RadarItem; fresh: boolean }) {
  const [tag, tone] = KIND[i.kind]
  const [first] = i.apps
  const title = i.kind === 'code' ? 'Code waits that looks like none of its apps' : i.count > 1 ? `${i.count} new apps from one key` : (first && nameOf(first.app)) || 'A new app'
  return (
    <li className={`rrow${fresh ? ' fresh' : ''}`}>
      <div className="rt"><Ago at={i.time} /><span className={`tag ${tone}`}>{tag}</span></div>
      <div className="rw">
        <h3>{i.kind !== 'code' && i.count === 1 && first ? <Link href={`/apps/${first.app.program}`}>{title}</Link> : title}</h3>
        {i.count > 1 && i.apps.length > 0 && <ul className="rapps">{i.apps.slice(0, 8).map(a => <li key={a.app.program}><Link href={`/apps/${a.app.program}`}>{nameOf(a.app)}</Link></li>)}{i.count > 8 && <li className="mut">and {i.count - Math.min(8, i.apps.length)} more</li>}</ul>}
        {i.upload && <p>{bytes(i.upload.size)} in <a className="mono" href={`https://explorer.solana.com/address/${i.upload.address}`} rel="noreferrer">{short(i.upload.address)}</a>. It may become a new app, or never go live.</p>}
        {i.kind === 'handed' && <p>Somebody gave it to this key. Anybody can do that, so it says less than a deploy signed by the key.</p>}
        <p className="from">The same key holds <Names apps={i.known} /></p>
      </div>
      <div className="cell2"><span className="label">The key</span><Holder holder={i.key} small /></div>
    </li>
  )
}

function KeyRow({ item: i, fresh }: { item: KeyWatchItem; fresh: boolean }) {
  const [first] = i.apps
  const what = i.kind === 'removed' ? 'Key removed' : i.kind === 'moved' ? 'Key moved' : 'Rules changed'
  return (
    <li className={`krow${fresh ? ' fresh' : ''}`}>
      <div className="rt"><Ago at={i.time} /><span className="tag k">{what}</span></div>
      <div className="rw">
        <h3>{i.event && i.count === 1 && first ? <Link href={`/changes/${i.event}`}>{nameOf(first)}</Link> : i.count > 1 ? `${first ? nameOf(first) : 'An app'} and ${plural(i.count - 1, 'more app')}` : first ? nameOf(first) : 'An app'}</h3>
        {i.kind === 'rules' && <p>{i.people ? 'The people who sign are not the same as before.' : 'The people stay, the rules are new.'}</p>}
      </div>
      <div className="fromto"><Holder holder={i.from} small /><svg viewBox="0 0 34 14" aria-label="now"><path d="M0 7h32M26 1l6 6-6 6" /></svg><Holder holder={i.to} small /></div>
    </li>
  )
}

/** The public pages are a day behind. With a pass from Gate up the same lists are read again without the delay, and Keystone gets a live line. */
export function RadarBoard({ radar, keys }: { radar: TeamRadar | null; keys: KeyWatch | null }) {
  const { home, pass } = useHolder()
  const may = atLeast(home, 'gate')
  const top = atLeast(home, 'keystone')
  const token = pass?.pass
  const [now, setNow] = useState<{ radar: TeamRadar; keys: KeyWatch } | null>(null)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  const [all, setAll] = useState(false)
  useEffect(() => {
    if (!may || !token) return
    let here = true
    const load = () => Promise.all([api.radar(token), api.keys(token)]).then(([r, k]) => here && setNow({ radar: r, keys: k }), () => {})
    void load()
    const t = setInterval(load, 60_000)
    const add = (id: string) => {
      setFresh(f => new Set(f).add(id))
      void load()
    }
    const stop = top ? api.followRadar({ pass: token, onRadar: i => add(i.id), onKeys: i => add(i.id) }) : null
    return () => {
      here = false
      clearInterval(t)
      stop?.()
    }
  }, [may, top, token])
  const r = (may && now?.radar) || radar
  const k = (may && now?.keys) || keys
  const state = (behind: number, text: string) => (may && now ? <span className="live">{top ? 'Live' : 'Live, read every minute'}</span> : <span>{behind ? text : ''}</span>)
  return (
    <>
      <section className="band tight">
        <div className="wrap">
          <div className="split-h"><h2 className="h2s">New apps from known teams</h2>{r && <span className="mut">{plural(r.keys, 'key')} of known teams right now</span>}</div>
          {r && (
            <div className="panel">
              <div className="c-bar">{state(r.delay, 'One day behind. Gate and Keystone see it live')}<Link href="/feed">Everything new on Solana</Link></div>
              {r.items.length ? <ul>{r.items.map(i => <RadarRow key={i.id} item={i} fresh={fresh.has(i.id)} />)}</ul> : <div className="quiet in"><b>No known team started a new app in the last weeks.</b><p>The next one shows up here.</p></div>}
            </div>
          )}
        </div>
      </section>
      <section className="band paper tight" id="keys">
        <div className="wrap">
          <div className="split-h"><h2 className="h2s">The key watch</h2>{k && <span className="mut">{plural(k.teams, 'team wallet')} read every ten minutes</span>}</div>
          {k && (
            <div className="panel">
              <div className="c-bar">{state(k.delay, 'New rules of team wallets come a day later here. Gate and Keystone see them live')}<Link href="/feed">Key moves in the feed</Link></div>
              {k.items.length ? <ul>{k.items.slice(0, all ? 40 : 10).map(i => <KeyRow key={i.id} item={i} fresh={fresh.has(i.id)} />)}</ul> : <div className="quiet in"><b>No key of an app people use has moved lately.</b><p>The next move shows up here.</p></div>}
              {k.items.length > 10 && !all && <div className="more"><button className="btn btn-line sm" onClick={() => setAll(true)}>Show all {k.items.length}, back to {day(k.items.at(-1)!.time)}</button></div>}
            </div>
          )}
        </div>
      </section>
    </>
  )
}
