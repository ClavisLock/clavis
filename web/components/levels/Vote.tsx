'use client'
import Link from 'next/link'
import { useState } from 'react'
import { change, useHolder } from '@/lib/holder'
import { AppName } from '../bits'
import { Pick } from './Pick'
import { SignIn } from './SignIn'

export function useSave() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<{ at: string; text: string } | null>(null)
  const save = async (at: string, f: () => Promise<unknown>) => {
    setBusy(at)
    setError(null)
    const ok = await f().then(() => true, e => { setError({ at, text: e instanceof Error ? e.message : 'That did not work.' }); return false })
    setBusy('')
    return ok
  }
  return { busy, save, problem: (at: string) => (error?.at === at ? <p className="err" role="alert">{error.text}</p> : null) }
}

export function Vote() {
  const { home, is } = useHolder()
  const { busy, save, problem } = useSave()
  if (is !== 'in' || !home) return <div className="panel in"><h3>Your vote</h3><p>Every level has one. It stays until you change it, and it is counted with what your wallet holds at that moment.</p><SignIn compact /></div>
  if (!home.level) return <div className="panel in"><h3>Your vote</h3><p>Your wallet holds less than the first level right now, so your vote rests. It counts again by itself when you are back.</p><Link className="tlink" href="/token">The four levels</Link></div>
  return (
    <div className="panel in votebox">
      <h3>Your vote</h3>
      {home.vote ? <div className="picked"><AppName app={home.vote.app} /><button className="tlink quiet-l" disabled={!!busy} onClick={() => void save('vote', () => change('/v1/holder/vote', 'PUT', { program: null }))}>Take it back</button></div> : <p>Which app should Clavis read first?</p>}
      <Pick text={home.vote ? 'Choose another app' : 'Find an app'} busy={!!busy} onPick={program => void save('vote', () => change('/v1/holder/vote', 'PUT', { program }))} />
      <small className="mut">{home.vote ? `Counts ${home.vote.weight === 1 ? 'once' : `${home.vote.weight} times`} with your level. It stays until you change it.` : 'It stays until you change it.'}</small>
      {problem('vote')}
    </div>
  )
}
