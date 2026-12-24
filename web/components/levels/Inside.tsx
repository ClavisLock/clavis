'use client'
import type { HolderHome } from 'clavis-sdk'
import { cap } from '@/lib/format'
import { readHome, useHolder } from '@/lib/holder'
import { SignIn } from './SignIn'

/** Shows what is inside for a holder who is signed in, and the public part to everybody else. */
export function Inside({ what, from, children, out }: { what: string; from: string; out: React.ReactNode; children(home: HolderHome): React.ReactNode }) {
  const { is, home, error } = useHolder()
  if (is === 'in' && home) return <>{children(home)}</>
  if (is === 'in')
    return (
      <section className="band tight"><div className="wrap">
        {error ? <div className="quiet"><b>{cap(what)} cannot be shown right now.</b><p>{error} Your level and your settings are kept.</p><button className="btn btn-line sm" onClick={() => void readHome()}>Try again</button></div> : <div className="panel"><ul className="ghost" aria-label="Reading your level">{[0, 1, 2, 3].map(i => <li key={i}><i /><i /><i /></li>)}</ul></div>}
      </div></section>
    )
  return (
    <>
      <section className="band tight in-out"><div className="wrap"><div className="door"><div><h2 className="h2s">Sign in with your wallet</h2><p className="lead">You sign a text that says what it is for. It moves nothing, and Clavis never asks you for a transaction.</p></div><div className="door-r"><SignIn compact /><small className="mut">From {from} $CLAVIS</small></div></div>{out}</div></section>
    </>
  )
}
/** A part that comes with a higher level. */
export function Locked({ title, text, level, amount }: { title: string; text: string; level: string; amount?: string }) {
  return <div className="panel in locked"><span className="label">Comes with {level}{amount ? `, from ${amount} $CLAVIS` : ''}</span><h3>{title}</h3><p>{text}</p></div>
}
