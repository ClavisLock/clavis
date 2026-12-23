'use client'
import { type AnyTransaction, Clavis, fromBase64, type LockOutcome, toBase64, type CheckedApp, describeStatus } from 'clavis-sdk'
import { useMemo, useState } from 'react'
import { approvals, teams, useApprovals } from '@/lib/approvals'
import { api, nodes } from '@/lib/client'
import { bytes, plural, short } from '@/lib/format'
import { ApproveButtons } from './Approve'
import { AppName } from './bits'
import { Copy } from './Copy'
import { useSummaries } from './MyApps'

const HEAD: Record<string, string> = {
  'not-approved': 'You have not approved every app in it', changed: 'The gate stays shut', 'already-signed': 'Nothing can be added any more', 'too-big': 'The lock does not fit', 'too-many': 'The lock does not fit',
  'nothing-to-lock': 'There is nothing to lock', unreadable: 'This is not a transaction Clavis can read',
}
type Outcome = LockOutcome<Uint8Array>

/** Reads a transaction somebody pasted: which apps it reaches, whether they are approved, and the locked version of it. */
export function Check() {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [out, setOut] = useState<{ r: Outcome | null; error: string; of: string } | null>(null)
  const list = useApprovals()
  const run = async (allow = false) => {
    const given = text.trim()
    setBusy(true)
    try {
      const wire = fromBase64(given.replace(/\s+/g, ''))
      const clavis = new Clavis({ node: nodes(), api, store: { read: approvals, write: () => {} }, teams: teams().map(t => t.id) })
      setOut({ r: (await clavis.lock(wire as AnyTransaction, allow ? { unapproved: 'allow' } : {})) as Outcome, error: '', of: given })
    } catch (e) {
      setOut({ r: null, of: given, error: e instanceof Error && /base64/i.test(e.message) ? 'Paste the transaction in base64.' : `Solana could not be asked. ${e instanceof Error ? e.message : ''}` })
    }
    setBusy(false)
  }
  const r = out?.of === text.trim() ? out.r : null
  const apps = useMemo(() => (r?.report?.apps ?? []).filter(a => a.kind === 'upgradeable'), [r])
  const info = useSummaries(apps.map(a => a.program))
  const fixed = (r?.report?.apps.length ?? 0) - apps.length
  const approved = (a: CheckedApp) => a.approval ?? list?.find(x => x.program === a.program)
  return (
    <div className="chk">
      <form className="panel in" onSubmit={e => { e.preventDefault(); void run() }}>
        <label className="label" htmlFor="tx">Unsigned transaction in base64</label>
        <textarea id="tx" rows={7} value={text} onChange={e => setText(e.target.value)} spellCheck={false} placeholder="AQAAAA…" />
        <div className="cta"><button className="btn btn-ink" disabled={!text.trim() || busy}>{busy ? 'Reading' : 'Check and lock'}</button><span className="mut">It is read in this browser. Clavis cannot sign or send it.</span></div>
        {out?.error && out.of === text.trim() && <p className="err" role="alert">{out.error}</p>}
      </form>
      {r && (
        <div className={`verdict ${r.ok ? 'open' : 'shut'}`} role="status">
          <h2 className="h2s">{r.ok ? 'Locked' : HEAD[r.code]}</h2>
          <p className="lead">{r.ok ? `The lock added ${bytes(r.addedBytes)}. The transaction now fails if ${r.locked.length === 1 ? 'the app is' : `one of the ${r.locked.length} apps is`} not what you approved.` : r.message}</p>
          {r.ok && r.notLocked.length > 0 && <p className="note wn"><b>Not everything is locked</b>{plural(r.notLocked.length, 'app')} in it {r.notLocked.length === 1 ? 'is' : 'are'} not approved, so the lock does not cover {r.notLocked.length === 1 ? 'it' : 'them'}.</p>}
          {r.ok && <div className="snip"><pre>{toBase64(r.transaction)}</pre><Copy text={toBase64(r.transaction)} /></div>}
          {!r.ok && r.code === 'not-approved' && <div className="cta"><button className="btn btn-line" disabled={busy} onClick={() => void run()}>Check again</button><button className="tlink" disabled={busy} onClick={() => void run(true)}>Lock only the approved ones</button></div>}
        </div>
      )}
      {apps.length > 0 && (
        <div className="panel">
          <div className="c-bar"><span>{plural(apps.length, 'app')} in it can change</span>{fixed > 0 && <span>{plural(fixed, 'more')} can never change</span>}</div>
          <ul>
            {apps.map((a, i) => {
              const mine = approved(a)
              const bad = a.status && a.status.status !== 'same' && a.status.status !== 'accepted'
              return (
                <li key={a.program + i} className="arow">
                  <div className="who"><AppName app={{ program: a.program, name: mine?.name ?? info[a.program]?.name ?? null, nameFrom: null }} /><p>{a.direct ? 'Called by the transaction' : 'Can be called by another app in it'}</p></div>
                  <div className="cell2 grow"><span className="label">Your approval</span><b className={bad ? 'no' : ''}>{a.status ? describeStatus(a.status) : mine ? 'Approved now, check again' : 'None'}</b></div>
                  {(!mine || bad) && <ApproveButtons program={a.program} name={info[a.program]?.name ?? null} slot={a.state?.slot ?? null} {...(mine ? { again: mine } : {})} small />}
                  {mine && !bad && <span className="mono mut">{short(mine.codeHash)}</span>}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
