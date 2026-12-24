import type { Metadata } from 'next'
import Link from 'next/link'
import { NoEngine, PageHead } from '@/components/bits'
import { TestsPage } from '@/components/levels/Tests'
import { AppName } from '@/components/bits'
import { Ago } from '@/components/Time'
import { UploadRow } from '@/components/Uploads'
import { levels, uploads } from '@/lib/server'

export const metadata: Metadata = { title: 'Tests', description: 'New code tested on real transactions before it goes live, and deep tests on the apps you pick.' }
async function Shown() {
  const [l, u] = await Promise.all([levels(), uploads(60, true)])
  const waiting = u?.filter(x => x.app?.name).slice(0, 4) ?? []
  if (!l && !u) return <NoEngine what="the last tests" />
  return (
    <div className="hgrid">
      {!!l?.tested.length && <div className="panel"><div className="c-bar"><span>Live code, tested after every change</span><span>Public for everybody</span></div><ul>{l.tested.map(t => <li key={t.event} className="mrow"><div><AppName app={t.app} /><small>New code <Ago at={t.time} /></small></div><Link className="tlink" href={`/changes/${t.event}`}>{t.same} of {t.ran} the same</Link></li>)}</ul></div>}
      {waiting.length > 0 && <div className="panel"><div className="c-bar"><span>Waiting right now, tested early for Gate and Keystone</span><Link href="/early">All uploads</Link></div><ul>{waiting.map(x => <UploadRow key={x.address} upload={x} />)}</ul></div>}
    </div>
  )
}
export default async function Page() {
  const l = await levels()
  return (
    <>
      <PageHead label="Tests" title="New code, tried on real transactions." lead="Clavis runs what really happened on Solana again, on the code before and the code after. Nothing is sent." group="holders" photo="bolt" />
      <TestsPage levels={l?.levels ?? []} out={<Shown />} />
      <section className="band tight"><div className="wrap"><div className="three">
        <article><h3>What the same means</h3><p>The same coins moved and the same accounts were written. It does not say that nothing else could happen with other transactions.</p></article>
        <article><h3>When there is no result</h3><p>Some transactions need things that are gone by now, like a price of that second. They are counted, and never shown as passed.</p></article>
        <article><h3>Which app it is</h3><p>An upload is only tested when its texts and functions match one app. Otherwise the page says that it is for one of several.</p></article>
      </div></div></section>
    </>
  )
}
