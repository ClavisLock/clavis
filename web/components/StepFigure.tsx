'use client'
import { CodeMap } from './CodeMap'
import { usePlay } from './usePlay'

export type StepKind = 'approve' | 'change' | 'stop' | 'read' | 'again'
const TONE: Record<StepKind, string> = { approve: 't-go', change: 't-new', stop: 't-no', read: 't-new', again: 't-go' }
const late = (s: number) => ({ '--l': `${s}s` }) as React.CSSProperties

const Rows = ({ rows, from }: { rows: [string, string, string?][]; from: number }) => (
  <dl>{rows.map(([k, v, tone], i) => <div key={k}><dt>{k}</dt><dd className={`late ${tone ?? ''}`} style={late(from + i * 0.16)}>{v}</dd></div>)}</dl>
)

/** The transaction as Solana runs it: the lock first, then the rest. */
function Transaction({ ok }: { ok: boolean }) {
  return (
    <ol className="tx">
      <li className="ck" style={late(0.8)}>
        <b>Clavis lock<i>81 bytes</i></b>
        <p><span>approved</span><span>{ok ? 473318204 : 471200388}</span></p>
        <p><span>runs now</span><span>473318204</span></p>
        <em className="late" style={late(1.1)}>{ok ? 'Same code. Go on.' : 'Different code. Stop.'}</em>
      </li>
      <li style={late(ok ? 1.5 : 1.3)}><b>Swap<i className="late" style={late(ok ? 1.6 : 1.4)}>{ok ? 'done' : 'not run'}</i></b></li>
      <li style={late(ok ? 1.85 : 1.3)}><b>Transfer<i className="late" style={late(ok ? 1.95 : 1.4)}>{ok ? 'done' : 'not run'}</i></b></li>
    </ol>
  )
}

/** One step of the story, as an instrument would show it. Plays when it comes into view, and again when pointed at. */
export function StepFigure({ kind, after }: { kind: StepKind; after: number }) {
  const { box, state, again } = usePlay<HTMLDivElement>(after)
  return (
    <div ref={box} className={`fx ${TONE[kind]}`} data-state={state} onPointerEnter={again}>
      {kind === 'approve' && <>
        <div className="fx-h"><b>Tarn Swap</b><span>14 Dec</span></div>
        <CodeMap mode="read" state={state} />
        <Rows from={1.5} rows={[['code', '7f3a…c21e', 'good'], ['slot', '471200388'], ['key', 'one wallet']]} />
      </>}
      {kind === 'change' && <>
        <div className="fx-h"><b>Tarn Swap</b><span>02:14</span></div>
        <CodeMap mode="change" state={state} />
        <Rows from={1.2} rows={[['code', 'b90d…44e7', 'hot'], ['slot', '473318204', 'hot'], ['address', 'the same']]} />
      </>}
      {(kind === 'stop' || kind === 'again') && <>
        <div className="fx-h"><b>Your transaction</b><span>{kind === 'stop' ? '09:30' : '09:41'}</span></div>
        <Transaction ok={kind === 'again'} />
        <Rows from={kind === 'stop' ? 1.5 : 2.2} rows={kind === 'stop' ? [['result', 'failed', 'bad'], ['money moved', 'none']] : [['result', 'landed', 'good'], ['lock', 'new code']]} />
      </>}
      {kind === 'read' && <>
        <div className="fx-h"><b>What changed</b><span>1 of 23</span></div>
        <CodeMap mode="diff" state={state} from={3} rows={7} />
        <div className="df">
          <div>instructions</div>
          <div className="add late" style={late(0.4)}>+ set_fee_rate</div>
          <div className="add late" style={late(0.65)}>+ set_fee_wallet</div>
          <div>accounts of swap</div>
          <div className="add late" style={late(0.9)}>+ fee_wallet</div>
        </div>
        <p className="fx-say late" style={late(1.4)}>Every swap now takes <mark>a new fee</mark>, paid to a wallet the key holder picks.</p>
      </>}
    </div>
  )
}
