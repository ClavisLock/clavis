'use client'
import { useEffect, useState } from 'react'
import { API } from '@/lib/config'
import { number } from '@/lib/format'
import { holderPass, keepPass, type Pass } from '@/lib/holder'
import { Copy } from './Copy'
import { ConnectButton, useWallet } from './Wallet'

/** Only on the page when the host has set a token and an amount. */
export function HolderSignIn({ amount }: { amount: string }) {
  const w = useWallet()
  const [pass, setPass] = useState<Pass | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setPass(holderPass()), 0)
    return () => clearTimeout(t)
  }, [])
  const go = async () => {
    setBusy(true)
    setError('')
    try {
      const at = Math.floor(Date.now() / 1000)
      const signature = await w.wallet!.signText(`Clavis holder check\nWallet: ${w.address}\nTime: ${at}\nThis signs in for one day. It moves nothing.`)
      const res = await fetch(`${API}/v1/holder`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: w.address, at, signature }) })
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error?.message ?? 'That did not work.')
      keepPass(body)
      setPass(body)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.')
    }
    setBusy(false)
  }
  const leave = () => {
    keepPass(null)
    setPass(null)
  }
  return (
    <div className="half holders">
      <div>
        <h2 className="h2s">Holders go first</h2>
        <p className="lead">Hold {number(Number(amount))} $CLAVIS or more and sign in with your wallet. You sign a text, and it moves nothing.</p>
        {pass ? (
          <div className="cta"><span className="signed"><i />Signed in as a holder, for one day</span><button className="tlink" onClick={leave}>Sign out</button></div>
        ) : (
          <div className="cta">{w.address ? <button className="btn btn-ink" disabled={busy} onClick={() => void go()}>{busy ? 'Waiting for your wallet' : 'Sign in as a holder'}</button> : <ConnectButton />}</div>
        )}
        {error && <p className="err" role="alert">{error}</p>}
      </div>
      <ul className="perks">
        <li><b>Your apps are read first</b><p>Open an app Clavis is still reading, and it moves to the front of the line.</p></li>
        <li>
          <b>Ten times the API</b>
          <p>{pass ? 'Send this header with your requests.' : 'More room for the bots, apps and agents you build on Clavis.'}</p>
          {pass && <div className="snip"><pre>x-clavis-holder: {pass.pass}</pre><Copy text={`x-clavis-holder: ${pass.pass}`} /></div>}
        </li>
      </ul>
    </div>
  )
}
