'use client'
import { useEffect, useState } from 'react'
import { usePlace } from '@/lib/phone'

type Ask = Event & { prompt(): Promise<void> }
let waiting: Ask | null = null
const listeners = new Set<() => void>()
if (typeof window !== 'undefined')
  addEventListener('beforeinstallprompt', e => {
    e.preventDefault()
    waiting = e as Ask
    listeners.forEach(l => l())
  })

/** How Clavis gets onto the home screen. Android can ask by itself, an iPhone wants it done by hand. */
export function Install() {
  const place = usePlace()
  const [, again] = useState(0)
  useEffect(() => {
    const f = () => again(n => n + 1)
    listeners.add(f)
    return () => void listeners.delete(f)
  }, [])
  if (!place || place.installed) return null
  if (waiting) return <div className="pcta"><button className="btn btn-ink" onClick={() => void waiting?.prompt().then(() => { waiting = null; again(n => n + 1) })}>Put it on my home screen</button></div>
  return (
    <ol className="phow">
      {place.apple ? (
        <><li>Tap the share button of Safari.</li><li>Choose <b>Add to Home Screen</b>.</li><li>Open Clavis from there.</li></>
      ) : place.android ? (
        <><li>Open the menu of your browser.</li><li>Choose <b>Add to Home screen</b> or <b>Install app</b>.</li><li>Open Clavis from there.</li></>
      ) : (
        <li>Open <b>clavislock.app/app</b> on your phone.</li>
      )}
    </ol>
  )
}
