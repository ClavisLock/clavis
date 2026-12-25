'use client'
import { SyncKey } from 'clavis-sdk'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { usePlace } from '@/lib/phone'
import { join, useSync } from '@/lib/sync'
import { Copy } from '../Copy'
import { readLink } from '@/lib/task'
import { Scanner } from './Code'
import { Bar } from './Frame'
import { Install } from './Install'

const codeOf = (text: string): string | null => {
  try {
    return SyncKey.parse(text).code
  } catch {
    return null
  }
}

/** Where the code from the computer arrives: scanned here, opened as a link, or pasted. */
export function LinkScreen() {
  const router = useRouter()
  const place = usePlace()
  const sync = useSync()
  const [code, setCode] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [scan, setScan] = useState(false)
  const [here, setHere] = useState(false)
  useEffect(() => {
    const look = () => {
      const c = codeOf(location.hash.slice(1))
      if (!c) return
      setCode(c)
      // the code does not stay in the address or the history
      history.replaceState(history.state, '', location.pathname)
    }
    const t = setTimeout(look, 0)
    addEventListener('hashchange', look)
    return () => {
      clearTimeout(t)
      removeEventListener('hashchange', look)
    }
  }, [])
  const take = async (c: string) => {
    if (await join(c)) router.replace('/app/home')
  }
  const scanned = (t: string) => {
    const c = codeOf(t)
    const pay = readLink(t)
    if (c) setCode(c)
    else if (pay) router.push(`/app/swap#${encodeURIComponent(t)}`)
    else return false
    setScan(false)
    return true
  }
  // an iPhone keeps the app on the home screen apart from Safari, so the code has to go there
  const first = place?.apple && !place.installed && !here
  return (
    <>
      <Bar back title="Your other devices" />
      {sync.on && !code ? (
        <section className="phead2 hi"><h1>One list, on all your devices</h1><p>This phone has the same list already. <Link className="tlink" href="/app/settings">Settings</Link></p></section>
      ) : code && first ? (
        <>
          <section className="phead2 hi"><h1>First put Clavis on your home screen</h1><p>There it can send you messages, and your list has its own place. Copy the code now, the app asks for it.</p></section>
          <div className="pcta"><Copy className="btn btn-ink" text={code} label="Copy the code" /></div>
          <Install />
          <p className="pfoot"><button className="tlink" onClick={() => setHere(true)}>Use it in this browser instead</button></p>
        </>
      ) : code ? (
        <>
          <section className="phead2 hi"><h1>Share one list with this device?</h1><p>Apps you approve here count there, and the other way round. What is on both lists now is brought together.</p></section>
          <div className="pcta"><button className="btn btn-ink" disabled={sync.busy} onClick={() => void take(code)}>{sync.busy ? 'Opening the list' : 'Share the list'}</button><button className="btn btn-line" disabled={sync.busy} onClick={() => setCode(null)}>No</button></div>
          {sync.error && <p className="err pfoot" role="alert">{sync.error}</p>}
          <p className="pfoot">The list is closed with a key that only your devices have. The server keeps it without being able to read it.</p>
        </>
      ) : (
        <>
          <section className="phead2 hi"><h1>Take the list from your computer</h1><p>Open <b>clavislock.app/my-apps</b> or the settings of the extension there and choose Your phone. It shows a code.</p></section>
          <div className="pcta"><button className="btn btn-ink" onClick={() => setScan(true)}>Scan the code</button></div>
          <form className="pform" onSubmit={e => { e.preventDefault(); setCode(codeOf(text)) }}>
            <label htmlFor="pc">Or paste it</label>
            <div><input id="pc" value={text} onChange={e => setText(e.target.value)} placeholder="The code from your computer" spellCheck={false} autoComplete="off" autoCapitalize="none" /><button className="btn btn-ink" disabled={!codeOf(text)}>Go on</button></div>
          </form>
        </>
      )}
      {scan && <Scanner hint="Point the camera at the code on your computer" onText={scanned} onClose={() => setScan(false)} />}
    </>
  )
}
