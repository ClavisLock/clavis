import type { Metadata } from 'next'
import Link from 'next/link'
import { AppName, NoEngine, PageHead } from '@/components/bits'
import { Vote } from '@/components/levels/Vote'
import { Ago } from '@/components/Time'
import { moment, plural } from '@/lib/format'
import { levels, popular } from '@/lib/server'

export const metadata: Metadata = { title: 'Votes', description: 'Holders of $CLAVIS say which apps Clavis reads first.' }
export default async function Page() {
  const [l, used] = await Promise.all([levels(), popular(10)])
  const round = l?.round
  const most = Math.max(1, ...(round?.apps.map(a => a.votes) ?? []))
  return (
    <>
      <PageHead label="Votes" title="Holders say what is read first." lead="Thousands of apps change their code, and each change takes work to read. The ten apps with the most votes go to the front of that line." group="holders" />
      <section className="band tight">
        <div className="wrap">
          {!l ? <NoEngine what="the last count" /> : (
            <div className="two">
              <div className="panel">
                <div className="c-bar"><span>{round ? <>Counted <Ago at={round.at} />, {plural(round.voters, 'voter')}</> : 'No votes counted yet'}</span>{l.nextRound && <span>Next count {moment(l.nextRound)}</span>}</div>
                {round?.apps.length ? (
                  <ol className="vlist">{round.apps.map((a, i) => <li key={a.app.program} className={i < 10 ? 'first-ten' : ''}><i className="mono">{i + 1}</i><AppName app={a.app} /><div className="meter"><i style={{ width: `${(a.votes / most) * 100}%` }} /><b>{plural(a.votes, 'vote')}</b></div><span className="mut">{plural(a.voters, 'holder')}</span></li>)}</ol>
                ) : (
                  <>
                    <div className="quiet in"><b>The line is open.</b><p>Until there are votes, apps are read by how much they are used. These come first today.</p></div>
                    <ol className="vlist">{(used ?? []).map((a, i) => <li key={a.program}><i className="mono">{i + 1}</i><AppName app={a} /><span className="mut">by use</span></li>)}</ol>
                  </>
                )}
              </div>
              <div className="side"><Vote /></div>
            </div>
          )}
          <div className="three">
            <article><h3>One wallet, one vote</h3><p>{l ? l.levels.map(x => `${x.title} counts ${x.votes === 1 ? 'once' : `${x.votes} times`}`).join(', ') : 'Higher levels count more'}.</p></article>
            <article><h3>Counted by balance</h3><p>What a wallet holds is read at the moment of the count. The same tokens cannot vote from two wallets.</p></article>
            <article><h3>What it changes</h3><p>Only the order of the work. A vote says nothing about how good an app is. <Link className="tlink" href="/feed">See the feed</Link></p></article>
          </div>
        </div>
      </section>
    </>
  )
}
