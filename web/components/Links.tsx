import type { AppLabel, AppLink } from 'clavis-sdk'
import { nameOf, AppName, Holder } from './bits'

const ROW = 66
/** Curves from every row on one side to the middle of the other. */
function Curves({ rows, height, flip, weights }: { rows: number; height: number; flip?: boolean; weights: number[] }) {
  const top = (height - rows * ROW) / 2
  const most = Math.max(1, ...weights)
  return (
    <svg className="curves" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => {
        const y = top + i * ROW + ROW / 2
        const m = height / 2
        return <path key={i} d={flip ? `M0 ${m}C55 ${m} 45 ${y} 100 ${y}` : `M0 ${y}C55 ${y} 45 ${m} 100 ${m}`} style={{ strokeWidth: 1 + 3 * Math.sqrt((weights[i] ?? 0) / most) }} />
      })}
    </svg>
  )
}
const Side = ({ list, title, none }: { list: AppLink[]; title: string; none: string }) => (
  <div className="lside">
    <span className="label">{title}</span>
    {list.length ? <ul>{list.map(l => <li key={l.app.program}><AppName app={l.app} /><Holder holder={l.key} small /></li>)}</ul> : <p className="mut">{none}</p>}
  </div>
)

export function Links({ app, uses, usedBy }: { app: AppLabel; uses: AppLink[]; usedBy: AppLink[] }) {
  const height = Math.max(uses.length, usedBy.length, 2) * ROW
  return (
    <div className="links" style={{ '--rows': height / ROW } as React.CSSProperties}>
      <Side list={usedBy} title="Apps that call it" none="No app was seen calling it." />
      <Curves rows={usedBy.length} height={height} weights={usedBy.map(u => u.seen)} />
      <div className="lmid"><b>{nameOf(app)}</b></div>
      <Curves rows={uses.length} height={height} weights={uses.map(u => u.seen)} flip />
      <Side list={uses} title="Apps it calls" none="It was not seen calling others." />
    </div>
  )
}
