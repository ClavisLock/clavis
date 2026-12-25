'use client'
import { type AppDetail, type ChangeDetail, type ChangeLevel, describeStatus, type VersionDifference } from 'clavis-sdk'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { removeApproval, useApprovals } from '@/lib/approvals'
import { api } from '@/lib/client'
import { cap, plural, short } from '@/lib/format'
import { fine, useChecks } from '@/lib/status'
import { ApproveButtons, RuleButton } from '../Approve'
import { Fact, Holder, levelText } from '../bits'
import { Differences, Explained } from '../Explained'
import { Changes } from '../Settings'
import { Ago } from '../Time'
import { Bar, Door } from './Frame'

/** undefined while it is on its way, null when it could not be read. */
function useLoad<T>(key: string, load: () => Promise<T | null>, every = 0): T | null | undefined {
  const [got, set] = useState<{ key: string; value: T | null } | null>(null)
  useEffect(() => {
    if (!key) return
    let here = true
    const run = () => load().then(value => here && set({ key, value }), () => here && set(g => (g?.key === key ? g : { key, value: null })))
    void run()
    const t = every ? setInterval(run, every) : undefined
    return () => {
      here = false
      clearInterval(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, every])
  return got?.key === key ? got.value : undefined
}

function Explain({ label = 'What changed', headline, level, explanation, comparison, from, to }: { label?: string; headline: string; level: ChangeLevel | null } & Pick<ChangeDetail, 'explanation' | 'comparison' | 'from' | 'to'>) {
  return (
    <>
      <div className="pwhat">
        <p className="label">{label}</p>
        <h2>{cap(headline)}</h2>
        {level && level !== 'unknown' && <span className={`tag l-${level}`}>{levelText(level)}</span>}
      </div>
      {explanation && <Explained explanation={explanation} />}
      {comparison && <details className="pmore"><summary>Side by side</summary><Differences comparison={comparison} from={from} to={to} /></details>}
    </>
  )
}

/** One app: what somebody approved, what it runs now, what is different, and the two buttons. `event` is there when a message was opened. */
export function AppScreen({ program, event }: { program: string; event?: ChangeDetail }) {
  const all = useApprovals()
  const mine = useMemo(() => all?.filter(a => a.program === program) ?? null, [all, program])
  const { checks, error, again } = useChecks(mine)
  const a = mine?.[0]
  const c = checks?.[0]
  const shut = !!c && !fine(c.status)
  const app = useLoad<AppDetail>(program, () => api.app(program), 60_000)
  const name = a?.name ?? app?.name ?? event?.event.app.name ?? null
  const kind = c?.status.status
  const now = c?.state.slot ?? app?.slot ?? null
  const code = shut && a && now && now !== a.slot && (kind === 'changed' || kind === 'waiting')
  const difference = useLoad<VersionDifference>(code ? `${program}:${a.slot}:${now}` : '', () => api.compare(program, a!.slot, now!, 90))
  const moved = c?.state.settings?.changes ?? []
  const values = a?.settings?.accounts.reduce((n, x) => n + a.settings!.types[x.type]!.fields.length, 0) ?? 0
  const [kept, keep] = useState(false)
  const e = event?.event

  const facts = (
    <dl className="pfacts">
        {a && <Fact name="You approved"><span className="mono">{short(a.codeHash)}</span></Fact>}
        {(app?.codeHash || kind === 'same') && <Fact name="Code now"><span className={`mono${code ? ' new' : ''}`}>{short(kind === 'same' ? a!.codeHash : code && difference ? difference.to.hash : app!.codeHash!)}</span></Fact>}
        {app?.deployedAt && <Fact name="Code went live"><Ago at={app.deployedAt} /></Fact>}
        <Fact name="Can be changed by"><Holder holder={app?.key ?? null} small /></Fact>
        {a && <Fact name="Settings">{moved.length ? <span className="new">{moved.length} changed</span> : values ? `${plural(values, 'value')} locked` : 'not locked'}</Fact>}
        {a && <Fact name="Your rule"><RuleButton approval={a} /></Fact>}
    </dl>
  )

  return (
    <>
      <Bar back title={name ?? short(program)} />
      <Door small open={!!a && !!c && !shut} {...(shut ? { bar: kind === 'settings' ? 'Settings changed' : kind === 'key-moved' ? 'Key moved' : kind === 'expired' ? 'Run out' : kind === 'closed' ? 'Closed' : 'Code changed' } : {})} />
      <section className="phead2">
        <h1>{name ?? short(program)}</h1>
        <p>{!all ? '' : error ? <>Solana did not answer. <button className="tlink" onClick={again}>Try again</button></> : !a ? 'You have not approved this app yet.' : !c ? 'Asking Solana which code it runs.' : shut ? <><b className="no">{describeStatus(c.status)}</b> Your transactions with it stop.</> : values && c.state.settings ? 'The code and the settings are the ones you approved.' : describeStatus(c.status)}</p>
      </section>
      {!shut && facts}
      {moved.length > 0 && <section className="psec"><p className="label">{code ? 'New settings' : 'What changed'}</p><Changes list={moved.slice(0, 12)} more={moved.length - 12} wide /></section>}
      {code && (
        <section className="psec">
          {difference === undefined ? <div className="pwait"><i /><b>Reading both versions</b><p>Clavis takes the old and the new code apart. For a large app this can take a minute.</p></div>
            : difference === null ? <div className="pwait"><b>The two versions could not be compared</b><p>The older code was not saved in time. The lock works all the same, and you can wait until more is known.</p></div>
            : <Explain {...(moved.length ? { label: 'New code' } : {})} headline={difference.explanation.headline} level={difference.level} explanation={difference.explanation} comparison={difference.comparison} from={difference.from} to={difference.to} />}
        </section>
      )}
      {e && !code && !moved.length && (
        <section className="psec">
          {e.kind === 'change' ? <Explain headline={e.headline} level={e.level} explanation={event.explanation} comparison={event.comparison} from={event.from} to={event.to} /> : <><p className="label">What changed</p><div className="pwhat"><h2>{e.headline}</h2></div>{e.settings?.length ? <Changes list={e.settings} wide /> : <p>{e.summary}</p>}</>}
          {e.kind === 'change' && !event.explanation && <p>{e.state === 'working' ? 'Clavis is reading both versions now. This screen fills in on its own.' : 'The version before this one was not saved, so there is nothing to compare.'}</p>}
        </section>
      )}
      {shut && facts}
      {!e && !shut && app?.last && <section className="psec"><h2>Last change</h2><ul className="plist"><li><Link className="prow" href={`/app/changes/${app.last.id}`}><span className="who"><b>{app.last.headline}</b><small><Ago at={app.last.time} /></small></span></Link></li></ul></section>}
      {a && !shut && <p className="pfoot"><button className="tlink quiet-l" onClick={() => removeApproval(program)}>Take this app off my list</button></p>}

      {all && (!a || shut) && kind !== 'closed' && (
        <div className="pact">
          {kept ? <p>It stays shut. Your transactions with {name ?? 'this app'} stop until you decide otherwise. <button className="tlink" onClick={() => keep(false)}>Decide now</button></p> : (
            <>
              {shut && <button className="btn btn-line" onClick={() => keep(true)}>Keep it shut</button>}
              {kind === 'waiting' ? null : <ApproveButtons program={program} name={name} slot={now} {...(a ? { again: a } : {})} onlySettings={kind === 'settings'} />}
            </>
          )}
        </div>
      )}
      {kind === 'closed' && <div className="pact"><button className="btn btn-line" onClick={() => removeApproval(program)}>Take it off my list</button></div>}
    </>
  )
}

export function ChangeScreen({ id }: { id: number }) {
  const [every, slow] = useState(8000)
  const got = useLoad<ChangeDetail>(String(id), async () => {
    const r = await api.change(id)
    if (r.event.state !== 'working') slow(0)
    return r
  }, every)
  if (got) return <AppScreen program={got.event.app.program} event={got} />
  return (
    <>
      <Bar back title="A change" />
      <section className="phead2"><h1>{got === undefined ? 'One moment' : 'This change could not be read'}</h1><p>{got === undefined ? 'The change is being fetched.' : 'The Clavis engine does not answer right now. Your lock does not need it.'}</p></section>
    </>
  )
}
