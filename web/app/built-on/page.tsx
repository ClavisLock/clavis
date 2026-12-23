import type { AppDetail, BaseApp } from 'clavis-sdk'
import type { Metadata } from 'next'
import Link from 'next/link'
import { AppName, Holder, nameOf, NoEngine, PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { Links } from '@/components/Links'
import { Ago } from '@/components/Time'
import { number } from '@/lib/format'
import { app, bases } from '@/lib/server'

export const metadata: Metadata = { title: 'Built on each other', description: 'Which Solana apps rely on which others, and who can change the ones underneath.' }
export default async function Page({ searchParams }: { searchParams: Promise<{ app?: string | string[] }> }) {
  const list = await bases(30)
  const asked = (await searchParams).app
  const pick = typeof asked === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(asked) ? asked : list?.[0]?.program
  const r = pick ? await app(pick) : null
  const detail: AppDetail | null = r?.ok ? r.value : null
  const most = Math.max(1, ...(list ?? []).map(b => b.apps))
  return (
    <>
      <PageHead label="Built on each other" title="One app changes, many run it." lead="Solana apps call each other. When the one underneath gets new code, every app on top of it runs that code too. These are the ones most others rest on." group="watch" />
      {!list?.length ? <section className="band tight"><div className="wrap"><NoEngine what="this page" /></div></section> : (
        <>
          {detail && (
            <section className="band paper tight">
              <div className="wrap">
                <div className="split-h"><h2 className="h2s">{nameOf(detail)}</h2><Link className="btn btn-line sm" href={`/apps/${detail.program}`}>Everything about it</Link></div>
                <Boundary><Links app={detail} uses={detail.uses.filter(u => u.seen > 0 || u.key).slice(0, 10)} usedBy={detail.usedBy.slice(0, 10)} /></Boundary>
              </div>
            </section>
          )}
          <section className="band tight">
            <div className="wrap">
              <div className="panel">
                <div className="c-bar"><span>Apps that others are built on</span><span>Seen in the blocks Clavis read, and in the code of the apps</span></div>
                <ul>
                  {list.map((b: BaseApp) => (
                    <li key={b.program} className={`brow${b.program === pick ? ' sel' : ''}`}>
                      <div className="who"><AppName app={b} /></div>
                      <div className="meter"><i style={{ width: `${(b.apps / most) * 100}%` }} /><b>{number(b.apps)} apps</b></div>
                      <div className="cell2"><span className="label">Can be changed by</span><Holder holder={b.key} small /></div>
                      <div className="cell2"><span className="label">Code last changed</span><b>{b.deployedAt ? <Ago at={b.deployedAt} /> : 'Being read'}</b></div>
                      <Link className="btn btn-line sm" href={`/built-on?app=${b.program}`} scroll={false}>Show</Link>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>
        </>
      )}
    </>
  )
}
