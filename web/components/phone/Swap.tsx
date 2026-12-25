'use client'
import { type Approval, Clavis } from 'clavis-sdk'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApprovals } from '@/lib/approvals'
import { api, nodes, rpc } from '@/lib/client'
import { short } from '@/lib/format'
import { setWallet, useAddress } from '@/lib/phone'
import { findTokens, fromUnits, type Plan, planSwap, SOL, type Token, toUnits, USDC } from '@/lib/swap'
import { lockLink, type Offer, pack, readLink, readOffer, type Task, WALLETS } from '@/lib/task'
import { ApproveButtons } from '../Approve'
import { useSummaries } from '../MyApps'
import { Scanner } from './Code'
import { Bar } from './Frame'
import { DownIcon, ScanIcon } from './icons'

/** Stands in while no address is known. Nobody can sign for it, and nothing for it is ever sent. */
const NOBODY = '1nc1nerator11111111111111111111111111111111'
export const lockWith = (list: Approval[]) => new Clavis({ api, node: nodes(), store: { read: () => list, write: () => {} } })
type Outcome = Plan['outcome'] | Awaited<ReturnType<typeof lockLink>>['outcome']

/** The apps a transaction runs, each with its gate. Those that are missing can be approved right here. */
export function Through({ outcome, names, approve = true }: { outcome: Outcome; names: Record<string, string | null>; approve?: boolean }) {
  const apps = (outcome.report?.apps ?? []).filter(a => a.approval || outcome.report!.unapproved.includes(a.program))
  if (!apps.length) return null
  return (
    <ul className="plist through">
      {apps.map(a => {
        const shut = outcome.report!.stopped.some(s => s.program === a.program)
        const name = a.approval?.name ?? names[a.program] ?? null
        return (
          <li key={a.program} className={shut ? 'shut' : ''}>
            <div className="prow">
              <span className={`gatebit ${shut ? 'shut' : a.approval ? 'open' : ''}`}><i /></span>
              <span className="who"><b className={name ? '' : 'mono'}>{name ?? short(a.program)}</b><small>{shut ? 'Not what you approved any more' : a.approval ? 'The code you approved' : 'Not approved yet'}</small></span>
              {!approve ? null : shut ? <Link className="pgo" href={`/app/apps/${a.program}`}>Read</Link> : !a.approval && <ApproveButtons program={a.program} name={name} slot={null} small />}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** Hands the task to the wallet. Only what was approved for these apps goes along. */
function OpenWallet({ task, approvals }: { task: Task; approvals: Approval[] }) {
  const [text, set] = useState('')
  const key = JSON.stringify(task, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) + approvals.map(a => a.program + a.approvedAt).join()
  useEffect(() => {
    let here = true
    void pack({ task, approvals }).then(t => here && set(t))
    return () => {
      here = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const url = text ? `${location.origin}/app/wallet#${text}` : ''
  return (
    <div className="popen">
      <p className="label">Sign in your wallet</p>
      <div>{WALLETS.map(([name, to], i) => <a key={name} className={`btn ${i ? 'btn-line' : 'btn-ink'}`} aria-disabled={!url} href={url ? to(url) : undefined} rel="noreferrer">{name}</a>)}</div>
    </div>
  )
}

function Pick({ title, onPick, onClose }: { title: string; onPick: (t: Token) => void; onClose: () => void }) {
  const [text, set] = useState('')
  const [hits, setHits] = useState<{ of: string; list: Token[]; error?: string } | null>(null)
  const q = text.trim()
  useEffect(() => {
    if (q.length < 2) return
    const t = setTimeout(() => void findTokens(q).then(list => setHits({ of: q, list }), e => setHits({ of: q, list: [], error: e instanceof Error ? e.message : '' })), 300)
    return () => clearTimeout(t)
  }, [q])
  const list = q.length < 2 ? [SOL, USDC] : hits?.of === q ? hits.list : null
  return (
    <div className="ppick" role="dialog" aria-modal="true" aria-label={title}>
      <Bar title={title} right={<button className="tlink" onClick={onClose}>Close</button>} />
      <input autoFocus value={text} onChange={e => set(e.target.value)} placeholder="Name or address of a token" aria-label="Find a token" spellCheck={false} autoComplete="off" autoCapitalize="none" />
      {!list ? <p className="pfoot">Looking</p> : !list.length ? <p className="pfoot">{hits?.error || 'No token found. Try its address.'}</p> : (
        <ul className="plist">{list.map(t => <li key={t.mint}><button className="prow" onClick={() => onPick(t)}><span className="who"><b>{t.symbol}</b><small>{t.name} <span className="mono">{short(t.mint)}</span></small></span><span className={`tag${t.known ? '' : ' w'}`}>{t.known ? 'Known' : 'Check the address'}</span></button></li>)}</ul>
      )}
    </div>
  )
}

function useBalance(address: string | null, t: Token): bigint | null {
  const key = address ? `${address}:${t.mint}` : ''
  const [got, set] = useState<{ key: string; value: bigint } | null>(null)
  useEffect(() => {
    if (!address) return
    let here = true
    const ask = async () => {
      if (t.mint === SOL.mint) return BigInt((await rpc().call<{ value: number }>('getBalance', [address])).value)
      const r = await rpc().call<{ value: any[] }>('getTokenAccountsByOwner', [address, { mint: t.mint }, { encoding: 'jsonParsed' }])
      return r.value.reduce((n: bigint, a) => n + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n)
    }
    ask().then(value => here && set({ key, value }), () => {})
    return () => {
      here = false
    }
  }, [key, address, t.mint])
  return got?.key === key ? got.value : null
}

const SLIP = [50, 100, 300]
export function Swap() {
  const list = useApprovals()
  const address = useAddress()
  const [from, setFrom] = useState(SOL)
  const [to, setTo] = useState(USDC)
  const [text, setText] = useState('')
  const [slip, setSlip] = useState(100)
  const [pick, setPick] = useState<'from' | 'to' | null>(null)
  const [scan, setScan] = useState(false)
  const [link, setLink] = useState<string | null>(null)
  const [plan, setPlan] = useState<{ key: string; plan?: Plan; error?: string } | null>(null)
  const amount = toUnits(text, from.decimals)
  const have = useBalance(address, from)
  const key = list && amount && amount > 0n && from.mint !== to.mint ? [from.mint, to.mint, amount, slip, ...list.map(a => a.program + a.approvedAt + a.codeHash)].join() : ''
  const order = useRef(0)
  useEffect(() => {
    if (!key || !list) return
    const n = ++order.current
    const t = setTimeout(() => {
      planSwap(lockWith(list), { from: from.mint, to: to.mint, amount: amount!, slippageBps: slip }, address ?? NOBODY, list).then(
        p => n === order.current && setPlan({ key, plan: p }),
        e => n === order.current && setPlan({ key, error: e instanceof Error ? e.message : 'That did not work.' }),
      )
    }, 500)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, address])
  // a scanned payment link can arrive from the other scanner
  useEffect(() => {
    const t = setTimeout(() => {
      const url = location.hash ? readLink(decodeURIComponent(location.hash.slice(1))) : null
      if (url) {
        setLink(url)
        history.replaceState(history.state, '', location.pathname)
      }
    }, 0)
    return () => clearTimeout(t)
  }, [])
  const now = plan?.key === key ? plan : null
  const p = now?.plan
  const info = useSummaries(p && !p.ok ? (p.outcome.report.unapproved ?? []) : [])
  const names = Object.fromEntries(Object.values(info).map(a => [a.program, a.name]))
  const turn = () => {
    setFrom(to)
    setTo(from)
    setText(p ? fromUnits(p.quote.outAmount, to.decimals).replace(/,/g, '') : '')
  }
  if (link) return <Offered url={link} close={() => setLink(null)} />
  return (
    <>
      <Bar right={<button className="pico" onClick={() => setScan(true)} aria-label="Scan a payment code"><ScanIcon /></button>} />
      <section className="phead2 hi"><h1>Swap with the lock on</h1><p>Only through apps you approved. If one of them changes before it lands, nothing moves.</p></section>
      <div className="pswap">
        <div className="leg">
          <label htmlFor="pa">You pay</label>
          <input id="pa" inputMode="decimal" value={text} onChange={e => /^[\d.,]{0,24}$/.test(e.target.value) && setText(e.target.value)} placeholder="0" autoComplete="off" />
          <button onClick={() => setPick('from')}>{from.symbol}</button>
          {have !== null && <small>You have {fromUnits(have, from.decimals)}</small>}
        </div>
        <button className="turn" onClick={turn} aria-label="Turn around"><DownIcon /></button>
        <div className="leg">
          <span className="lab">You get about</span>
          <output>{p ? fromUnits(p.quote.outAmount, to.decimals) : key && !now ? 'asking' : '0'}</output>
          <button onClick={() => setPick('to')}>{to.symbol}</button>
          {p && <small>At least {fromUnits(p.quote.otherAmountThreshold, to.decimals)}</small>}
        </div>
      </div>
      <div className="pslip"><span>Price may move by</span>{SLIP.map(s => <button key={s} aria-pressed={slip === s} onClick={() => setSlip(s)}>{s / 100}%</button>)}</div>
      {text && amount === null && <p className="err pfoot">That is not an amount of {from.symbol}.</p>}
      {now?.error && <p className="err pfoot" role="alert">{now.error}</p>}
      {p && (
        <section className="psec">
          <h2>{p.ok ? 'Every gate on the way is open' : p.outcome.code === 'changed' ? 'A gate on the way is shut' : 'Approve the way first'}</h2>
          <p>{p.ok ? `The lock fits. ${p.outcome.locked.length === 1 ? 'One app is' : `${p.outcome.locked.length} apps are`} checked inside your transaction.` : p.outcome.code === 'changed' ? 'Read what changed before you go on.' : 'This swap runs through apps that are not on your list yet.'}</p>
          <Through outcome={p.outcome} names={names} />
          {Math.abs(Number(p.quote.priceImpactPct)) >= 0.02 && <p className="err">This amount moves the price by {(Math.abs(Number(p.quote.priceImpactPct)) * 100).toFixed(1)}%.</p>}
        </section>
      )}
      {p?.ok && <OpenWallet task={{ kind: 'swap', from: from.mint, to: to.mint, amount: amount!, slippageBps: slip }} approvals={(list ?? []).filter(a => p.outcome.locked.includes(a.program))} />}
      <p className="pfoot">Routes come from Jupiter. Clavis takes no fee and never holds your tokens. A lock says which code runs, not whether a token is worth anything.{address && <> Looking up <span className="mono">{short(address)}</span>. <button className="tlink" onClick={() => setWallet(null)}>Forget it</button></>}</p>
      {pick && <Pick title={pick === 'from' ? 'You pay' : 'You get'} onClose={() => setPick(null)} onPick={t => { if (pick === 'from') { if (t.mint === to.mint) setTo(from); setFrom(t) } else { if (t.mint === from.mint) setFrom(to); setTo(t) } setPick(null) }} />}
      {scan && <Scanner hint="Point the camera at a Solana payment code" onText={t => { const url = readLink(t); if (url) { setLink(url); setScan(false) } return !!url }} onClose={() => setScan(false)} />}
    </>
  )
}

/** A payment or action link that somebody scanned. */
function Offered({ url, close }: { url: string; close: () => void }) {
  const list = useApprovals()
  const address = useAddress()
  const [offer, setOffer] = useState<Offer | string | null>(null)
  const [choice, choose] = useState<string | null>(null)
  const [got, setGot] = useState<{ key: string; r?: Awaited<ReturnType<typeof lockLink>>; error?: string } | null>(null)
  useEffect(() => {
    let here = true
    readOffer(url).then(o => { if (here) { setOffer(o); if (o.choices.length === 1) choose(o.choices[0]!.url) } }, e => here && setOffer(e instanceof Error ? e.message : 'This link does not answer.'))
    return () => {
      here = false
    }
  }, [url])
  const key = choice && list ? [choice, address, ...list.map(a => a.program + a.approvedAt)].join() : ''
  useEffect(() => {
    if (!key) return
    let here = true
    lockLink(lockWith(list!), choice!, address ?? NOBODY).then(r => here && setGot({ key, r }), e => here && setGot({ key, error: e instanceof Error ? e.message : 'That did not work.' }))
    return () => {
      here = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const now = got?.key === key ? got : null
  const info = useSummaries(now?.r?.outcome.report?.unapproved ?? [])
  const names = useMemo(() => Object.fromEntries(Object.values(info).map(a => [a.program, a.name])), [info])
  const o = now?.r?.outcome
  return (
    <>
      <Bar title="Payment link" right={<button className="tlink" onClick={close}>Close</button>} />
      {offer === null ? <section className="phead2 hi"><h1>One moment</h1><p>{new URL(url).host} is being asked.</p></section> : typeof offer === 'string' ? <section className="phead2 hi"><h1>This link does not work</h1><p>{offer}</p></section> : (
        <>
          <section className="phead2 hi"><p className="label">{offer.host}</p><h1>{offer.title}</h1><p>{offer.text}</p></section>
          {offer.choices.length > 1 && <div className="pslip many">{offer.choices.map(c => <button key={c.url} aria-pressed={choice === c.url} onClick={() => choose(c.url)}>{c.label}</button>)}</div>}
          {!offer.choices.length && <p className="pfoot">It wants something typed in. Open it on its own site.</p>}
          {choice && !now && <p className="pfoot">The transaction is being read.</p>}
          {now?.error && <p className="err pfoot">{now.error}{!address && ' It may need your wallet address, which you can set on the first screen.'}</p>}
          {o && <section className="psec"><h2>{o.ok ? 'Every gate on the way is open' : o.code === 'changed' ? 'A gate on the way is shut' : o.code === 'not-approved' ? 'Approve the way first' : 'The lock does not fit'}</h2>{!o.ok && o.code !== 'not-approved' && <p>{o.message}</p>}<Through outcome={o} names={names} /></section>}
          {o?.ok && <OpenWallet task={{ kind: 'link', url: choice! }} approvals={(list ?? []).filter(a => o.locked.includes(a.program))} />}
        </>
      )}
    </>
  )
}
