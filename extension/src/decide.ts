import { type AppSummary, type CheckedApp, type Clavis, describeStatus, hasLocks, isSigned, lockFor, parseTransaction, type TransactionReport } from 'clavis-sdk'
import type { AppLine, Case, Finding } from './shared.ts'

export type Decision = { ok: true; transactions: (Uint8Array | null)[] } | { ok: false; finding: Finding }
export interface Question {
  origin: string
  transactions: Uint8Array[]
  chain?: string | undefined
  /** `warn`: check, but add nothing. */
  add: boolean
  /** The person said that locking the code is enough where the settings do not fit. */
  codeOnly?: boolean
}
type TeamOf = (program: string) => { id: string; name: string } | null

const RANK: Case[] = ['unreadable', 'changed', 'new', 'signed', 'no-room']
const MAINNET = new Set(['solana:mainnet', 'solana:mainnet-beta', 'mainnet', 'mainnet-beta', 'solana:101', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'])

const line = (a: CheckedApp, teamOf: TeamOf): AppLine => {
  const fine = a.status?.status === 'same' || a.status?.status === 'accepted'
  const team = a.approval ? teamOf(a.program) : null
  return {
    program: a.program, name: a.approval?.name ?? null, state: !a.approval ? 'new' : fine ? 'same' : 'changed', message: a.status ? describeStatus(a.status) : null, status: a.status?.status ?? null,
    slot: a.state?.slot ?? null, authority: a.state?.authority ?? null, approval: a.approval ?? null, changes: a.state?.settings?.changes.slice(0, 40) ?? [], fresh: a.state?.settings?.fresh.length ?? 0, team: team && { id: team.id, name: team.name },
  }
}

/**
 * Looks at every transaction of one request. Either all of them can go on, each with its lock, or there is one finding to show.
 * null in the answer means that the transaction stays as it is.
 */
export async function decide(clavis: Clavis, q: Question, teamOf: TeamOf = () => null): Promise<Decision> {
  if (q.chain && !MAINNET.has(q.chain))
    return { ok: false, finding: { case: 'other-network', origin: q.origin, detail: q.chain.slice(0, 40), apps: [], count: q.transactions.length, key: `${q.origin}|other-network|${q.chain.slice(0, 40)}` } }
  const out: (Uint8Array | null)[] = []
  const found: { case: Case; detail: string | null; report: TransactionReport | null; codeFits?: boolean }[] = []
  // one after another, so that a long list does not become a burst of questions to a free node
  for (const bytes of q.transactions) {
    let signed = false
    try {
      signed = isSigned(parseTransaction(bytes))
    } catch (e) {
      found.push({ case: 'unreadable', detail: e instanceof Error ? e.message : null, report: null })
      continue
    }
    if (signed || !q.add) {
      const report = await clavis.inspect(bytes)
      const upgradeable = report.apps.filter(a => a.kind === 'upgradeable')
      const locks = report.apps.flatMap(a => (a.approval ? [lockFor(a.approval, a.state)] : []))
      const done = !upgradeable.length || (!report.unapproved.length && !report.stopped.length && (!q.add || hasLocks(bytes, locks, { tables: report.tables })))
      if (done) out.push(null)
      else found.push({ case: signed ? 'signed' : report.stopped.length ? 'changed' : 'new', detail: null, report })
      continue
    }
    const r = await clavis.lock(bytes, { settings: q.codeOnly ? 'code-only' : 'refuse' })
    if (r.ok) out.push(r.transaction)
    else if (r.code === 'nothing-to-lock') out.push(null)
    else if (r.code === 'changed') found.push({ case: 'changed', detail: null, report: r.report })
    else if (r.code === 'not-approved') found.push({ case: 'new', detail: null, report: r.report })
    else if (r.code === 'too-big' && !q.codeOnly && r.report?.apps.some(a => a.approval?.settings) && (await clavis.lock(bytes, { settings: 'code-only' })).ok)
      found.push({ case: 'no-room', codeFits: true, detail: 'The lock on the code fits into this transaction, the one on the settings does not. Right now the settings are the ones you approved.', report: r.report })
    else found.push({ case: r.code === 'unreadable' ? 'unreadable' : r.code === 'already-signed' ? 'signed' : 'no-room', detail: r.message, report: r.report })
  }
  if (!found.length) return { ok: true, transactions: out }
  const kind = RANK.find(c => found.some(f => f.case === c))!
  const codeFits = kind === 'no-room' && found.every(f => f.codeFits)
  const lines = new Map<string, AppLine>()
  const order = { changed: 0, new: 1, same: 2 }
  for (const f of found) for (const a of f.report?.apps ?? []) {
    if (a.kind !== 'upgradeable') continue
    const l = line(a, teamOf)
    const had = lines.get(l.program)
    if (!had || order[l.state] < order[had.state]) lines.set(l.program, l)
  }
  const apps = [...lines.values()].sort((a, b) => order[a.state] - order[b.state])
  return {
    ok: false,
    finding: {
      case: kind, origin: q.origin, detail: found.find(f => f.case === kind && (codeFits || !f.codeFits))!.detail, count: q.transactions.length, ...(codeFits ? { codeFits } : {}),
      // in a window about approving, the apps that are fine are not worth a line
      apps: kind === 'changed' || kind === 'new' ? apps.filter(a => a.state !== 'same') : apps,
      key: [q.origin, codeFits ? 'code-only' : kind, ...apps.map(a => `${a.program}:${a.slot}:${a.state}`).sort()].join('|'),
    },
  }
}

/** Fills in names and key holders from the engine. The window works without them. */
export const withNames = (apps: AppLine[], list: AppSummary[]) => apps.map(a => ({ ...a, name: a.name ?? list.find(x => x.program === a.program)?.name ?? null }))
