'use client'
import { type Approval, ApiError, compareLockFiles, isAddress, newTeam, nextRevision, type TeamBody, teamMessage, type TeamRevision, verifyTeam } from 'clavis-sdk'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { followTeam, forgetTeam, teams, useApprovals, useTeams } from '@/lib/approvals'
import { api } from '@/lib/client'
import { giveTeam, useExtension } from '@/lib/extension'
import { plural, short } from '@/lib/format'
import { fine, useChecks } from '@/lib/status'
import { ruleText } from './Approve'
import { AppName } from './bits'
import { Copy } from './Copy'
import { Ago } from './Time'
import { ConnectButton, useWallet } from './Wallet'

const why = (e: unknown) => (e instanceof Error ? e.message.charAt(0).toUpperCase() + e.message.slice(1) : 'That did not work.')

/** Wallet addresses, one per line or with commas. */
function readMembers(text: string): { list: string[]; bad: string[] } {
  const all = [...new Set(text.split(/[\s,;]+/).filter(Boolean))]
  return { list: all.filter(isAddress), bad: all.filter(a => !isAddress(a)) }
}

export function TeamStart() {
  const wallet = useWallet()
  const router = useRouter()
  const mine = useApprovals()
  const followed = useTeams()
  const [name, setName] = useState('')
  const [members, setMembers] = useState('')
  const [take, setTake] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const read = readMembers(members)
  const everyone = wallet.address ? [...new Set([wallet.address, ...read.list])] : read.list
  const make = async () => {
    setBusy(true)
    setError('')
    try {
      const body = newTeam({ name, members: everyone, approvals: take ? (mine ?? []) : [], signer: wallet.address! })
      const revision: TeamRevision = { body, signature: await wallet.wallet!.signText(teamMessage(body)) }
      const { pin } = verifyTeam(body.team, [revision])
      await api.addRevision(body.team, revision)
      followTeam({ id: body.team, name: body.name, pin })
      router.push(`/teams/${body.team}`)
    } catch (e) {
      setError(why(e))
      setBusy(false)
    }
  }
  return (
    <>
      {!!followed?.length && (
        <div className="panel">
          <div className="c-bar"><span>Your team locks</span></div>
          <ul>{followed.map(t => <li key={t.id} className="arow"><div className="who"><Link className="appn" href={`/teams/${t.id}`}><b>{t.name}</b><small className="mono">{short(t.id)}</small></Link><p>{t.pin.seq === 0 ? 'No changes yet' : plural(t.pin.seq, 'change')} seen by this browser</p></div><Link className="btn btn-line sm" href={`/teams/${t.id}`}>Open</Link><button className="tlink quiet-l" onClick={() => forgetTeam(t.id)}>Stop using it</button></li>)}</ul>
        </div>
      )}
      <div className="half wide-l">
        <form className="panel in form" onSubmit={e => { e.preventDefault(); void (wallet.address ? make() : wallet.connect()) }}>
          <h2 className="h2s">Make a team lock</h2>
          <label className="label" htmlFor="tn">Name of the list</label>
          <input id="tn" value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder="Treasury desk" />
          <label className="label" htmlFor="tm">Wallets of the members</label>
          <textarea id="tm" rows={4} value={members} onChange={e => setMembers(e.target.value)} spellCheck={false} placeholder="One address per line. Yours is added on its own." />
          {read.bad.length > 0 && <p className="err">Not an address: {read.bad.slice(0, 2).map(b => b.slice(0, 20)).join(', ')}</p>}
          <label className="tick"><input type="checkbox" checked={take && !!mine?.length} disabled={!mine?.length} onChange={e => setTake(e.target.checked)} /><span>{mine?.length ? `Start with my ${plural(mine.length, 'approved app')}` : 'You have no approved apps yet. The list starts empty and you add them later.'}</span></label>
          <div className="cta">{wallet.address ? <button className="btn btn-ink" disabled={busy || !name.trim() || read.bad.length > 0}>{busy ? 'Waiting for your wallet' : 'Sign and make it'}</button> : <ConnectButton />}</div>
          {error && <p className="err" role="alert">{error}</p>}
        </form>
        <ol className="how-l">
          <li><b>Every change is signed</b><p>A member signs each change with their wallet. It costs nothing and moves nothing.</p></li>
          <li><b>Every client checks</b><p>All signatures are checked from the first one on, in your browser, the extension, the SDK and the MCP server.</p></li>
          <li><b>The server only stores</b><p>It cannot add an app or a member, and an older list than you have seen is refused.</p></li>
        </ol>
      </div>
    </>
  )
}

export function Team({ id }: { id: string }) {
  const wallet = useWallet()
  const mine = useApprovals()
  const followed = useTeams()
  const ext = useExtension()
  const known = followed?.find(t => t.id === id)
  const [got, setGot] = useState<{ body: TeamBody; chain: TeamRevision[]; pin: { team: string; seq: number; hash: string } } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [adding, setAdding] = useState('')

  const load = useCallback(async () => {
    try {
      const chain = await api.team(id)
      const pin = teams().find(t => t.id === id)?.pin
      const { body, pin: next } = verifyTeam(id, chain, pin)
      setGot({ body, chain, pin: next })
      if (pin) followTeam({ id, name: body.name, pin: next })
      setError('')
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? 'There is no team lock at this address.' : e instanceof ApiError ? e.message : `This list cannot be trusted. ${why(e)}.`)
    }
  }, [id])
  useEffect(() => {
    const first = setTimeout(() => void load(), 0)
    const t = setInterval(() => void load(), 30_000)
    const look = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', look)
    return () => {
      clearTimeout(first)
      clearInterval(t)
      document.removeEventListener('visibilitychange', look)
    }
  }, [load])

  const body = got?.body
  const list = body?.approvals ?? null
  const { checks } = useChecks(list)
  const member = !!body && !!wallet.address && body.members.includes(wallet.address) && !body.closed
  const change = async (what: string, c: { members?: string[]; approvals?: Approval[]; closed?: true }) => {
    setBusy(what)
    setError('')
    try {
      const next = nextRevision(body!, { ...c, signer: wallet.address! })
      await api.addRevision(id, { body: next, signature: await wallet.wallet!.signText(teamMessage(next)) })
      setAdding('')
      await load()
    } catch (e) {
      setError(why(e))
    }
    setBusy('')
  }
  const differs = useMemo(() => {
    const own = new Map((mine ?? []).map(a => [a.program, a]))
    const theirs = new Map((list ?? []).map(a => [a.program, a]))
    return { fresh: (mine ?? []).filter(a => !theirs.has(a.program)), newer: (list ?? []).flatMap(a => (own.has(a.program) && own.get(a.program)!.slot > a.slot ? [own.get(a.program)!] : [])) }
  }, [mine, list])

  if (!body) return <div className="quiet"><b>{error || 'Reading the list and checking every signature.'}</b>{error && <><p>Ask the person who sent the link, or make a list of your own.</p><Link className="btn btn-line" href="/teams">Team locks</Link></>}</div>
  // an app that is signed again keeps its place on the list, a new one comes last
  const put = (a: Approval[]) => { const p = new Map(a.map(x => [x.program, x])); const kept = body.approvals.map(x => { const n = p.get(x.program); p.delete(x.program); return n ?? x }); return [...kept, ...p.values()] }
  return (
    <>
      <div className="door">
        <div>
          <h2 className="h2s">{body.name}</h2>
          <p className="lead">{body.closed ? 'A member closed this list. It locks nothing any more.' : `${plural(body.approvals.length, 'app')}, ${plural(body.members.length, 'member')}. All ${plural(got.chain.length, 'signature')} checked in this browser.`}</p>
        </div>
        <div className="door-r">
          {known ? <span className="chip"><i />In use by this browser <button onClick={() => forgetTeam(id)}>Stop</button></span> : !body.closed && <button className="btn btn-ink" onClick={() => followTeam({ id, name: body.name, pin: got.pin })}>Use this list</button>}
          <span className="row-b"><Copy text={`${location.origin}/teams/${id}`} label="Copy the link" className="btn btn-line sm" />{ext && !body.closed && <button className="btn btn-line sm" onClick={() => giveTeam(id)}>Use in the extension</button>}</span>
        </div>
      </div>
      {error && <p className="err" role="alert">{error}</p>}

      <div className="panel">
        <div className="c-bar"><span>Apps on the list</span>{!wallet.address ? <ConnectButton className="btn btn-line sm" text="Connect to change it" /> : member ? <span>You are a member</span> : <span>Only members can change it</span>}</div>
        {body.approvals.length ? (
          <ul>
            {body.approvals.map(a => {
              const c = checks?.find(x => x.approval === a)
              const newer = differs.newer.find(x => x.program === a.program)
              const shut = c && !fine(c.status)
              return (
                <li key={a.program} className={`lrow${shut ? ' shut' : ''}`}>
                  <span className={`gatebit ${!c ? '' : shut ? 'shut' : 'open'}`}><i /><b>{c ? (shut ? 'Shut' : 'Open') : 'Checking'}</b></span>
                  <div className="who"><AppName app={{ program: a.program, name: a.name ?? null, nameFrom: null }} /><p>Approved <Ago at={a.approvedAt} />, code <span className="mono">{short(a.codeHash)}</span></p></div>
                  <div className="cell2"><span className="label">Rule</span><span>{ruleText(a)}</span></div>
                  <div className="acts">
                    {shut && c.status.status === 'changed' && <Link className="btn btn-line sm" href={`/apps/${a.program}/compare?from=${a.slot}`}>What changed</Link>}
                    {member && newer && <button className="btn btn-ink sm" disabled={!!busy} onClick={() => void change(a.program, { approvals: put([newer]) })}>{busy === a.program ? 'Waiting for your wallet' : 'Sign for the version I approved'}</button>}
                    {member && shut && !newer && <Link className="tlink" href={`/apps/${a.program}`}>Approve it yourself first</Link>}
                    {member && <button className="tlink quiet-l" disabled={!!busy} onClick={() => void change(a.program, { approvals: body.approvals.filter(x => x !== a) })}>Take off</button>}
                  </div>
                </li>
              )
            })}
          </ul>
        ) : <div className="quiet in"><b>No app is on the list yet.</b><p>{member ? 'Approve apps under My apps, then put them on the list here.' : 'A member can add some.'}</p></div>}
        {member && differs.fresh.length > 0 && <div className="allbar"><button className="btn btn-ink" disabled={!!busy} onClick={() => void change('add', { approvals: put(differs.fresh) })}>{busy === 'add' ? 'Waiting for your wallet' : `Add my ${plural(differs.fresh.length, 'other approved app')}`}</button><p>{differs.fresh.slice(0, 5).map(a => a.name ?? short(a.program)).join(', ')}{differs.fresh.length > 5 ? ' and more' : ''}</p></div>}
      </div>

      <div className="half">
        <div className="panel">
          <div className="c-bar"><span>Members</span></div>
          <ul>{body.members.map(m => <li key={m} className="mrow"><span className="mono">{short(m)}</span>{m === wallet.address && <span className="tag">You</span>}{member && body.members.length > 1 && <button className="tlink quiet-l" disabled={!!busy} onClick={() => void change(m, { members: body.members.filter(x => x !== m) })}>Remove</button>}</li>)}</ul>
          {member && (
            <form className="mform" onSubmit={e => { e.preventDefault(); void change('member', { members: [...body.members, adding.trim()] }) }}>
              <input value={adding} onChange={e => setAdding(e.target.value)} placeholder="Wallet address" aria-label="Wallet address of a new member" spellCheck={false} />
              <button className="btn btn-line sm" disabled={!!busy || !isAddress(adding.trim()) || body.members.includes(adding.trim())}>{busy === 'member' ? 'Waiting' : 'Add'}</button>
            </form>
          )}
        </div>
        <div className="panel">
          <div className="c-bar"><span>Every change</span>{member && <button className="tlink quiet-l" disabled={!!busy} onClick={() => confirm('Close this list for good? Nobody can open it again.') && void change('close', { closed: true })}>Close the list</button>}</div>
          <ul>{[...got.chain].reverse().slice(0, 30).map((r, i, all) => <li key={r.body.seq} className="mrow"><span><b>{describe(all[i + 1]?.body ?? (r.body.seq ? got.chain[r.body.seq - 1]!.body : null), r.body)}</b><small>signed by <span className="mono">{short(r.body.signer)}</span></small></span><Ago at={r.body.at} /></li>)}</ul>
        </div>
      </div>
    </>
  )
}

function describe(before: TeamBody | null, now: TeamBody): string {
  if (!before) return `List made with ${plural(now.approvals.length, 'app')}`
  if (now.closed) return 'List closed'
  const label = (a: { name?: string; program: string }) => a.name ?? short(a.program)
  const out: string[] = []
  for (const c of compareLockFiles({ apps: before.approvals }, { apps: now.approvals })) {
    if (c.kind === 'added') out.push(`${label(c)} added`)
    if (c.kind === 'removed') out.push(`${label(c)} taken off`)
    if (c.kind === 'version') out.push(`New version of ${label(c)}`)
    if (c.kind === 'rule' || c.kind === 'time-limit') out.push(`Rules of ${label(c)}`)
  }
  const joined = now.members.filter(m => !before.members.includes(m)).length
  const left = before.members.filter(m => !now.members.includes(m)).length
  if (joined) out.push(`${plural(joined, 'member')} added`)
  if (left) out.push(`${plural(left, 'member')} removed`)
  return out.length > 3 ? `${out.slice(0, 3).join(', ')} and ${out.length - 3} more` : out.join(', ') || 'Signed again'
}
