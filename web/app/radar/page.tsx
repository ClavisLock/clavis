import type { Metadata } from 'next'
import Link from 'next/link'
import { NoEngine, PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { RadarBoard } from '@/components/levels/Radar'
import { keys, radar } from '@/lib/server'

export const metadata: Metadata = { title: 'Launch radar', description: 'New Solana apps from the keys of teams people know, and upgrade keys that move.' }
export default async function Page() {
  const [r, k] = await Promise.all([radar(), keys()])
  return (
    <>
      <PageHead label="Launch radar" title="See what known teams start next." lead="A team often deploys its next app with the key it already uses. Clavis knows those keys, so a new app shows up here before anybody talks about it." group="holders" photo="bolt" />
      {!r && !k ? <section className="band tight"><div className="wrap"><NoEngine what="the radar" /></div></section> : <Boundary><RadarBoard radar={r} keys={k} /></Boundary>}
      <section className="band tight">
        <div className="wrap">
          <h2 className="h2s">How a team is known</h2>
          <ol className="how-l four">
            <li><b>An app with a name</b><p>The key can change an app that has a public name, from a list, its security contact or its interface.</p></li>
            <li><b>That people use</b><p>Clavis has seen calls to that app in the blocks it reads.</p></li>
            <li><b>The same key signs</b><p>New app means that this key signed the deploy. If an app was only handed to the key, the entry says so.</p></li>
            <li><b>No opinion</b><p>New does not mean good. A known key can be stolen or make mistakes. Look before you use anything.</p></li>
          </ol>
          <p className="after">From Gate up both lists come without the delay and with alerts. Keystone can read them as a stream. <Link className="tlink" href="/token">The four levels</Link></p>
        </div>
      </section>
    </>
  )
}
