'use client'
import { useState } from 'react'
import { API } from '@/lib/config'
import { number } from '@/lib/format'
import { Copy } from './Copy'
import { ConnectButton, useWallet } from './Wallet'

/** Only on the page when the host has set a token and an amount. */
export function HolderSignIn({ amount }: { amount: string }) {
  const w = useWallet()
  const [pass, setPass] = useState<{ pass: string; until: number } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    setError('')
    try {
      const at = Math.floor(Date.now() / 1000)
      const signature = await w.wallet!.signText(`Clavis holder check\nWallet: ${w.address}\nTime: ${at}\nThis signs in for one day. It moves nothing.`)
      const res = await fetch(`${API}/v1/holder`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: w.address, at, signature }) })
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error?.message ?? 'That did not work.')
      setPass(body)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work.')
    }
    setBusy(false)
  }
  return (
    <div className="half docs-top">
      <div>
        <h2 className="h2s">More room for holders</h2>
        <p className="lead">With {number(Number(amount))} $CLAVIS or more you can ask the API ten times as often, and the apps you look up are read first. Sign a text with your wallet. It moves nothing.</p>
        <div className="cta">{w.address ? <button className="btn btn-ink" disabled={busy} onClick={() => void go()}>{busy ? 'Waiting for your wallet' : 'Sign in as a holder'}</button> : <ConnectButton />}</div>
        {error && <p className="err" role="alert">{error}</p>}
      </div>
      {pass && <div><p>Send this header with your requests. It works for one day.</p><div className="snip"><pre>x-clavis-holder: {pass.pass}</pre><Copy text={`x-clavis-holder: ${pass.pass}`} /></div></div>}
    </div>
  )
}
