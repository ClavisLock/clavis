'use client'
import { type Approval, toBase64 } from 'clavis-sdk'
import { useCallback, useEffect, useRef, useState } from 'react'
import { rpc } from '@/lib/client'
import { ago, short } from '@/lib/format'
import { fromUnits, type Plan, planSwap, type Token, tokenOf } from '@/lib/swap'
import { type Handed, lockLink, unpack } from '@/lib/task'
import { useWallet } from '../Wallet'
import { Bar, Door } from './Frame'
import { lockWith, Through } from './Swap'

type Ready = { outcome: Plan['outcome'] | Awaited<ReturnType<typeof lockLink>>['outcome']; transaction: Uint8Array | null; quote?: Plan['quote']; warn: string; at: number }
type End = { ok: true; signature: string } | { ok: false; title: string; text: string; signature?: string }
/** A route and its price are only good for a moment. */
const FRESH = 40_000

/** The last step, inside the browser of the wallet. The transaction is made here, locked here and only then shown to be signed. */
export function InWallet() {
  const wallet = useWallet()
  const [job, setJob] = useState<Handed | string | null>(null)
  const [tokens, setTokens] = useState<{ from: Token; to: Token } | null>(null)
  const [ready, setReady] = useState<Ready | null>(null)
  const [error, setError] = useState('')
  const [step, setStep] = useState<'' | 'making' | 'signing' | 'landing'>('')
  const [end, setEnd] = useState<End | null>(null)
  const order = useRef(0)
  useEffect(() => {
    const t = setTimeout(() => void unpack(location.hash.slice(1)).then(j => {
      setJob(j)
      if (j.task.kind === 'swap') void Promise.all([tokenOf(j.task.from), tokenOf(j.task.to)]).then(([from, to]) => setTokens({ from, to }), e => setError(e.message))
    }, e => setJob(e.message)), 0)
    return () => clearTimeout(t)
  }, [])

  const make = useCallback(async (): Promise<Ready | null> => {
    if (!job || typeof job === 'string' || !wallet.address) return null
    const n = ++order.current
    setStep('making')
    setError('')
    try {
      const clavis = lockWith(job.approvals)
      const r = job.task.kind === 'swap' ? await planSwap(clavis, job.task, wallet.address, job.approvals).then(p => ({ outcome: p.outcome, transaction: p.ok ? p.transaction : null, quote: p.quote })) : await lockLink(clavis, job.task.url, wallet.address).then(x => ({ outcome: x.outcome, transaction: x.outcome.ok ? x.transaction : null }))
      let warn = ''
      if (r.transaction) {
        const sim = await rpc().call<{ value: { err: unknown; logs?: string[] } }>('simulateTransaction', [toBase64(r.transaction), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }]).catch(() => null)
        if (sim?.value.err) warn = (await clavis.whyStopped(sim.value.err, r.transaction))?.message ?? (/insufficient/i.test((sim.value.logs ?? []).join(' ')) || JSON.stringify(sim.value.err).includes('"Custom":1}') ? 'This wallet does not have enough for it, or not enough SOL for the network fee.' : 'Solana says that it would fail right now.')
      }
      if (n !== order.current) return null
      const full: Ready = { ...r, warn, at: Date.now() }
      setReady(full)
      return full
    } catch (e) {
      if (n === order.current) setError(e instanceof Error ? e.message : 'That did not work.')
      return null
    } finally {
      if (n === order.current) setStep('')
    }
  }, [job, wallet.address])
  useEffect(() => {
    const t = setTimeout(() => void make(), 0)
    return () => clearTimeout(t)
  }, [make])

  const sign = async () => {
    let r = ready
    if (!r || Date.now() - r.at > FRESH) r = await make()
    if (!r?.transaction || r.warn || !wallet.wallet || typeof job !== 'object' || !job) return
    setStep('signing')
    let signature: string
    try {
      signature = await wallet.wallet.send(r.transaction)
    } catch (e) {
      setStep('')
      return setError(e instanceof Error && e.message ? `Not sent. ${e.message}` : 'Not sent.')
    }
    setStep('landing')
    for (let i = 0; i < 45; i++) {
      await new Promise(done => setTimeout(done, 1500))
      const s = (await rpc().call<{ value: ({ err: unknown; confirmationStatus: string } | null)[] }>('getSignatureStatuses', [[signature]]).catch(() => null))?.value[0]
      if (s?.err) {
        const why = await lockWith(job.approvals).whyStopped(s.err, r.transaction).catch(() => null)
        setStep('')
        return setEnd(why ? { ok: false, title: 'The gate stayed shut', text: `${why.message} Nothing moved except the network fee.`, signature } : { ok: false, title: 'It did not go through', text: 'Solana refused it. The apps in it are the ones you approved, so it was not the lock. The price may have moved.', signature })
      }
      if (s && s.confirmationStatus !== 'processed') {
        setStep('')
        return setEnd({ ok: true, signature })
      }
    }
    setStep('')
    setEnd({ ok: false, title: 'No answer yet', text: 'Solana has not confirmed it. Look at it before you try again.', signature })
  }

  if (typeof job === 'string') return <><Bar /><section className="phead2 hi"><h1>Nothing to sign here</h1><p>{job}</p></section></>
  if (!job) return <Bar />
  const t = job.task
  const o = ready?.outcome
  const see = (signature: string) => <a className="tlink" href={`https://explorer.solana.com/tx/${signature}`} rel="noreferrer">See it on Solana</a>
  return (
    <>
      <Bar right={wallet.address ? <span className="mono">{short(wallet.address)}</span> : null} />
      <Door small open={end ? end.ok : !!o?.ok && !ready?.warn} {...(end && !end.ok ? { bar: 'Stopped' } : o && !o.ok ? { bar: 'Shut' } : {})} />
      {end ? (
        <section className="phead2"><h1>{end.ok ? 'Done, with the lock on' : end.title}</h1><p>{end.ok ? 'Every app in it ran the code you approved.' : end.text}</p>{end.signature && <p>{see(end.signature)}</p>}<p>You can go back to Clavis now.</p></section>
      ) : (
        <>
          <section className="phead2">
            <h1>{t.kind === 'link' ? `Sign for ${new URL(t.url).host}` : tokens ? `Swap ${fromUnits(t.amount, tokens.from.decimals)} ${tokens.from.symbol}` : 'Swap'}</h1>
            <p>{t.kind === 'link' ? 'Look at the amount in the window of your wallet.' : tokens && ready?.quote ? `For about ${fromUnits(ready.quote.outAmount, tokens.to.decimals)} ${tokens.to.symbol}, at least ${fromUnits(ready.quote.otherAmountThreshold, tokens.to.decimals)}` : tokens ? `For ${tokens.to.symbol}` : ''}</p>
          </section>
          {t.kind === 'swap' && tokens && (!tokens.from.known || !tokens.to.known) && <p className="pfoot">Check the address of {tokens.to.known ? tokens.from.symbol : tokens.to.symbol}. <span className="mono">{short(tokens.to.known ? tokens.from.mint : tokens.to.mint)}</span></p>}
          <section className="psec">
            <h2>{o?.ok ? 'The lock is in' : o ? 'It cannot be signed like this' : 'What you approved'}</h2>
            {o ? <>{!o.ok && <p>{o.code === 'not-approved' ? 'The way changed and now runs through an app you have not approved. Go back to Clavis and approve it there.' : o.message}</p>}<Through outcome={o} names={{}} approve={false} /></> : <Given list={job.approvals} />}
          </section>
          {(error || ready?.warn) && <p className="err pfoot" role="alert">{error || ready?.warn}</p>}
          {wallet.error && <p className="err pfoot" role="alert">{wallet.error}</p>}
          <div className="pact">
            {!wallet.address ? <button className="btn btn-ink" disabled={wallet.busy} onClick={wallet.connect}>{wallet.busy ? 'Waiting for your wallet' : 'Connect wallet'}</button>
              : o?.ok && !ready?.warn ? <button className="btn btn-ink" disabled={!!step} onClick={() => void sign()}>{step === 'signing' ? 'Look at your wallet' : step === 'landing' ? 'On its way' : step === 'making' ? 'Putting the lock in' : 'Sign with the lock on'}</button>
              : <button className="btn btn-line" disabled={!!step} onClick={() => void make()}>{step === 'making' ? 'Putting the lock in' : 'Try again'}</button>}
          </div>
        </>
      )}
    </>
  )
}
const Given = ({ list }: { list: Approval[] }) => (
  <ul className="plist through">{list.map(a => <li key={a.program}><div className="prow"><span className="gatebit open"><i /></span><span className="who"><b className={a.name ? '' : 'mono'}>{a.name ?? short(a.program)}</b><small>Approved {ago(a.approvedAt)}, code {short(a.codeHash)}</small></span></div></li>)}</ul>
)
