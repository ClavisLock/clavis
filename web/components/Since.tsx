import type { AppSummary } from 'clavis-sdk'
import Link from 'next/link'
import { KNOWN } from '@/lib/config'
import { clock, day, month, moment, number } from '@/lib/format'

const LANES = [
  { down: false, h: 58 },
  { down: true, h: 70 },
  { down: false, h: 100 },
  { down: true, h: 108 },
]
const WIDTH = 11.5

/** When well known apps last changed their code, read from Solana. The line under them starts in the month of the oldest one. */
export function Since({ apps, freshDay, checked }: { apps: AppSummary[]; freshDay: number; checked: number }) {
  const list = KNOWN.flatMap(([program, name]) => {
    const a = apps.find(x => x.program === program)
    return a?.deployedAt ? [{ ...a, title: name, at: a.deployedAt }] : []
  }).sort((a, b) => b.at - a.at)
  if (list.length < 3) return null
  const oldest = new Date(list.at(-1)!.at * 1000)
  // very old ones would press everything else together
  const start = Math.max(Date.UTC(oldest.getUTCFullYear(), oldest.getUTCMonth(), 1) / 1000, checked - 400 * 86_400)
  const span = checked - start
  const place = (t: number) => Math.max(0.6, ((t - start) / span) * 98.6)
  const months: number[] = []
  for (let d = new Date(start * 1000); d.getTime() / 1000 < checked; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) months.push(d.getTime() / 1000)
  const used: [number, number][][] = LANES.map(() => [])
  const marks = [...list].reverse().map(a => {
    const x = place(a.at)
    const right = x > 45
    const box: [number, number] = right ? [x - WIDTH, x] : [x, x + WIDTH]
    const free = LANES.findIndex((_, i) => used[i]!.every(([l, r]) => box[1] < l || box[0] > r))
    const lane = free < 0 ? 0 : free
    used[lane]!.push(box)
    return { a, x, right, lane: LANES[lane]! }
  })
  const open = list.filter(a => a.key && a.key.kind !== 'nobody').length
  return (
    <div className="since" data-r>
      <div className="since-h">
        <h3>When {['', '', '', 'three', 'four', 'five', 'six'][list.length]} well known Solana apps last changed their code</h3>
        <span className="label">Read from Solana {moment(checked)}</span>
      </div>
      <div className="axis" aria-hidden="true">
        <div className="ln" />
        {months.map((m, i) => (months.length > 9 && i % 2 ? null : <div key={m} className="mo" style={{ left: `${place(m) <= 0.6 ? 0 : place(m)}%` }}><span>{month(m)}{i === 0 ? ` ${new Date(m * 1000).getUTCFullYear()}` : ''}</span></div>))}
        {marks.map(({ a, x, right, lane }) => (
          <div key={a.program} className={`ev${lane.down ? ' dn' : ''}${right ? ' ra' : ' la'}`} style={{ left: `${x}%`, '--h': `${lane.h}px` } as React.CSSProperties}><div><b>{a.title}</b><small>{day(a.at).replace(/ \d{4}$/, '')} {clock(a.at)}</small></div></div>
        ))}
      </div>
      <ol className="reg" style={{ '--n': list.length } as React.CSSProperties}>
        {list.map(a => {
          const days = Math.floor((checked - a.at) / 86_400)
          return (
            <li key={a.program}>
              <Link className="nm" href={`/apps/${a.program}`}>{a.title}</Link>
              <div className="dt">{day(a.at)}<br /><span>{clock(a.at)} UTC</span></div>
              <div className="ago"><b>{days < 1 ? 'Today' : `${number(days)} ${days === 1 ? 'day' : 'days'}`}</b>{days < 1 ? 'less than a day ago' : 'ago'}</div>
              <div className="yes"><span>Can be changed by</span><b>{a.key?.kind === 'team' ? `${a.key.needed} of ${a.key.members}` : a.key?.kind === 'wallet' ? 'One wallet' : a.key?.kind === 'nobody' ? 'Nobody' : 'A program'}</b></div>
            </li>
          )
        })}
      </ol>
      <div className="facts">
        <div className="big"><b>{number(freshDay)}</b><span>apps on Solana got new code in the last 24 hours</span></div>
        <p><strong>A code change is normal.</strong> Apps get fixes and new features that way. The gap is on your side. A key holder can replace the code at any time, and your next transaction simply runs whatever is there.{open === list.length ? ` All ${list.length} apps above can still be changed.` : ''}</p>
      </div>
    </div>
  )
}
