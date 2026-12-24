'use client'
import { isAddress } from 'clavis-sdk'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

/** On the front page: an address in, the wallet check out. */
export function WalletAsk() {
  const router = useRouter()
  const [typed, setTyped] = useState('')
  const a = typed.trim()
  return (
    <form className="wask" data-r onSubmit={e => { e.preventDefault(); if (isAddress(a)) router.push(`/wallet#${a}`) }}>
      <div><h3>And the apps you use?</h3><p>Paste your address. Clavis lists every app your wallet used lately, and which ones changed. Free, nothing to sign.</p></div>
      <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="A Solana wallet address" aria-label="Wallet address" spellCheck={false} autoComplete="off" aria-invalid={a !== '' && !isAddress(a)} />
      <button className="btn btn-ink" disabled={!isAddress(a)}>Check it</button>
    </form>
  )
}
