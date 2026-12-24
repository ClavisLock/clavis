import type { Metadata } from 'next'
import Link from 'next/link'
import { NoEngine, PageHead } from '@/components/bits'
import { month } from '@/lib/format'
import { levels } from '@/lib/server'
import { coins } from '@/lib/levels'
import type { WallEntry } from 'clavis-sdk'

export const metadata: Metadata = { title: 'Keystone wall', description: 'The names of holders at the highest level of $CLAVIS, cut into stone.' }
/** How wide the stones of a row are, in twelfths. Rows are laid one after the other, so joints never line up. */
const ROWS = [[4, 5, 3], [3, 4, 5], [5, 3, 4], [2, 5, 5]]
const year = (s: number) => new Date(s * 1000).getUTCFullYear()
export default async function Page() {
  const l = await levels()
  const names = l?.wall ?? []
  const stones: { w: number; name: WallEntry | null }[] = []
  // names go to the middle of the wall first, and there is always room for more
  const rows = Math.max(5, Math.ceil(names.length / 2) + 2)
  for (let r = 0; r < rows; r++) for (const w of ROWS[r % ROWS.length]!) stones.push({ w, name: null })
  const order = stones.map((_, i) => i).filter(i => i >= 3 && stones[i]!.w > 2).sort((a, b) => (a % 3 === 1 ? 0 : 1) - (b % 3 === 1 ? 0 : 1) || a - b)
  names.forEach((n, i) => { const at = order[i]; if (at !== undefined) stones[at]!.name = n })
  const top = l?.levels.find(x => x.level === 'keystone')
  return (
    <>
      <PageHead label="Keystone wall" title="The stone at the top holds the others." lead={`Holders at the highest level can put a name here. ${top ? `Keystone starts at ${coins(top.amount)} $CLAVIS.` : ''}`} group="holders" photo="bolt" />
      <section className="band tight">
        <div className="wrap">
          {!l ? <NoEngine what="the wall" /> : (
            <div className="stones">
              {stones.map((s, i) => (
                <div key={i} className={`stone s${(i * 7) % 5}${s.name ? ' cut' : ''}`} style={{ gridColumn: `span ${s.w}` }}>
                  {s.name && (s.name.card ? <Link href={`/card/${s.name.card}`}><b>{s.name.name}</b><small>since {month(s.name.since)} {year(s.name.since)}</small></Link> : <span><b>{s.name.name}</b><small>since {month(s.name.since)} {year(s.name.since)}</small></span>)}
                </div>
              ))}
            </div>
          )}
          <div className="split-h wall-f"><p className="lead">{names.length ? 'A name stays as long as the wallet holds the level.' : 'No name is cut yet. The wall is ready for the first one.'} No wallet address is shown.</p><div className="cta"><Link className="btn btn-ink" href="/holder">Put a name here</Link><Link className="tlink" href="/token">The four levels</Link></div></div>
        </div>
      </section>
    </>
  )
}
