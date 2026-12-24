import type { Metadata } from 'next'
import Link from 'next/link'
import { AppName, PageHead } from '@/components/bits'
import { Watch } from '@/components/levels/Watch'
import { Ago } from '@/components/Time'
import { change, levels } from '@/lib/server'

export const metadata: Metadata = { title: 'Wallet watch', description: 'Your wallet watched all the time, and its last swaps run on new code before you trust it.' }
/** Signed out: the last public change whose real transactions ran on both versions. */
async function Shown() {
  const l = await levels()
  const best = l?.tested.find(t => t.ran > 2) ?? l?.tested[0]
  const c = best ? await change(String(best.event)) : null
  const tests = c?.ok ? c.value.tests.filter(t => t.same !== null).slice(0, 6) : []
  return (
    <div className="half wide-l out-w">
      {best && tests.length > 0 ? (
        <div className="panel">
          <div className="c-bar"><span>Real transactions on both versions</span><Link href={`/changes/${best.event}`}>The change</Link></div>
          <div className="mrow"><AppName app={best.app} /><span className="mut">New code <Ago at={best.time} /></span></div>
          <ul className="pairs"><li className="ph"><span className="label">What it did</span><span className="label">Old</span><span className="label">New</span><span /></li>{tests.map(t => <li key={t.signature}><span className="mono">{t.instruction && t.instruction !== 'unnamed' ? t.instruction : 'Transaction'}</span><b className={t.before.ok ? '' : 'no'}>{t.before.ok ? 'runs' : 'fails'}</b><b className={t.after.ok ? '' : 'no'}>{t.after.ok ? 'runs' : 'fails'}</b><span className={`vd ${t.same ? 'ok' : 'ch'}`}>{t.same ? 'Same result' : 'Different'}</span></li>)}</ul>
        </div>
      ) : null}
      <ol className="how-l">
        <li><b>Watched all the time</b><p>Every app your wallet uses. New code, a new key holder or code that waits, and you are told at once.</p></li>
        <li><b>Your last swaps, again</b><p>When an app gets new code, your own last transactions run on the old and the new version. You see what was paid and received in each.</p></li>
        <li><b>Plain when it cannot</b><p>Some transactions cannot be run again. Then the page says why, and shows no result.</p></li>
      </ol>
    </div>
  )
}
export default async function Page() {
  const l = await levels()
  return (
    <>
      <PageHead label="Wallet watch" title="Your last swaps, on the new code." lead="When an app you use changes, see what your own transactions would do now." group="holders" />
      <Watch levels={l?.levels ?? []} out={<Shown />} />
      <section className="band paper tight"><div className="wrap split-h flat"><div><h2 className="h2s">Only want to look once?</h2><p className="lead">The wallet check is free for everybody, for any address.</p></div><Link className="btn btn-line" href="/wallet">Check a wallet</Link></div></section>
    </>
  )
}
