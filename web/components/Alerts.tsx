'use client'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { useApprovals, useTeams } from '@/lib/approvals'
import { API } from '@/lib/config'
import { plural } from '@/lib/format'
import { Copy } from './Copy'
import { Ago } from './Time'

const KINDS = [
  ['change', 'New code went live', 'As soon as it is noticed'],
  ['ready', 'The change is explained', 'Some minutes later, with what changed'],
  ['settings', 'A setting changed', 'A fee, limit, admin key or price feed'],
  ['upload', 'New code is uploaded', 'Before it is live, where there is time'],
  ['key', 'The upgrade key moved', 'Somebody else can change the app'],
  ['frozen', 'The key was removed', 'The code is final from then on'],
  ['closed', 'The app was closed', 'Transactions with it fail'],
] as const
type Kind = (typeof KINDS)[number][0]
interface Sub {
  id: string
  secret: string
}
interface Shown {
  active: boolean
  kinds: Kind[]
  programs: string[]
  lastOk: number | null
  url?: string
  deliveries: { id: string; tries: number; doneAt: number | null; status: string | null; nextAt: number | null }[]
}
async function call<T>(path: string, method = 'GET', body?: unknown, secret?: string): Promise<T> {
  const res = await fetch(API + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }).catch(() => null)
  if (!res) throw new Error('The Clavis engine does not answer right now.')
  const j = await res.json().catch(() => null)
  if (!res.ok) throw Object.assign(new Error(j?.error?.message ?? 'That did not work.'), { status: res.status })
  return j as T
}
const read = <T,>(key: string, or: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? or
  } catch {
    return or
  }
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.includes(x))
const keyBytes = (k: string) => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))

export function Alerts() {
  const own = useApprovals()
  const teamList = useTeams()
  const programs = useMemo(() => [...new Set((own ?? []).map(a => a.program))].slice(0, 500), [own])
  const [kinds, setKinds] = useState<Kind[]>(['change', 'ready', 'settings', 'upload', 'key'])
  const [push, setPush] = useState<{ sub: Sub | null; shown: Shown | null; can: 'yes' | 'no' | 'phone' | 'denied' } | null>(null)
  const [hooks, setHooks] = useState<(Sub & { url: string; shown?: Shown })[]>([])
  const [url, setUrl] = useState('')
  const [fresh, setFresh] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<{ at: string; text: string } | null>(null)

  useEffect(() => {
    const look = async () => {
      const apple = /iphone|ipad|ipod/i.test(navigator.userAgent)
      const can = 'serviceWorker' in navigator && 'PushManager' in window ? (Notification.permission === 'denied' ? 'denied' : 'yes') : apple ? 'phone' : 'no'
      const sub = read<Sub | null>('clavis-push', null)
      const shown = sub ? await call<Shown>(`/v1/alerts/${sub.id}`, 'GET', undefined, sub.secret).catch(e => (e.status === 404 ? null : undefined)) : null
      if (sub && shown === null) localStorage.removeItem('clavis-push')
      if (shown) setKinds(shown.kinds)
      setPush({ sub: shown === null ? null : sub, shown: shown ?? null, can })
      const list = read<(Sub & { url: string })[]>('clavis-hooks', [])
      setHooks(await Promise.all(list.map(async h => ({ ...h, shown: await call<Shown>(`/v1/webhooks/${h.id}`, 'GET', undefined, h.secret).catch(() => undefined) }))))
    }
    const t = setTimeout(() => void look(), 0)
    return () => clearTimeout(t)
  }, [])
  const run = async (at: string, f: () => Promise<void>) => {
    setBusy(at)
    setError(null)
    await f().catch(e => setError({ at, text: e instanceof Error ? e.message : 'That did not work.' }))
    setBusy('')
  }
  const turnOn = () => run('push', async () => {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Your browser did not allow notifications for this site.')
    await navigator.serviceWorker.register('/sw.js')
    const reg = await navigator.serviceWorker.ready
    const { key } = await call<{ key: string }>('/v1/alerts/key')
    const old = await reg.pushManager.getSubscription()
    const s = old ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }).catch(() => { throw new Error('Your browser could not reach its notification service.') }))
    const sub = await call<Sub>('/v1/alerts/push', 'POST', { subscription: s.toJSON(), programs, kinds })
    localStorage.setItem('clavis-push', JSON.stringify(sub))
    setPush({ sub, can: 'yes', shown: await call<Shown>(`/v1/alerts/${sub.id}`, 'GET', undefined, sub.secret) })
  })
  const save = () => run('push', async () => {
    const shown = await call<Shown>(`/v1/alerts/${push!.sub!.id}`, 'PUT', { programs, kinds }, push!.sub!.secret)
    setPush(p => ({ ...p!, shown }))
  })
  const turnOff = () => run('push', async () => {
    await call(`/v1/alerts/${push!.sub!.id}`, 'DELETE', undefined, push!.sub!.secret).catch(e => { if (e.status !== 404) throw e })
    await (await navigator.serviceWorker.getRegistration('/sw.js'))?.pushManager.getSubscription().then(s => s?.unsubscribe())
    localStorage.removeItem('clavis-push')
    setPush(p => ({ ...p!, sub: null, shown: null }))
  })
  const keep = (list: (Sub & { url: string; shown?: Shown })[]) => {
    localStorage.setItem('clavis-hooks', JSON.stringify(list.map(({ id, secret, url: u }) => ({ id, secret, url: u }))))
    setHooks(list)
  }
  const addHook = () => run('hook', async () => {
    const sub = await call<Sub>('/v1/webhooks', 'POST', { url: url.trim(), programs, kinds })
    keep([...hooks, { ...sub, url: url.trim(), shown: await call<Shown>(`/v1/webhooks/${sub.id}`, 'GET', undefined, sub.secret) }])
    setFresh(sub.secret)
    setUrl('')
  })
  const stale = push?.shown && (!same(push.shown.programs, programs) || !same(push.shown.kinds, kinds))
  if (own && !own.length)
    return (
      <>
        <div className="quiet"><b>Approve the apps you want to hear about first.</b><p>Alerts follow your approved apps. {teamList?.length ? 'Apps that are only on a team list are not included yet, approve them yourself as well.' : 'They start as soon as there is one.'}</p><Link className="btn btn-ink" href="/my-apps">Find my apps</Link></div>
        <h2 className="h2s">What you can be told</h2>
        <ul className="told">{KINDS.map(([k, t, s]) => <li key={k}><b>{t}</b><p>{s}</p></li>)}</ul>
        <p className="mut">In this browser, on your phone or as a signed call to your own server. No account, no email. <Link className="tlink" href="/docs/webhooks">How webhooks work</Link></p>
      </>
    )
  return (
    <>
      <div className="half wide-l">
        <div className="panel in">
          <h2 className="h2s">Tell me when</h2>
          <div className="kinds">
            {KINDS.map(([k, t, s]) => <label key={k} className="tick"><input type="checkbox" checked={kinds.includes(k)} onChange={e => setKinds(l => (e.target.checked ? [...l, k] : l.filter(x => x !== k)))} /><span><b>{t}</b><small>{s}</small></span></label>)}
          </div>
          <p className="mut">For your {plural(programs.length, 'approved app')}. No account, no email. Clavis keeps the address of this browser&apos;s notification service and the list of apps, until you switch it off.</p>
        </div>
        <div className="stack">
          <div className="panel in">
            <h3>In this browser</h3>
            {push?.sub ? (
              <>
                <p>Alerts are on{push.shown?.lastOk ? <>. The last one arrived <Ago at={push.shown.lastOk} /></> : ''}.</p>
                <div className="cta">{stale && <button className="btn btn-ink sm" disabled={!!busy || !kinds.length} onClick={() => void save()}>Save the new choice</button>}<button className="btn btn-line sm" disabled={!!busy} onClick={() => void turnOff()}>Switch off</button></div>
              </>
            ) : push?.can === 'denied' ? <p>Notifications for this site are blocked. Allow them in the settings of your browser, then come back.</p>
              : push?.can === 'phone' ? <p>On an iPhone, put this site on your home screen first. Open the share menu, choose Add to Home Screen, open Clavis from there and come back to this page.</p>
              : push?.can === 'no' ? <p>This browser has no notifications. The webhook works everywhere.</p>
              : <><p>A notification on this computer or phone, also when the page is closed.</p><div className="cta"><button className="btn btn-ink" disabled={!push || !!busy || !kinds.length} onClick={() => void turnOn()}>{busy === 'push' ? 'Asking your browser' : 'Switch on'}</button></div></>}
            {error?.at === 'push' && <p className="err" role="alert">{error.text}</p>}
          </div>
          <form className="panel in" onSubmit={e => { e.preventDefault(); void addHook() }}>
            <h3>On your own server</h3>
            <p>Clavis calls an address of yours, signed. It has to answer a challenge first. <Link className="tlink" href="/docs/webhooks">How it works</Link></p>
            <div className="cta"><input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://" aria-label="Address of your webhook" spellCheck={false} /><button className="btn btn-line sm" disabled={!!busy || !/^https:\/\/.+/.test(url.trim()) || !kinds.length}>{busy === 'hook' ? 'Asking it' : 'Add'}</button></div>
            {error?.at === 'hook' && <p className="err" role="alert">{error.text}</p>}
            {fresh && <div className="snip"><pre>{fresh}</pre><Copy text={fresh} label="Copy the secret" /></div>}
          </form>
        </div>
      </div>
      {hooks.length > 0 && (
        <div className="panel">
          <div className="c-bar"><span>Webhooks made in this browser</span></div>
          <ul>{hooks.map(h => (
            <li key={h.id} className="arow"><div className="who"><b className="mono addr">{h.url}</b><p>{!h.shown ? 'Its state could not be read' : !h.shown.active ? 'Switched off after many failures' : h.shown.deliveries[0] ? `Last call answered ${h.shown.deliveries[0].status ?? 'nothing yet'}` : 'Waiting for the first event'}</p></div>
              <div className="cell2"><span className="label">Apps</span><b>{h.shown?.programs.length ?? 'unknown'}</b></div>
              {h.shown && (!h.shown.active || !same(h.shown.programs, programs) || !same(h.shown.kinds, kinds)) && <button className="btn btn-line sm" disabled={!!busy} onClick={() => void run('hook', async () => { const shown = await call<Shown>(`/v1/webhooks/${h.id}`, 'PUT', { programs, kinds }, h.secret); keep(hooks.map(x => (x.id === h.id ? { ...h, shown } : x))) })}>Use the choice above</button>}
              <button className="tlink quiet-l" disabled={!!busy} onClick={() => void run('hook', async () => { await call(`/v1/webhooks/${h.id}`, 'DELETE', undefined, h.secret).catch(e => { if (e.status !== 404) throw e }); keep(hooks.filter(x => x.id !== h.id)) })}>Remove</button></li>
          ))}</ul>
        </div>
      )}
    </>
  )
}
