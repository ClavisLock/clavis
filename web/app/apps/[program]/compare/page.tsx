import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { levelText, nameOf, NoEngine, PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { Differences, Explained } from '@/components/Explained'
import { Refresh } from '@/components/Refresh'
import { YourLock } from '@/components/YourLock'
import { plural, short } from '@/lib/format'
import { difference } from '@/lib/server'

export const metadata: Metadata = { title: 'Two versions compared' }
export default async function Page({ params, searchParams }: { params: Promise<{ program: string }>; searchParams: Promise<{ from?: string | string[]; to?: string | string[] }> }) {
  const { program } = await params
  const { from, to } = await searchParams
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(program) || typeof from !== 'string' || !/^\d{1,15}$/.test(from) || (to !== undefined && (typeof to !== 'string' || !/^\d{1,15}$/.test(to)))) notFound()
  const r = await difference(program, from, to)
  const back = <p className="tags"><Link className="tlink" href={`/apps/${program}`}>Everything about this app</Link></p>
  if (!r.ok || 'working' in r.value)
    return (
      <>
        <PageHead label="Two versions compared" title={`What changed in ${short(program)}`} group="watch">{back}</PageHead>
        <section className="band tight"><div className="wrap">
          {r.ok ? <div className="quiet"><Refresh every={6} /><b>Clavis is reading both versions now.</b><p>One of them is put together from its public upload. That can take some minutes, and this page fills in on its own.</p></div>
            : r.status === 404 ? <div className="quiet"><b>One of these versions is not saved.</b><p>It could not be put together from its public upload either. The newest change of the app may still be explained on its own page.</p><Link className="btn btn-line" href={`/apps/${program}#history`}>History of the app</Link></div>
            : <NoEngine what="this comparison" />}
        </div></section>
      </>
    )
  const d = r.value
  const name = nameOf(d.app)
  return (
    <>
      <PageHead label="Two versions compared" title={`What changed in ${name}`} lead={d.explanation.headline} group="watch">
        <p className="tags"><span className={`tag l-${d.level}`}>{levelText(d.level)}</span>{d.between > 1 && <span>{plural(d.between, 'deploy')} between them</span>}<Link className="tlink" href={`/apps/${program}`}>Everything about {name}</Link></p>
      </PageHead>
      <section className="band tight"><div className="wrap"><div className="two"><div className="main"><Boundary><Explained explanation={d.explanation} /></Boundary></div><div className="side"><Boundary><YourLock program={program} name={d.app.name} slot={d.to.slot} codeHash={d.to.hash} reading /></Boundary></div></div></div></section>
      <section className="band paper tight"><div className="wrap"><h2 className="h2s">Side by side</h2><Boundary><Differences comparison={d.comparison} from={d.from} to={d.to} /></Boundary></div></section>
    </>
  )
}
