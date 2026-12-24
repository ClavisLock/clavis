import type { AppLabel, CodeTest, MoneyMove, RunSide, TestedCode, WalletSwap } from 'clavis-sdk'
import Link from 'next/link'
import { cap, coin, number, short } from '@/lib/format'
import { AppName, nameOf } from '../bits'
import { Ago } from '../Time'

const symbol = (m: Pick<MoneyMove, 'symbol' | 'mint'>) => m.symbol ?? short(m.mint)
/** Paid first, then received, each coin on a line of its own. */
export function Moves({ moves }: { moves: MoneyMove[] }) {
  const list = [...moves].sort((a, b) => Number(a.amount) - Number(b.amount))
  if (!list.length) return <p className="mv none">No coins moved</p>
  return (
    <dl className="mv">
      {list.map(m => <div key={m.mint}><dt>{m.amount.startsWith('-') ? 'Paid' : 'Received'}</dt><dd><b>{coin(m.amount, m.decimals)}</b> <span title={m.mint}>{symbol(m)}</span></dd></div>)}
    </dl>
  )
}

export interface Verdict {
  tone: 'ok' | 'ch' | 'no' | 'dim'
  text: string
}
/** What the new code means for this one transaction, from the two runs and nothing else. */
export function verdictOf(t: CodeTest): Verdict {
  if (!t.ran || !t.before || !t.after) return { tone: 'dim', text: t.why ?? 'It could not be run again, so there is no result.' }
  if (!t.after.ok) return { tone: 'no', text: `Fails on this code${t.after.error ? `. ${cap(t.after.error).replace(/\.$/, '')}` : ''}.` }
  const all = new Map([...t.before.moves, ...t.after.moves].map(m => [m.mint, m]))
  const of = (s: RunSide, mint: string) => BigInt(s.moves.find(m => m.mint === mint)?.amount ?? 0)
  const said = [...all.values()].flatMap(m => {
    const a = of(t.before!, m.mint)
    const b = of(t.after!, m.mint)
    if (a === b) return []
    const paid = a < 0n || (a === 0n && b < 0n)
    const more = paid ? b < a : b > a
    return [`${coin((b - a).toString(), m.decimals)} ${symbol(m)} ${more ? 'more' : 'less'} ${paid ? 'paid' : 'received'}`]
  })
  if (said.length) return { tone: 'ch', text: `${said.join(', ')} on this code.` }
  return t.same === false ? { tone: 'ch', text: 'The same coins, but something else came out different inside the app.' } : { tone: 'ok', text: 'The same result on both.' }
}

const Column = ({ name, note, side, mark }: { name: string; note?: React.ReactNode; side: RunSide | null; mark?: boolean }) => (
  <div className={`lc${mark ? ' new' : ''}`}>
    <span className="label">{name}</span>
    {side ? side.ok ? <Moves moves={side.moves} /> : <p className="mv none no">{side.error ? cap(side.error) : 'It fails'}</p> : <p className="mv none">Not run</p>}
    {note && <small>{note}</small>}
  </div>
)
const codeName = (c: TestedCode) => (c.state === 'waiting' ? 'Code not live yet' : c.state === 'gone' ? 'Code taken away again' : 'New code')

/** One transaction of a wallet that ran on other code of the same app. */
export function SwapCard({ swap: s }: { swap: WalletSwap }) {
  const [first, ...more] = s.tests
  if (!first) return null
  return (
    <li className="swap">
      <div className="sw-h">
        <div><AppName app={first.app} /><p>{first.app.program !== s.app.program ? <>Used through {s.app.name ?? short(s.app.program)}, </> : null}<Ago at={s.time} />, <a className="mono" href={`https://explorer.solana.com/tx/${s.signature}`} rel="noreferrer">{short(s.signature)}</a></p></div>
        <VerdictTag v={verdictOf(first)} short />
      </div>
      <Ledger real={s.real} test={first} app={first.app} code={first.code} />
      {more.length > 0 && <details><summary>{more.length === 1 ? 'One more version' : `${more.length} more versions`}</summary>{more.map(t => <Ledger key={`${t.app.program}${t.code.event ?? t.code.upload}`} test={t} app={t.app} code={t.code} />)}</details>}
    </li>
  )
}
const paidOrGot = (m: MoneyMove) => <span key={m.mint}><small>{m.amount.startsWith('-') ? 'Paid' : 'Received'}</small> <b>{coin(m.amount, m.decimals)}</b> {symbol(m)}</span>
/** One that has not met new code yet, on a single line. */
export function SwapRow({ swap: s }: { swap: WalletSwap }) {
  return (
    <li className="swr">
      <div className="who"><AppName app={s.app} /><p><Ago at={s.time} />, <a className="mono" href={`https://explorer.solana.com/tx/${s.signature}`} rel="noreferrer">{short(s.signature)}</a></p></div>
      <p className="mvl">{[...s.real].sort((a, b) => Number(a.amount) - Number(b.amount)).slice(0, 3).map(paidOrGot)}</p>
      <div className="stw"><span className={`stat ${s.state === 'ready' ? 'ok' : ''}`}>{s.state === 'ready' ? 'Ready' : s.state === 'waiting' ? 'Being prepared' : 'Cannot be run again'}</span>{s.state === 'cannot' && s.why && <small>{s.why}</small>}</div>
    </li>
  )
}
export function VerdictTag({ v, short: brief }: { v: Verdict; short?: boolean }) {
  const word = { ok: 'Same result', ch: 'Different', no: 'Fails', dim: 'No result' }[v.tone]
  return <span className={`vd ${v.tone}`}>{brief ? word : v.text}</span>
}

/** Whether the pool paid out something else by the time it was saved. Then the first column cannot be held against the other two. */
function movedOn(real: MoneyMove[] | undefined, t: CodeTest): boolean {
  if (!real || !t.before?.ok || t.mode === 'part') return false
  return real.some(m => {
    const then = Number(m.amount)
    const off = Math.abs(Number(t.before!.moves.find(x => x.mint === m.mint)?.amount ?? 0) - then)
    // a deposit for a coin account is a little SOL that says nothing about a price
    return off > Math.abs(then) * 0.005 && (m.symbol !== 'SOL' || off > 5_000_000)
  })
}

function Ledger({ real, test: t, app, code }: { real?: MoneyMove[]; test: CodeTest; app: AppLabel; code: TestedCode }) {
  const v = verdictOf(t)
  const where = code.event ? <Link href={`/changes/${code.event}`}>What changed in {nameOf(app)}</Link> : <>Of {nameOf(app)}, first seen <Ago at={code.time} /></>
  return (
    <>
      <div className={`ledger${real ? '' : ' two'}`}>
        {real && <div className="lc"><span className="label">On Solana</span><Moves moves={real} /></div>}
        <Column name="Old code" side={t.before} note={t.mode === 'part' ? 'Only the part of this app' : undefined} />
        <Column name={codeName(code)} side={t.after} mark note={where} />
      </div>
      <p className={`lv ${v.tone}`}>{v.text}{t.ran && t.rewound ? ' The pools were set back to what they held right before it.' : ''}{movedOn(real, t) && <small>The pool had moved on when Clavis saved this one, so both runs pay out differently than on Solana. What counts is the old code against the new.</small>}</p>
    </>
  )
}

/** A list of transactions that were run on two versions. */
export function TestRows({ tests }: { tests: CodeTest[] }) {
  return (
    <ul className="trows">
      {tests.map(t => {
        const v = verdictOf(t)
        return (
          <li key={t.signature}>
            <VerdictTag v={v} short />
            <div><b>{t.instruction && t.instruction !== 'unnamed' ? t.instruction : 'Transaction'}</b><p>{v.text}{t.mode === 'part' ? ' Only the part of this app was run.' : ''}</p></div>
            <span className="mono work">{t.before && t.after ? <>{number(t.before.compute)} / {number(t.after.compute)}<small>work, old and new</small></> : null}</span>
            <a className="mono" href={`https://explorer.solana.com/tx/${t.signature}`} rel="noreferrer">{short(t.signature)}</a>
          </li>
        )
      })}
    </ul>
  )
}

/** How many came out the same, drawn to scale. */
export function Outcome({ planned, tried, ran, same, differs, failed }: { planned?: number; tried: number; ran: number; same: number; differs: number; failed: number }) {
  const total = Math.max(planned ?? tried, 1)
  const out = tried - ran
  const parts: [string, number, string][] = [['ok', same, 'the same'], ['ch', differs, 'different'], ['no', failed, 'failed on the new code'], ['dim', out, 'could not be run']]
  return (
    <div className="outc">
      <div className="ob" aria-hidden="true">{parts.map(([tone, n]) => (n > 0 ? <i key={tone} className={tone} style={{ width: `${(n / total) * 100}%` }} /> : null))}</div>
      <ul>{parts.filter(([, n]) => n > 0).map(([tone, n, text]) => <li key={tone} className={tone}><b>{n}</b> {text}</li>)}{!!planned && planned > tried && <li className="todo"><b>{planned - tried}</b> to go</li>}</ul>
    </div>
  )
}
