'use client'
import { type Approval, type AppStatus, type AppSummary, describeStatus, isAddress } from 'clavis-sdk'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { approveApp, exportApprovals, importApprovals, removeApproval, useApprovals, useApprovalsBroken } from '@/lib/approvals'
import { api, ownNode, setOwnNode } from '@/lib/client'
import { giveToExtension, useExtension } from '@/lib/extension'
import { plural, short } from '@/lib/format'
import { forgetScans, scan, type Scan } from '@/lib/scan'
import { type Checked, fine, useChecks } from '@/lib/status'
import { ApproveButtons, RuleButton } from './Approve'
import { AppName, Holder } from './bits'
import { ShareCode } from './phone/Share'
import { SearchBox } from './Search'
import { Ago } from './Time'
import { ConnectButton, useWallet } from './Wallet'

const WORD: Record<AppStatus['status'], string> = { same: 'Open', accepted: 'Open', changed: 'Shut', waiting: 'Shut', 'key-moved': 'Shut', expired: 'Shut', settings: 'Shut', closed: 'Shut' }

/** What the engine knows about these apps: names, key holders, last changes. The pages work without it. */
export function useSummaries(programs: string[]): Record<string, AppSummary> {
  const [known, set] = useState<Record<string, AppSummary>>({})
  const asked = useRef(new Map<string, number>())
  const key = programs.join(',')
  useEffect(() => {
    const load = () => {
      const t = Date.now()
      const open = key.split(',').filter(p => p && t - (asked.current.get(p) ?? 0) > 45_000)
      if (!open.length) return
      open.forEach(p => asked.current.set(p, t))
      api.apps(open).then(list => set(k => ({ ...k, ...Object.fromEntries(list.map(a => [a.program, a])) })), () => open.forEach(p => asked.current.delete(p)))
    }
    load()
    const t = setInterval(load, 60_000)
    return () => clearInterval(t)
  }, [key])
  return known
}

function LockRow({ approval: a, check, info }: { approval: Approval; check: Checked | undefined; info: AppSummary | undefined }) {
  const s = check?.status
  const shut = s && !fine(s)
  const name = a.name ?? info?.name ?? null
  return (
    <li className={`lrow${shut ? ' shut' : ''}`}>
      <span className={`gatebit ${!s ? '' : shut ? 'shut' : 'open'}`}><i /><b>{s ? WORD[s.status] : 'Checking'}</b></span>
      <div className="who">
        <AppName app={{ program: a.program, name, nameFrom: null }} />
        <p>{s ? describeStatus(s) : 'Asking Solana.'}{info?.openUploads && !shut ? <> <Link className="tlink" href={`/apps/${a.program}#uploads`}>New code waits with its key</Link></> : null}</p>
      </div>
      <div className="cell2"><span className="label">Can be changed by</span><Holder holder={info?.key ?? null} small /></div>
      <div className="cell2"><span className="label">Your rule</span><RuleButton approval={a} /></div>
      <div className="acts">
        {shut && s.status !== 'closed' && s.status !== 'expired' && <Link className="btn btn-line sm" href={s.status === 'key-moved' ? `/apps/${a.program}` : s.status === 'settings' ? `/apps/${a.program}#settings` : `/apps/${a.program}/compare?from=${a.slot}`}>What changed</Link>}
        {shut && s.status !== 'closed' && s.status !== 'waiting' && <ApproveButtons program={a.program} name={name} slot={check!.state.slot} again={a} onlySettings={s.status === 'settings'} small />}
        <button className="tlink quiet-l" onClick={() => removeApproval(a.program)}>Remove</button>
      </div>
    </li>
  )
}

export function AppRow({ program, info, slot, note }: { program: string; info: AppSummary | undefined; slot: number | null; note?: React.ReactNode }) {
  return (
    <li className="arow">
      <div className="who"><AppName app={{ program, name: info?.name ?? null, nameFrom: null }} />{note && <p>{note}</p>}</div>
      <div className="cell2"><span className="label">Can be changed by</span><Holder holder={info?.key ?? null} small /></div>
      <div className="cell2"><span className="label">Code last changed</span><b>{info?.deployedAt ? <Ago at={info.deployedAt} /> : 'Being read'}</b></div>
      <ApproveButtons program={program} name={info?.name ?? null} slot={slot} small />
    </li>
  )
}

export function MyApps({ popular }: { popular: AppSummary[] }) {
  const wallet = useWallet()
  const list = useApprovals()
  const broken = useApprovalsBroken()
  const { checks, error, again } = useChecks(list)
  const [typed, setTyped] = useState('')
  const [other, setOther] = useState<string | null>(null)
  const address = other ?? wallet.address
  const [found, setFound] = useState<{ of: string; scan: Scan } | null>(null)
  const [all, setAll] = useState<{ done: number; of: number; failed: string[] } | null>(null)

  useEffect(() => {
    if (!address) return
    const stop = new AbortController()
    void scan(address, s => setFound({ of: address, scan: s }), stop.signal)
    return () => stop.abort()
  }, [address])
  const now = address && found?.of === address ? found.scan : null
  const mine = useMemo(() => new Set((list ?? []).map(a => a.program)), [list])
  const open = useMemo(() => (now?.apps ?? []).filter(a => !mine.has(a.program)), [now, mine])
  const rest = popular.filter(a => !mine.has(a.program) && !open.some(o => o.program === a.program) && a.key?.kind !== 'nobody').slice(0, 12)
  const info = useSummaries([...(list ?? []).map(a => a.program), ...open.map(a => a.program)])
  const shut = (checks ?? []).filter(c => !fine(c.status))
  const sorted = useMemo(() => {
    const bad = new Set(shut.map(c => c.approval.program))
    return [...(list ?? [])].sort((a, b) => Number(bad.has(b.program)) - Number(bad.has(a.program)) || (a.name ?? a.program).localeCompare(b.name ?? b.program))
  }, [list, shut])

  const approveAll = useCallback(async () => {
    const todo = [...open]
    const failed: string[] = []
    setAll({ done: 0, of: todo.length, failed })
    let n = 0
    const one = async () => {
      for (let a = todo.shift(); a; a = todo.shift()) {
        const name = info[a.program]?.name ?? null
        await approveApp(a.program, { slot: now?.states[a.program]?.slot ?? null }, { name }).catch(() => failed.push(name ?? short(a.program)))
        setAll({ done: ++n, of: open.length, failed: [...failed] })
      }
    }
    await Promise.all([one(), one()])
  }, [open, info, now])

  return (
    <>
      <section className="band tight">
        <div className="wrap">
          <div className="door">
            <div>
              <h2 className="h2s">{list?.length ? (shut.length ? `${plural(shut.length, 'gate is', 'gates are')} shut` : checks ? 'Every gate is open' : 'Your lock') : 'Start with the apps you use'}</h2>
              <p className="lead">{list?.length ? (shut.length ? 'Something is no longer what you approved. Read it, then decide.' : 'Every app still runs the code you approved.') : 'Connect your wallet and Clavis lists the apps from your last transactions. It only reads your address. Nothing is signed.'}</p>
            </div>
            <div className="door-r">
              <ConnectButton />
              {!wallet.address && (
                <form onSubmit={e => { e.preventDefault(); if (isAddress(typed.trim())) setOther(typed.trim()) }}>
                  <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="or paste a wallet address" aria-label="Wallet address" spellCheck={false} aria-invalid={typed !== '' && !isAddress(typed.trim())} />
                  <button className="btn btn-line sm" disabled={!isAddress(typed.trim())}>Look</button>
                </form>
              )}
              {other && <small className="mut">Looking at <b className="mono">{short(other)}</b> <button className="tlink" onClick={() => { setOther(null); setTyped('') }}>Clear</button></small>}
            </div>
          </div>

          {broken && <div className="note wn wide"><b>Your list could not be read</b>Something else changed it. It is kept aside in this browser. Import your clavis.lock below, or approve your apps again.</div>}

          {!!list?.length && (
            <div className="panel">
              <div className="c-bar"><span>{plural(list.length, 'approved app')}</span>{error ? <span className="err">Solana did not answer. <button className="tlink" onClick={again}>Try again</button></span> : <span>Checked on Solana every minute</span>}</div>
              <ul>{sorted.map(a => <LockRow key={a.program} approval={a} check={checks?.find(c => c.approval === a)} info={info[a.program]} />)}</ul>
            </div>
          )}

          {address && (
            <div className="panel">
              <div className="c-bar">
                <span>{now?.apps.length ? `${plural(open.length, 'app')} used by ${short(address)}, not approved yet` : `Apps used by ${short(address)}`}</span>
                {now && !now.done && <span className="prog"><i style={{ width: `${now.total ? (now.read / now.total) * 100 : 8}%` }} />{now.total ? `${now.read} of ${now.total} transactions read` : 'Asking Solana'}</span>}
                {now?.done && !now.error && <span>From the last transactions{now.fixed.length ? `. ${plural(now.fixed.length, 'more app')} can never change` : ''}</span>}
              </div>
              {now?.error ? (
                <div className="quiet in"><b>{now.error}</b><p>You can still find an app by name below.</p></div>
              ) : open.length ? (
                <>
                  <ul>{open.map(a => <AppRow key={a.program} program={a.program} info={info[a.program]} slot={now!.states[a.program]?.slot ?? null} note={<>{a.direct ? `In ${plural(a.times, 'transaction')}` : `Reached through other apps, ${plural(a.times, 'time')}`}{a.last ? <>, last <Ago at={a.last} /></> : null}</>} />)}</ul>
                  <div className="allbar">
                    <button className="btn btn-ink" disabled={!!all && all.done < all.of} onClick={() => void approveAll()}>{all && all.done < all.of ? `Approving ${all.done + 1} of ${all.of}` : `Approve all ${open.length} as they are today`}</button>
                    <p>{all?.failed.length ? `Not approved, try these again: ${all.failed.join(', ')}` : 'Each one is read from two Solana nodes. You can change the rules later.'}</p>
                  </div>
                </>
              ) : now?.done ? (
                <div className="quiet in"><b>{now.apps.length ? 'You have approved every app this wallet used lately.' : 'No apps found in the last transactions of this wallet.'}</b><p>{now.apps.length ? 'New ones show up here after you use them.' : 'Pick the apps you plan to use below.'}</p></div>
              ) : (
                <ul className="ghost" aria-label="Reading transactions">{[0, 1, 2, 3].map(i => <li key={i}><i /><i /><i /></li>)}</ul>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="band paper tight">
        <div className="wrap">
          <div className="split-h"><h2 className="h2s">Find an app</h2><SearchBox /></div>
          {rest.length > 0 && (
            <div className="panel">
              <div className="c-bar"><span>Most used on Solana right now</span><Link href="/apps">All apps</Link></div>
              <ul>{rest.map(a => <AppRow key={a.program} program={a.program} info={a} slot={a.slot} note={a.openUploads ? 'New code waits with its key, not live yet' : undefined} />)}</ul>
            </div>
          )}
        </div>
      </section>
      <Keep list={list} />
    </>
  )
}

function Keep({ list }: { list: Approval[] | null }) {
  const ext = useExtension()
  const [said, say] = useState('')
  const [node, setNode] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const download = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([exportApprovals()], { type: 'application/json' }))
    a.download = 'clavis.lock'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  return (
    <section className="band tight">
      <div className="wrap">
        <h2 className="h2s">Yours to keep</h2>
        <div className="three four">
          <article id="phone">
            <h3>Your phone</h3>
            <ShareCode />
          </article>
          <article>
            <h3>Lock file</h3>
            <p>Your approvals are kept in this browser, not on a server. Take them with you as clavis.lock. The command line, the SDK and AI agents read the same file.</p>
            <div className="cta">
              <button className="btn btn-line sm" disabled={!list?.length} onClick={download}>Download</button>
              <button className="btn btn-line sm" onClick={() => file.current?.click()}>Import</button>
              <input ref={file} type="file" accept=".lock,.json,application/json" hidden onChange={async e => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                try {
                  say(`${plural(importApprovals(await f.text()), 'approval')} taken from the file.`)
                } catch (x) {
                  say(`Nothing was imported. ${x instanceof Error ? x.message : ''}.`)
                }
              }} />
            </div>
            {said && <small className="mut" role="status">{said}</small>}
          </article>
          <article>
            <h3>Browser extension</h3>
            <p>{ext ? 'The extension is installed. Hand it your approvals and it locks transactions on every site you use.' : 'The extension adds the lock on every site you use, before your wallet shows the transaction.'}</p>
            <div className="cta">{ext ? <button className="btn btn-line sm" disabled={!list?.length} onClick={() => giveToExtension(exportApprovals())}>Use these approvals</button> : <Link className="btn btn-line sm" href="/extension">Add to browser</Link>}</div>
          </article>
          <article>
            <h3>Your own Solana node</h3>
            <p>Public nodes are used when you name none. With your own, this page asks it first and compares with a public one when you approve.</p>
            <form className="cta" onSubmit={e => {
              e.preventDefault()
              const v = (node ?? '').trim()
              if (v && !/^https:\/\/[^\s]+$/.test(v)) return say('A node address starts with https.')
              setOwnNode(v)
              forgetScans()
              location.reload()
            }}>
              <input defaultValue="" ref={el => { if (el && node === null && ownNode()) el.value = ownNode() }} onChange={e => setNode(e.target.value)} placeholder="https://" aria-label="Address of your Solana node" spellCheck={false} />
              <button className="btn btn-line sm">Save</button>
            </form>
          </article>
        </div>
      </div>
    </section>
  )
}
