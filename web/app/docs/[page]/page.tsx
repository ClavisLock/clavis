import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageHead } from '@/components/bits'
import { Code } from '@/components/Code'
import { API } from '@/lib/config'
import { DOCS, ORDER, readDoc, titleOf } from '@/lib/docs'

type Props = { params: Promise<{ page: string }> }
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { page } = await params
  const d = readDoc(page)
  return d ? { title: `${d.title}, docs`, ...(d.lead ? { description: d.lead } : {}) } : {}
}
export default async function Page({ params }: Props) {
  const { page } = await params
  const d = readDoc(page)
  if (!d) notFound()
  const at = ORDER.indexOf(page)
  const uses = d.parts.some(p => p.kind === 'code' && p.text.includes('$CLAVIS_API'))
  return (
    <>
      <PageHead label="Docs" title={d.title} lead={d.lead || undefined} group="build" photo="bolt" />
      <section className="band tight">
        <div className="wrap docs">
          <nav className="dnav" aria-label="Docs">
            {DOCS.map(([part, list]) => <div key={part}><span className="label">{part}</span>{list.map(s => <Link key={s} href={`/docs/${s}`} aria-current={s === page ? 'page' : undefined}>{titleOf(s)}</Link>)}</div>)}
          </nav>
          <article className="doc">
            {uses && <><p>The examples on this page use the address of this engine.</p><Code lang="bash" text={`export CLAVIS_API=${API}`} /></>}
            {d.parts.map((p, i) => (p.kind === 'code' ? <Code key={i} text={p.text} lang={p.lang} /> : p.kind === 'h2' ? <h2 key={i} id={p.id}>{p.text}</h2> : <div key={i} dangerouslySetInnerHTML={{ __html: p.html }} />))}
            <div className="dnext">
              {at > 0 && <Link href={`/docs/${ORDER[at - 1]}`}><small>Before</small><b>{titleOf(ORDER[at - 1]!)}</b></Link>}
              {at < ORDER.length - 1 && <Link className="r" href={`/docs/${ORDER[at + 1]}`}><small>Next</small><b>{titleOf(ORDER[at + 1]!)}</b></Link>}
            </div>
          </article>
          {d.heads.length > 1 && <nav className="toc" aria-label="On this page"><span className="label">On this page</span>{d.heads.map(h => <a key={h.id} href={`#${h.id}`}>{h.text}</a>)}</nav>}
        </div>
      </section>
    </>
  )
}
