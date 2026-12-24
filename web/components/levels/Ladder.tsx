import type { HolderLevel } from 'clavis-sdk'
import { adds, coins } from '@/lib/levels'
import { LevelGate } from './LevelGate'

/** The four levels next to each other. Each gate has everything of the one before it, and so has each level. */
export function Ladder({ levels }: { levels: HolderLevel[] }) {
  return (
    <ol className="ladder">
      {levels.map((l, i) => (
        <li key={l.level} className={`lvl c-${l.level}`} data-r style={{ '--d': `${i * 0.08}s` } as React.CSSProperties}>
          <div className="lv-pic"><LevelGate level={l.level} /></div>
          <div className="lv-h"><h3>{l.title}</h3><p><b>{coins(l.amount)}</b> $CLAVIS</p></div>
          <div className="lv-b">
            <span className="label">{i === 0 ? 'You get' : `All of ${levels[i - 1]!.title}, and`}</span>
            <ul>{adds(l).map(([t, x]) => <li key={t}><b>{t}</b><p>{x}</p></li>)}</ul>
          </div>
        </li>
      ))}
    </ol>
  )
}
