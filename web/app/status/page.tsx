import type { Metadata } from 'next'
import { NoEngine, PageHead } from '@/components/bits'
import { Refresh } from '@/components/Refresh'
import { Ago } from '@/components/Time'
import { bytes, day, length, number } from '@/lib/format'
import { status } from '@/lib/server'

export const metadata: Metadata = { title: 'Status', description: 'How the Clavis engine is doing right now.' }
const QUEUE: Record<string, string> = { event: 'New events', save: 'Versions to save', holder: 'Key holders to read', history: 'Histories to read', rebuild: 'Older versions to put together', compare: 'Versions to compare', replay: 'Transactions to run twice', sources: 'Public sources to read', upload: 'Uploads to match', explain: 'Explanations to write', keymove: 'Key moves to read', wallet: 'Wallets to read', capture: 'Swaps to save', test: 'Tests on new code' }
export default async function Page() {
  const s = await status()
  return (
    <>
      <PageHead label="Status" title={!s ? 'The engine does not answer.' : s.ok ? 'Watching every app on Solana.' : 'Catching up with Solana.'} lead="The lock does not depend on any of this. It is checked on Solana, inside your own transaction." group="build" photo="bolt" />
      <Refresh every={10} />
      <section className="band tight">
        <div className="wrap">
          {!s ? <NoEngine what="numbers" /> : (
            <>
              <dl className="nums big">
                <div><dd>{number(s.apps)}</dd><dt>apps watched</dt></div>
                <div><dd>{number(s.freshCode.day)}</dd><dt>got new code in 24 hours</dt></div>
                <div><dd>{number(s.versions.count)}</dd><dt>versions saved, {bytes(s.versions.stored)} on disk</dt></div>
                <div><dd>{number(s.compared)}</dd><dt>changes compared</dt></div>
              </dl>
              <div className="half">
                <div className="panel">
                  <div className="c-bar"><span>What it asks Solana</span></div>
                  <ul>{s.questions.map(q => <li key={q.name} className="mrow"><span><b>{q.name}</b><small>every {length(q.every)}</small></span><span className={`stat ${q.ok ? 'ok' : 'no'}`}>{q.last ? <Ago at={q.last} /> : 'not yet'}</span></li>)}</ul>
                </div>
                <div className="panel">
                  <div className="c-bar"><span>In line</span><span>Read one after the other, at the pace public nodes allow</span></div>
                  <ul>{Object.entries(QUEUE).filter(([k]) => s.queue[k]).map(([k, t]) => <li key={k} className="mrow"><b>{t}</b><span className="mono">{number(s.queue[k]!)}</span></li>)}{!Object.values(s.queue).some(Boolean) && <li className="mrow"><b>Nothing is waiting</b></li>}</ul>
                </div>
                <div className="panel">
                  <div className="c-bar"><span>Solana nodes</span><span>Each one is checked every minute</span></div>
                  <ul>{s.nodes.map(n => <li key={n.host} className="mrow"><span><b className="mono addr">{n.host}</b><small>{n.calls ? `${number(n.calls)} questions, ${number(n.failures)} without an answer${n.behind ? `, ${number(n.behind)} slots behind the newest` : ''}` : 'standing by'}</small></span><span className={`stat ${n.ok ? 'ok' : n.calls ? 'no' : ''}`}>{n.ok ? 'answers' : !n.calls ? 'not needed' : n.behind ? 'far behind' : 'no answer'}</span></li>)}</ul>
                </div>
                <div className="panel">
                  <div className="c-bar"><span>Since it started</span>{s.startedAt && <span>{day(s.startedAt)}</span>}</div>
                  <ul>
                    <li className="mrow"><b>Time until a change is noticed</b><span className="mono">{s.noticeSeconds === null ? 'no change yet' : `${s.noticeSeconds} s`}</span></li>
                    <li className="mrow"><b>Transactions read to see which apps people use</b><span className="mono">{number(s.transactionsRead)}</span></li>
                    {s.disk?.used != null && <li className="mrow"><span><b>Disk in use</b><small>it makes room by itself</small></span><span className="mono">{Math.round(s.disk.used * 100)}%</span></li>}
                    <li className="mrow"><b>Uploads open on Solana</b><span className="mono">{number(s.openUploads)}</span></li>
                    <li className="mrow"><b>Explanations by fixed rules, and by a language model</b><span className="mono">{number(s.explanations.rules)}, {number(s.explanations.model)}</span></li>
                  </ul>
                </div>
              </div>
            </>
          )}
        </div>
      </section>
    </>
  )
}
