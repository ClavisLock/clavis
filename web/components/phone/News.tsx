'use client'
import type { FeedEvent } from 'clavis-sdk'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { useApprovals } from '@/lib/approvals'
import { api } from '@/lib/client'
import { EventTag, nameOf } from '../bits'
import { Ago } from '../Time'
import { Bar } from './Frame'

export function News() {
  const list = useApprovals()
  const [all, setAll] = useState(false)
  const apps = useMemo(() => (list ?? []).map(a => a.program).slice(0, 200), [list])
  const every = all || (!!list && !apps.length)
  const key = !list ? '' : every ? 'all' : apps.join(',')
  const [got, set] = useState<{ key: string; events: FeedEvent[]; next: string | null; failed?: boolean } | null>(null)
  const [more, setMore] = useState(false)
  const load = (before?: string) => api.feed({ limit: 25, ...(every ? { used: true } : { apps }), ...(before ? { before } : {}) })
  useEffect(() => {
    if (!key) return
    let here = true
    const run = () => {
      if (document.visibilityState !== 'visible') return
      load().then(r => here && set(g => (g?.key === key && g.events.length > r.events.length ? { ...g, events: [...r.events, ...g.events.filter(e => !r.events.some(x => x.id === e.id))] } : { key, ...r })), () => here && set(g => (g?.key === key ? g : { key, events: [], next: null, failed: true })))
    }
    run()
    const t = setInterval(run, 30_000)
    return () => {
      here = false
      clearInterval(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const now = got?.key === key ? got : null
  return (
    <>
      <Bar />
      <section className="phead2 hi"><h1>{every ? 'News from every app' : 'News from your apps'}</h1></section>
      {!!apps.length && <div className="pseg" role="tablist"><button role="tab" aria-selected={!all} onClick={() => setAll(false)}>My apps</button><button role="tab" aria-selected={all} onClick={() => setAll(true)}>Every app</button></div>}
      {!now ? <div className="pwait"><i /><b>Reading the news</b><p>Clavis is asked what changed.</p></div>
        : now.failed ? <p className="pfoot">The Clavis engine does not answer right now. Your lock does not need it.</p>
        : !now.events.length ? <div className="pwait"><b>Nothing has changed</b><p>None of your apps got new code or other settings since Clavis watches them.</p></div>
        : <ul className="pnews">{now.events.map(e => (
          <li key={e.id}><Link href={e.kind === 'upload' ? `/app/apps/${e.app.program}` : `/app/changes/${e.id}`}><span className="h"><b className={e.app.name ? '' : 'mono'}>{nameOf(e.app)}</b><Ago at={e.time} /></span><strong>{e.headline}</strong><p>{e.summary}</p><EventTag event={e} /></Link></li>
        ))}</ul>}
      {now?.next && <p className="pfoot"><button className="btn btn-line" disabled={more} onClick={() => { setMore(true); void load(now.next!).then(r => set(g => (g ? { ...g, events: [...g.events, ...r.events.filter(e => !g.events.some(x => x.id === e.id))], next: r.next } : g)), () => {}).finally(() => setMore(false)) }}>{more ? 'Loading' : 'Show older'}</button></p>}
    </>
  )
}
