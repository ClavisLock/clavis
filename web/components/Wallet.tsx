'use client'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { short } from '@/lib/format'
import { start, subscribe, type Wallet, wallets, withoutWallet } from '@/lib/wallets'

interface State {
  address: string | null
  wallet: Wallet | null
  busy: boolean
  error: string
  connect(): void
  leave(): void
}
const Context = createContext<State | null>(null)
export const useWallet = () => useContext(Context)!
const KEY = 'clavis-wallet'
const none: Wallet[] = []

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const list = useSyncExternalStore(subscribe, wallets, () => none)
  const [on, setOn] = useState<{ wallet: Wallet; address: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [choose, setChoose] = useState(false)
  useEffect(start, [])

  const use = useCallback(async (wallet: Wallet, quiet = false) => {
    setChoose(false)
    if (!quiet) setBusy(true)
    setError('')
    try {
      setOn({ wallet, address: await wallet.connect(quiet) })
      localStorage.setItem(KEY, wallet.name)
    } catch (e) {
      if (!quiet) setError(e instanceof Error && e.message ? `Not connected. ${e.message}` : 'Not connected.')
    } finally {
      if (!quiet) setBusy(false)
    }
  }, [])

  // somebody who connected before is connected again without a question
  useEffect(() => {
    const last = localStorage.getItem(KEY)
    const w = last && !on ? list.find(x => x.name === last) : null
    if (!w) return
    const t = setTimeout(() => void use(w, true), 0)
    return () => clearTimeout(t)
  }, [list, on, use])
  useEffect(() => on?.wallet.onChange(address => setOn(o => (o && address ? { ...o, address } : null))), [on?.wallet])

  const value = useMemo<State>(
    () => ({
      address: on?.address ?? null, wallet: on?.wallet ?? null, busy, error,
      connect: () => (list.length === 0 ? withoutWallet() : list.length === 1 ? void use(list[0]!) : setChoose(true)),
      leave: () => {
        localStorage.removeItem(KEY)
        void on?.wallet.disconnect().catch(() => {})
        setOn(null)
      },
    }),
    [on, busy, error, list, use],
  )
  return (
    <Context value={value}>
      {children}
      {choose && (
        <div className="over" role="dialog" aria-modal="true" aria-label="Choose a wallet" onClick={e => e.target === e.currentTarget && setChoose(false)} onKeyDown={e => e.key === 'Escape' && setChoose(false)}>
          <div className="box">
            <h3>Choose a wallet</h3>
            <ul className="pick">
              {list.map((w, i) => (
                <li key={w.name}><button autoFocus={i === 0} onClick={() => void use(w)}>{w.icon ? <img src={w.icon} alt="" width={28} height={28} /> : <i />}<b>{w.name}</b></button></li>
              ))}
            </ul>
            <button className="tlink" onClick={() => setChoose(false)}>Close</button>
          </div>
        </div>
      )}
    </Context>
  )
}

export function ConnectButton({ className = 'btn btn-ink', text = 'Connect wallet' }: { className?: string; text?: string }) {
  const w = useWallet()
  return (
    <span className="conn">
      {w.address ? (
        <span className="chip"><i />{w.wallet?.name} <b className="mono">{short(w.address)}</b><button onClick={w.leave}>Disconnect</button></span>
      ) : (
        <button className={className} onClick={w.connect} disabled={w.busy}>{w.busy ? 'Waiting for your wallet' : text}</button>
      )}
      {w.error && <small className="err" role="alert">{w.error}</small>}
    </span>
  )
}
