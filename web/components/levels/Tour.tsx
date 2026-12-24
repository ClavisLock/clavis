import Link from 'next/link'
import { plural } from '@/lib/format'
import { keys, levels, radar } from '@/lib/server'
import { AppName, nameOf, NoEngine } from '../bits'
import { Ago } from '../Time'

/** What the levels do, told with what is public right now. For everybody who is not signed in. */
export async function Tour() {
  const [l, r, k] = await Promise.all([levels(), radar(), keys()])
  if (!l && !r) return <NoEngine what="what the levels do" />
  const new1 = r?.items.slice(0, 4) ?? []
  const move = k?.items.slice(0, 4) ?? []
  return (
    <div className="tour">
      <div className="panel">
        <div className="c-bar"><span>Tested on real transactions</span><Link href="/holder/tests">Tests</Link></div>
        {l?.tested.length ? <ul>{l.tested.slice(0, 4).map(t => <li key={t.event} className="mrow"><div><AppName app={t.app} plain /><small>New code <Ago at={t.time} /></small></div><Link className="tlink" href={`/changes/${t.event}`}>{t.same} of {t.ran} the same</Link></li>)}</ul> : <div className="quiet in"><p>Old and new code, run on the same transactions.</p></div>}
      </div>
      <div className="panel">
        <div className="c-bar"><span>From the radar</span><Link href="/radar">Launch radar</Link></div>
        {new1.length ? <ul>{new1.map(i => <li key={i.id} className="mrow"><div><b>{i.kind === 'code' ? 'New code waits' : i.count > 1 ? plural(i.count, 'new app') : i.apps[0] ? nameOf(i.apps[0].app) : 'A new app'}</b><small>Same key as {i.known[0] ? nameOf(i.known[0]) : 'a known app'}</small></div><Ago at={i.time} /></li>)}</ul> : <div className="quiet in"><p>New apps from the keys of known teams.</p></div>}
      </div>
      <div className="panel">
        <div className="c-bar"><span>From the key watch</span><Link href="/radar#keys">Key watch</Link></div>
        {move.length ? <ul>{move.map(i => <li key={i.id} className="mrow"><div><b>{i.apps[0] ? nameOf(i.apps[0]) : 'An app'}</b><small>{i.kind === 'removed' ? 'Nobody can change it any more' : i.kind === 'rules' ? 'Its team wallet has new rules' : 'Its key moved'}</small></div><Ago at={i.time} /></li>)}</ul> : <div className="quiet in"><p>Upgrade keys that move, the moment they do.</p></div>}
      </div>
    </div>
  )
}
