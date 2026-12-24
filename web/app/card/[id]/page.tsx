import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { NoEngine, PageHead } from '@/components/bits'
import { LevelGate } from '@/components/levels/LevelGate'
import { day } from '@/lib/format'
import { adds } from '@/lib/levels'
import { card, levels } from '@/lib/server'

type Props = { params: Promise<{ id: string }> }
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = await card((await params).id)
  if (!c.ok) return { title: 'Holder card' }
  const title = c.value.name ? `${c.value.name}, ${c.value.title}` : `${c.value.title} holder`
  const description = `A holder of $CLAVIS at the level ${c.value.title}.`
  return { title, description, openGraph: { title, description, siteName: 'Clavis', type: 'website' }, robots: { index: false } }
}
export default async function Page({ params }: Props) {
  const [c, l] = await Promise.all([card((await params).id), levels()])
  if (!c.ok && c.status === 404) notFound()
  if (!c.ok) return <><PageHead label="Holder card" title="A holder of $CLAVIS" /><section className="band tight"><div className="wrap"><NoEngine what="this card" /></div></section></>
  const v = c.value
  const level = l?.levels.find(x => x.level === v.level)
  return (
    <>
      <section className={`cardp c-${v.level}`}>
        <div className="wrap">
          <div className="cp-t"><p className="label">Holder card</p><h1>{v.name ?? v.title}</h1><p className="lead">{v.name ? `${v.title}. ` : ''}Holds $CLAVIS at this level since {day(v.since)}.</p><div className="cta"><Link className="btn btn-saffron" href="/token">The four levels</Link><Link className="tlink" href="/">What Clavis does</Link></div></div>
          <LevelGate level={v.level} />
        </div>
      </section>
      {level && (
        <section className="band tight"><div className="wrap"><h2 className="h2s">What {v.title} adds</h2><ul className="told lv-told">{adds(level).map(([t, x]) => <li key={t}><b>{t}</b><p>{x}</p></li>)}</ul><p className="mut">The lock, the feed and the wallet check are free for everybody. $CLAVIS is a token, not a promise. Its price can fall to zero.</p></div></section>
      )}
    </>
  )
}
