'use client'
import { describeStatus } from 'clavis-sdk'
import Link from 'next/link'
import { useMemo } from 'react'
import { removeApproval, useApprovals } from '@/lib/approvals'
import { short } from '@/lib/format'
import { fine, useChecks } from '@/lib/status'
import { ApproveButtons, RuleButton } from './Approve'
import { Ago } from './Time'

/** The visitor's own approval of one app, on the pages about it. */
export function YourLock({ program, name, slot, codeHash, reading }: { program: string; name: string | null; slot: number | null; codeHash?: string | null; reading?: boolean }) {
  const all = useApprovals()
  const mine = useMemo(() => all?.filter(a => a.program === program) ?? null, [all, program])
  const { checks } = useChecks(mine)
  const a = mine?.[0]
  const c = checks?.[0]
  const shut = c && !fine(c.status)
  return (
    <aside className={`plq${shut ? ' shut' : a ? ' on' : ''}`} aria-label="Your lock">
      <span className="label">{a ? 'Your lock on' : 'Not locked yet'}</span>
      <strong>{name ?? short(program)}</strong>
      <dl>
        <div><dt>You approved</dt><dd className="mono">{a ? short(a.codeHash) : 'nothing yet'}</dd></div>
        {(c?.status.status === 'same' || codeHash || slot) && <div><dt>Code now</dt><dd className={`mono${shut && c.status.status === 'changed' ? ' new' : ''}`}>{c?.status.status === 'same' ? short(a!.codeHash) : codeHash ? short(codeHash) : slot ? `deploy ${slot}` : ''}</dd></div>}
        {a && <div><dt>Approved</dt><dd><Ago at={a.approvedAt} /></dd></div>}
      </dl>
      {a && <p className={shut ? 'no' : 'ok'}>{c ? describeStatus(c.status) : 'Asking Solana.'}{shut ? ' Your locked transactions stop.' : ''}</p>}
      {!a && all && <p>{reading ? 'Read what changed, then decide.' : 'Approve it as it runs today. If the code changes, your transactions stop.'}</p>}
      {(!a || shut) && c?.status.status !== 'closed' && <ApproveButtons program={program} name={name} slot={c?.state.slot ?? slot} {...(a ? { again: a } : {})} />}
      {a && !shut && <RuleButton approval={a} />}
      {a && <div className="pl-f">{shut && !reading && <Link className="tlink" href={`/apps/${program}/compare?from=${a.slot}`}>What changed since</Link>}<button className="tlink quiet-l" onClick={() => removeApproval(program)}>Remove approval</button></div>}
    </aside>
  )
}
