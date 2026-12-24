import type { AppLabel, ChangeLevel, FeedEvent, KeyHolder } from 'clavis-sdk'
import Link from 'next/link'
import { cap, length, number, short } from '@/lib/format'
import { GROUPS, type Group } from '@/lib/nav'
import { GroupLinks } from './GroupLinks'

/** The top of every page: title, a sentence, and the wall and the gate from the front page behind it. */
export function PageHead({ label, title, lead, group, photo = 'gate', children }: { label: string; title: React.ReactNode; lead?: React.ReactNode; group?: Group; photo?: 'gate' | 'bolt'; children?: React.ReactNode }) {
  return (
    <section className={`phead ph-${photo}`}>
      <div className="pic" aria-hidden="true"><i className="only-day" /><i className="only-night" /></div>
      <div className="wrap">
        <p className="label">{label}</p>
        <h1>{title}</h1>
        {lead && <p className="lead">{lead}</p>}
        {children}
      </div>
      {group && <GroupLinks links={GROUPS[group]} />}
    </section>
  )
}

export const nameOf = (a: AppLabel) => a.name ?? short(a.program)

/** An app by name, with the address beside it. Without a public name only the address is shown. */
export function AppName({ app, plain }: { app: AppLabel; plain?: boolean }) {
  const body = app.name ? <><b>{app.name}</b><small className="mono">{short(app.program)}</small></> : <b className="mono addr">{short(app.program)}</b>
  return plain ? <span className="appn">{body}</span> : <Link className="appn" href={`/apps/${app.program}`} title={app.program}>{body}</Link>
}

const LEVEL: Record<ChangeLevel, string> = { same: 'Same code', control: 'Control changed', interface: 'Instructions changed', behaviour: 'Behaviour changed', logic: 'Logic changed', rebuild: 'Rebuilt', unknown: 'Not compared' }
const KIND: Record<FeedEvent['kind'], string> = { change: 'New code', new: 'First deploy', key: 'Key moved', frozen: 'Key removed', closed: 'Closed', upload: 'Early warning', settings: 'Settings changed' }
export const levelText = (l: ChangeLevel) => LEVEL[l]

export function EventTag({ event: e }: { event: FeedEvent }) {
  if (e.kind === 'upload') return <span className="tag w">{KIND.upload}</span>
  if (e.kind === 'key' || e.kind === 'frozen' || e.kind === 'settings') return <span className="tag k">{KIND[e.kind]}</span>
  if (e.kind === 'change' && e.state === 'working') return <span className="tag">Reading</span>
  if (e.kind === 'change' && e.level && e.level !== 'unknown') return <span className={`tag l-${e.level}`}>{LEVEL[e.level]}</span>
  return <span className="tag">{KIND[e.kind]}</span>
}

const SOLO = 5
/** Who can change an app, drawn as people who have to sign. */
export function Holder({ holder, small }: { holder: KeyHolder | null; small?: boolean }) {
  if (!holder) return <span className="holder"><span>Not known yet</span></span>
  const [needed, members] = holder.kind === 'team' ? [holder.needed, holder.members] : holder.kind === 'nobody' ? [0, SOLO] : [1, 1]
  const dots = Math.min(members, 12)
  const title = holder.kind === 'team' ? `Team wallet, ${needed} of ${members}` : holder.kind === 'nobody' ? 'Nobody' : holder.kind === 'wallet' ? 'One wallet' : 'Another program'
  return (
    <span className={`holder ${holder.kind}`}>
      {holder.kind !== 'program' && <em aria-hidden="true">{Array.from({ length: dots }, (_, i) => <i key={i} className={i < needed ? 's' : ''} />)}</em>}
      <span>
        <b>{title}</b>
        {!small && holder.kind === 'team' && holder.delaySeconds > 0 && <small>after a wait of {length(holder.delaySeconds)}</small>}
        {!small && holder.kind === 'wallet' && <small>one person can replace the code alone</small>}
        {!small && holder.kind === 'nobody' && <small>this code can never change</small>}
        {!small && holder.kind === 'program' && <small>{holder.text}</small>}
      </span>
    </span>
  )
}

export function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return <div className="fact"><dt>{name}</dt><dd>{children}</dd></div>
}

/** Shown where the engine could not be asked. It says so instead of showing an empty page. */
export function NoEngine({ what }: { what: string }) {
  return (
    <div className="quiet">
      <b>{cap(what)} cannot be shown right now.</b>
      <p>The Clavis engine does not answer. The lock does not need it, so your approvals and locked transactions work as always.</p>
      <Link className="tlink" href="/status">Status</Link>
    </div>
  )
}
export const count = number
