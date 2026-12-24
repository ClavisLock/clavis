'use client'
import type { HolderHome, HolderTopic } from 'clavis-sdk'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { API } from '@/lib/config'
import { atLeast, change, hold, readHome } from '@/lib/holder'
import { Copy } from '../Copy'
import { Ago } from '../Time'
import { useSave } from './Vote'

const TOPICS: readonly [HolderTopic, string, string, 'latch' | 'bolt' | 'gate'][] = [
  ['wallet', 'Apps of my wallets', 'New code, a new key holder, or code that waits', 'bolt'],
  ['tests', 'Tests are done', 'Your swaps on new code, and deep tests', 'bolt'],
  ['radar', 'Launch radar', 'New apps from known teams', 'gate'],
  ['keys', 'Key watch', 'Keys that move, for your apps', 'gate'],
  ['reports', 'Weekly reports', 'When a new one is ready', 'latch'],
]
const keyBytes = (k: string) => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const HERE = 'clavis-holder-push'

export function HolderAlerts({ home }: { home: HolderHome }) {
  const may = TOPICS.filter(t => atLeast(home, t[3]))
  const [topics, setTopics] = useState<HolderTopic[]>(home.alerts[0]?.topics ?? may.map(t => t[0]))
  const [here, setHere] = useState<string | null>(null)
  const [can, setCan] = useState<'yes' | 'no' | 'phone' | 'denied'>('yes')
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const { busy, save, problem } = useSave()
  useEffect(() => {
    const t = setTimeout(() => {
      const apple = /iphone|ipad|ipod/i.test(navigator.userAgent)
      setCan('serviceWorker' in navigator && 'PushManager' in window ? (Notification.permission === 'denied' ? 'denied' : 'yes') : apple ? 'phone' : 'no')
      setHere(localStorage.getItem(HERE))
    }, 0)
    return () => clearTimeout(t)
  }, [])
  const wanted = topics.filter(t => may.some(m => m[0] === t))
  const mine = home.alerts.find(a => a.id === here)
  const turnOn = () => save('push', async () => {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Your browser did not allow notifications for this site.')
    await navigator.serviceWorker.register('/sw.js')
    const reg = await navigator.serviceWorker.ready
    const { key } = await fetch(`${API}/v1/alerts/key`).then(r => r.json())
    const s = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }).catch(() => { throw new Error('Your browser could not reach its notification service.') }))
    const { id } = await hold<{ id: string }>('/v1/holder/alerts', 'POST', { subscription: s.toJSON(), topics: wanted })
    localStorage.setItem(HERE, id)
    setHere(id)
    await readHome()
  })
  const add = () => save('hook', async () => {
    const r = await hold<{ secret: string }>('/v1/holder/alerts', 'POST', { url: url.trim(), topics: wanted })
    setSecret(r.secret)
    setUrl('')
    await readHome()
  })
  const differs = home.alerts.some(a => a.topics.length !== wanted.length || a.topics.some(t => !wanted.includes(t)))
  return (
    <div className="panel in alerts-h" id="alerts">
      <h3>Alerts</h3>
      <p>In this browser, on your phone, or as a signed call to your own server.</p>
      <div className="kinds one-c">{may.map(([k, t, s]) => <label key={k} className="tick"><input type="checkbox" checked={topics.includes(k)} onChange={e => setTopics(l => (e.target.checked ? [...l, k] : l.filter(x => x !== k)))} /><span><b>{t}</b><small>{s}</small></span></label>)}</div>
      <ul className="hooks">
        {home.alerts.map(a => <li key={a.id}><span><b>{a.kind === 'push' ? (a.id === here ? 'This browser' : 'Another browser or phone') : a.url}</b><small>{!a.active ? 'Switched off after many failures' : a.lastOk ? <>Last one arrived <Ago at={a.lastOk} /></> : 'On, nothing sent yet'}</small></span><button className="tlink quiet-l" disabled={!!busy} onClick={() => void save('off', () => change(`/v1/holder/alerts/${a.id}`, 'DELETE'))}>Remove</button></li>)}
      </ul>
      <div className="cta">
        {differs && home.alerts.length > 0 && <button className="btn btn-ink sm" disabled={!!busy || !wanted.length} onClick={() => void save('off', async () => { for (const a of home.alerts) await change(`/v1/holder/alerts/${a.id}`, 'PUT', { topics: wanted }) })}>Save the new choice</button>}
        {!mine && can === 'yes' && <button className="btn btn-ink sm" disabled={!!busy || !wanted.length} onClick={() => void turnOn()}>{busy === 'push' ? 'Asking your browser' : 'Switch on here'}</button>}
      </div>
      {!mine && can !== 'yes' && <p className="mut">{can === 'denied' ? 'Notifications for this site are blocked. Allow them in the settings of your browser.' : can === 'phone' ? 'On an iPhone, add Clavis to your home screen from the share menu, then open it from there.' : 'This browser has no notifications. A webhook works everywhere.'}</p>}
      <form className="cta hookf" onSubmit={e => { e.preventDefault(); void add() }}><input value={url} onChange={e => setUrl(e.target.value)} placeholder="https:// your own server" aria-label="Address of your webhook" spellCheck={false} /><button className="btn btn-line sm" disabled={!!busy || !wanted.length || !/^https:\/\/.+/.test(url.trim())}>{busy === 'hook' ? 'Asking it' : 'Add'}</button></form>
      {secret && <div className="snip"><pre>{secret}</pre><Copy text={secret} label="Copy the secret" /></div>}
      {problem('push')}{problem('hook')}{problem('off')}
      <Link className="tlink" href="/docs/webhooks">How webhooks work</Link>
    </div>
  )
}
