import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { EventTag, Fact, Holder, levelText, nameOf, NoEngine, PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { Differences, Explained, Tests } from '@/components/Explained'
import { HolderFirst } from '@/components/HolderFirst'
import { Refresh } from '@/components/Refresh'
import { Changes } from '@/components/Settings'
import { YourLock } from '@/components/YourLock'
import { cap, length, moment, short } from '@/lib/format'
import { change } from '@/lib/server'

type Props = { params: Promise<{ id: string }> }
const load = async (p: Props['params']) => {
  const { id } = await p
  if (!/^\d{1,12}$/.test(id)) notFound()
  const r = await change(id)
  if (!r.ok && r.status === 404) notFound()
  return r
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const r = await load(params)
  return r.ok ? { title: `${nameOf(r.value.event.app)}. ${r.value.event.headline}`, description: r.value.event.summary } : { title: 'A change' }
}
export default async function Page({ params }: Props) {
  const r = await load(params)
  if (!r.ok) return <><PageHead label="A change" title="What changed" group="watch" /><section className="band tight"><div className="wrap"><NoEngine what="this change" /></div></section></>
  const { event: e, explanation, comparison, tests, from, to } = r.value
  const name = nameOf(e.app)
  const code = e.kind === 'change'
  return (
    <>
      <PageHead label={moment(e.time)} title={code ? `${name} changed its code` : `${name}. ${e.headline}`} group="watch">
        <p className="lead">{code ? cap(e.headline) : e.summary}</p>
        <p className="tags"><EventTag event={e} /><Link className="tlink" href={`/apps/${e.app.program}`}>Everything about {name}</Link></p>
      </PageHead>
      <section className="band tight">
        <div className="wrap">
          <div className="two">
            <div className="main">
              <Boundary>
                {explanation ? <Explained explanation={explanation} /> : code ? (
                  <div className="quiet">
                    <b>{e.state === 'working' ? 'Clavis is reading both versions now.' : 'There is no older version to compare with.'}</b>
                    <p>{e.state === 'working' ? 'The older version is put together from its public upload, which can take some minutes. This page fills in on its own.' : 'The version before this one was not saved and could not be put together from its upload. The lock works all the same.'}</p>
                    {e.state === 'working' && <HolderFirst program={e.app.program} />}
                    {e.state === 'working' && <Refresh every={8} />}
                  </div>
                ) : e.settings?.length ? (
                  <div className="sets">
                    <h2 className="h2s">Before and after</h2>
                    <Changes list={e.settings} wide />
                    <p className="set-n">The code of {name} is the same. If you approved it with its settings, your transactions with it stop until you approve the new ones.</p>
                  </div>
                ) : <div className="quiet"><b>{e.headline}</b><p>{e.summary}</p></div>}
              </Boundary>
            </div>
            <div className="side">
              <Boundary><YourLock program={e.app.program} name={e.app.name} slot={code || e.kind === 'settings' ? null : e.slot} reading={code} /></Boundary>
              <dl className="facts-l">
                {code && e.level && e.level !== 'unknown' && <Fact name="Kind of change"><Link href="/docs/changes">{levelText(e.level)}</Link></Fact>}
                <Fact name={e.kind === 'settings' ? (e.timeExact ? 'Changed' : 'Seen') : 'Went live'}>{moment(e.time)}</Fact>
                {e.settings?.[0] && <Fact name="Kept in"><a className="tlink mono" href={`https://explorer.solana.com/address/${e.settings[0].account}`} rel="noreferrer">{short(e.settings[0].account)}</a></Fact>}
                {e.uploadedAt && code && <Fact name="First uploaded">{e.time - e.uploadedAt < 5 ? 'right before' : `${length(e.time - e.uploadedAt)} earlier`}</Fact>}
                {e.handedAt && code && <Fact name="Handed to the key">{length(e.time - e.handedAt)} earlier</Fact>}
                {(e.key.from || e.kind === 'key' || e.kind === 'frozen') && <Fact name="Key before"><Holder holder={e.key.from} small /></Fact>}
                {e.key.to && <Fact name={e.kind === 'key' ? 'Key now' : 'Key holder'}><Holder holder={e.key.to} /></Fact>}
                {e.signature && <Fact name="Transaction"><a className="tlink" href={`https://explorer.solana.com/tx/${encodeURIComponent(e.signature)}`} rel="noreferrer">See it on Solana</a></Fact>}
                {e.kind !== 'settings' && <Fact name="Noticed">{e.seen ? `${length(e.seen - e.time)} after` : 'later, from the history of the app'}</Fact>}
              </dl>
            </div>
          </div>
        </div>
      </section>
      {comparison && <section className="band paper tight"><div className="wrap"><h2 className="h2s">Side by side</h2><Boundary><Differences comparison={comparison} from={from} to={to} /></Boundary></div></section>}
      {tests.length > 0 && <section className="band tight"><div className="wrap"><Boundary><Tests tests={tests} /></Boundary></div></section>}
    </>
  )
}
