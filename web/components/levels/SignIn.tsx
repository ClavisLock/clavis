'use client'
import Link from 'next/link'
import { useState } from 'react'
import { signIn, signOut, useHolder } from '@/lib/holder'
import { ConnectButton, useWallet } from '../Wallet'

/** Connect, sign a text, done. Says what the signature is for before the wallet opens. */
export function SignIn({ from, compact }: { from?: string; compact?: boolean }) {
  const w = useWallet()
  const holder = useHolder()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true)
    setError('')
    await signIn(w.wallet!, w.address!).catch(e => setError(e instanceof Error && e.message ? e.message : 'That did not work.'))
    setBusy(false)
  }
  if (holder.is === 'in')
    return (
      <div className="signin">
        <div className="cta"><Link className="btn btn-ink" href="/holder">Open your level</Link><button className="tlink" onClick={signOut}>Sign out</button></div>
      </div>
    )
  return (
    <div className="signin">
      <div className="cta">
        {w.address ? <><button className="btn btn-ink" disabled={busy} onClick={() => void go()}>{busy ? 'Waiting for your wallet' : 'Sign in as a holder'}</button><ConnectButton /></> : <ConnectButton />}
      </div>
      {error && <p className="err" role="alert">{error}</p>}
      {!compact && <p className="mut">{from ? `From ${from} $CLAVIS in the wallet. ` : ''}You sign a text that says what it is for. It moves nothing, and Clavis never asks you for a transaction.</p>}
    </div>
  )
}
