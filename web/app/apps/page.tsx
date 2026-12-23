import type { Metadata } from 'next'
import { NoEngine, PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { AppRow } from '@/components/MyApps'
import { SearchBox } from '@/components/Search'
import { number } from '@/lib/format'
import { popular, status } from '@/lib/server'

export const metadata: Metadata = { title: 'All apps', description: 'Every Solana app whose code can change, who holds its key and when it last changed.' }
export default async function Page() {
  const [list, now] = await Promise.all([popular(60), status()])
  const n = (k: string) => list?.filter(a => a.key?.kind === k).length ?? 0
  return (
    <>
      <PageHead label="All apps" title="Who can change what you use." lead={now ? `${number(now.apps)} apps on Solana can be replaced or once could. Search one, or start with those that are used most.` : 'Search an app, or start with those that are used most.'} group="watch">
        <SearchBox large />
      </PageHead>
      <section className="band tight">
        <div className="wrap">
          {!list?.length ? <NoEngine what="the list of apps" /> : (
            <Boundary>
              <div className="split3" role="img" aria-label={`Of the ${list.length} most used apps ${n('team')} are held by a team wallet, ${n('wallet')} by one wallet, ${n('program')} by another program and ${n('nobody')} by nobody`}>
                {([['team', 'A team has to sign'], ['wallet', 'One wallet is enough'], ['program', 'Another program decides'], ['nobody', 'Nobody, the code is final']] as const).map(([k, t]) => (n(k) ? <div key={k} className={k} style={{ flexGrow: n(k) }}><b>{n(k)}</b><span>{t}</span></div> : null))}
              </div>
              <p className="mut cap2">Who can change the {list.length} apps that are used most right now.</p>
              <div className="panel">
                <div className="c-bar"><span>Most used right now</span><span>Counted in the blocks Clavis read lately</span></div>
                <ul>{list.map(a => <AppRow key={a.program} program={a.program} info={a} slot={a.slot} note={a.openUploads ? 'New code is uploaded, not live' : undefined} />)}</ul>
              </div>
            </Boundary>
          )}
        </div>
      </section>
    </>
  )
}
