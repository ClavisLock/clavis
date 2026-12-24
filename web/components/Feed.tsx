'use client'
import type { FeedEvent } from 'clavis-sdk'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useApprovals } from '@/lib/approvals'
import { api } from '@/lib/client'
import { AppName, EventTag, Holder } from './bits'
import { Changes } from './Settings'
import { Ago } from './Time'

export const hrefOf = (e: FeedEvent) => (e.kind === 'upload' ? `/apps/${e.app.program}` : `/changes/${e.id}`)

export function EventRow({ event: e, fresh }: { event: FeedEvent; fresh?: boolean }) {
  return (
    <li className={`erow${fresh ? ' fresh' : ''}`}>
      <Ago at={e.time} />
      <div className="who"><AppName app={e.app} /><EventTag event={e} /></div>
      <div className="what">
        <Link href={hrefOf(e)}><b>{e.headline}</b></Link>
        {e.settings?.some(c => c.name) ? <Changes list={e.settings.filter(c => c.name).slice(0, 3)} more={e.settings.filter(c => c.name).length - 3} /> : <p>{e.summary}</p>}
      </div>
      <div className="by">{(e.kind === 'key' || e.kind === 'frozen') && e.key.to ? <Holder holder={e.key.to} small /> : <Link className="tlink" href={hrefOf(e)}>{e.kind === 'change' && e.state === 'ready' ? 'Evidence' : 'Details'}</Link>}</div>
    </li>
  )
}

const newestFirst = (list: FeedEvent[]) => list.sort((a, b) => b.time - a.time || b.id - a.id)

/** Adds events as they happen to a list that came with the page. */
export function useLive(first: FeedEvent[], fits: (e: FeedEvent) => boolean, max = 400) {
  const [events, set] = useState(first)
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set())
  const [line, setLine] = useState<'opening' | 'live' | 'waiting'>('opening')
  const test = useRef(fits)
  const opened = useRef<(() => void) | null>(null)
  useEffect(() => {
    test.current = fits
  })
  useEffect(() => {
    const stop = api.follow({
      // whatever happened between making the page and this moment, or while the line was cut
      onOpen() {
        setLine('live')
        opened.current?.()
      },
      onEvent(e) {
        setLine('live')
        if (!test.current(e)) return
        set(list => {
          return newestFirst([e, ...list.filter(x => x.id !== e.id)]).slice(0, max)
        })
        setFresh(s => new Set(s).add(e.id))
      },
      onError: () => setLine('waiting'),
    })
    return stop
  }, [max])
  return { events, set, fresh, line, opened }
}

export function LiveDot({ line }: { line: 'opening' | 'live' | 'waiting' }) {
  return <span className={`live ${line}`}>{line === 'waiting' ? 'Connecting again' : 'Live'}</span>
}

/** The newest real changes, for the front page. */
export function LiveStrip({ first }: { first: FeedEvent[] }) {
  const { events, fresh, line } = useLive(first, e => e.kind !== 'new' && e.kind !== 'closed' && (e.app.name !== null || e.app.calls > 0), 5)
  return (
    <div className="strip-live" data-r>
      <div className="c-bar"><LiveDot line={line} /><Link href="/feed">Open the feed</Link></div>
      <ul className="erows">{events.slice(0, 5).map(e => <EventRow key={e.id} event={e} fresh={fresh.has(e.id)} />)}</ul>
    </div>
  )
}

const TABS = [
  ['all', 'Everything', undefined],
  ['change', 'New code', ['change']],
  ['settings', 'Settings', ['settings']],
  ['key', 'Keys', ['key', 'frozen']],
  ['upload', 'Early warnings', ['upload']],
  ['mine', 'My apps', undefined],
] as const
type Tab = (typeof TABS)[number][0]

export function FeedList({ first, next: firstNext, reading = false }: { first: FeedEvent[]; next: string | null; reading?: boolean }) {
  const mine = useApprovals()
  const [tab, setTab] = useState<Tab>('all')
  const [every, setEvery] = useState(false)
  const kinds = TABS.find(t => t[0] === tab)![2] as readonly FeedEvent['kind'][] | undefined
  const apps = tab === 'mine' ? (mine ?? []).map(a => a.program) : null
  const { events, set, fresh, line, opened } = useLive(first, e => (!kinds || kinds.includes(e.kind)) && (apps ? apps.includes(e.app.program) : every || e.app.calls > 0 || e.app.name !== null))
  const [next, setNext] = useState(firstNext)
  const [state, setState] = useState<'' | 'loading' | 'failed'>('')
  const order = useRef(0)

  const load = useCallback(
    async (t: Tab, all: boolean, before?: string) => {
      const mineNow = (mine ?? []).map(a => a.program)
      const n = ++order.current
      setState('loading')
      if (t === 'mine' && !mineNow.length) {
        set([])
        setNext(null)
        return setState('')
      }
      try {
        const k = TABS.find(x => x[0] === t)![2] as FeedEvent['kind'][] | undefined
        const r = await api.feed({ limit: 30, ...(k ? { kinds: [...k] } : {}), ...(t === 'mine' ? { apps: mineNow.slice(0, 200) } : all ? {} : { used: true }), ...(before ? { before } : {}) })
        if (n !== order.current) return
        set(list => (before ? [...list, ...r.events.filter(e => !list.some(x => x.id === e.id))] : r.events))
        setNext(r.next)
        setState('')
      } catch {
        if (n === order.current) setState('failed')
      }
    },
    [mine, set],
  )
  const newest = useCallback(async () => {
    const r = await api.feed({ limit: 30, ...(kinds ? { kinds: [...kinds] } : {}), ...(apps ? { apps: apps.slice(0, 200) } : every ? {} : { used: true }) }).catch(() => null)
    if (r && !(apps && !apps.length)) set(list => newestFirst([...r.events, ...list.filter(x => !r.events.some(e => e.id === x.id))]))
  }, [apps, every, kinds, set])
  useEffect(() => {
    opened.current = () => void newest()
  })
  return (
    <div className="panel">
      <div className="c-bar">
        <LiveDot line={line} />
        <span className="c-tabs" role="tablist">
          {TABS.map(([id, name]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => { setTab(id); void load(id, every) }}>{name}</button>
          ))}
        </span>
        <label className="sw-l"><input type="checkbox" checked={every} disabled={tab === 'mine'} onChange={e => { setEvery(e.target.checked); void load(tab, e.target.checked) }} /><i />Also apps nobody was seen using</label>
      </div>
      {state === 'failed' ? (
        <div className="quiet in"><b>The engine did not answer.</b><p>Your approvals and locked transactions do not need it.</p><button className="btn btn-line" onClick={() => void load(tab, every)}>Try again</button></div>
      ) : events.length === 0 && state === '' ? (
        <div className="quiet in">
          {tab === 'mine' && !mine?.length ? <><b>You have not approved any app yet.</b><p>Approve the apps you use. Their changes then show up here.</p><Link className="btn btn-ink" href="/my-apps">Find my apps</Link></> : reading ? <><b>This engine started today.</b><p>It is reading the changes from before it started, the apps people use first. New ones appear here within seconds.</p></> : <><b>Nothing of this kind happened lately.</b><p>New events appear here on their own.</p></>}
        </div>
      ) : (
        <ul className={`erows${state === 'loading' ? ' dim' : ''}`}>{events.map(e => <EventRow key={e.id} event={e} fresh={fresh.has(e.id)} />)}</ul>
      )}
      {next && state !== 'failed' && <div className="more"><button className="btn btn-line" disabled={state === 'loading'} onClick={() => void load(tab, every, next)}>{state === 'loading' ? 'Loading' : 'Show older'}</button></div>}
    </div>
  )
}
