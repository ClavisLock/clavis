import type { Metadata } from 'next'
import Link from 'next/link'
import { NoEngine, PageHead } from '@/components/bits'
import { Copy } from '@/components/Copy'
import { Ladder } from '@/components/levels/Ladder'
import { SignIn } from '@/components/levels/SignIn'
import { coins } from '@/lib/levels'
import { levels, token } from '@/lib/server'

export const metadata: Metadata = { title: '$CLAVIS', description: 'The token of the Clavis project, its real address, and the four levels for people who hold it.' }
const many = (v: string | null) => (v === null ? 'being read' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 }))
export default async function Page() {
  const [t, l] = await Promise.all([token(), levels()])
  const on = !!l?.on
  return (
    <>
      <PageHead label="The token" title="$CLAVIS" photo="bolt" group="holders">
        <p className="lead">The token of the Clavis project, on Pump.fun. The lock and the tools are free and work without it. Who holds it gets more done for them.</p>
        {t?.live && t.mint ? (
          <>
            <p className="tags mono">{t.mint} <Copy text={t.mint} className="tlink" /></p>
            <div className="cta"><a className="btn btn-saffron" href={`https://pump.fun/coin/${t.mint}`} rel="noreferrer">Buy $CLAVIS</a><a className="tlink" href={`https://explorer.solana.com/address/${t.mint}`} rel="noreferrer">See it on Solana</a></div>
          </>
        ) : null}
      </PageHead>
      {l && (
        <section className="band tight" id="levels">
          <div className="wrap">
            <div className="split-h lad-h"><div><h2 className="h2s">Four levels, by what your wallet holds</h2><p className="lead">{on ? 'Sign in once with your wallet and everything runs by itself. Your tokens stay where they are.' : 'They open when the token is live. Your tokens will stay in your wallet.'}</p></div>{on && <SignIn compact />}</div>
            <Ladder levels={l.levels} />
            <div className="freebar"><div><span className="label">Free for everybody</span><p>The lock, the feed, early warnings, alerts, the extension, the SDK and one-time checks of any wallet.</p></div><Link className="btn btn-line" href="/wallet">Check a wallet</Link></div>
          </div>
        </section>
      )}
      {on && l && (
        <section className="band paper tight">
          <div className="wrap">
            <h2 className="h2s">How the levels work</h2>
            <ol className="how-l four">
              <li><b>You sign a text</b><p>It says which wallet is yours and moves nothing. Clavis never asks you for a transaction.</p></li>
              <li><b>Your balance is read</b><p>When you sign in, and again every few hours. The tokens are never locked up or sent anywhere.</p></li>
              <li><b>Levels go both ways</b><p>Hold less and the level falls, while your settings are kept. Hold enough again and everything goes on.</p></li>
              <li><b>Work goes in order</b><p>Tests take real computing, so they run one after the other. Fresh code and higher levels go first.</p></li>
            </ol>
          </div>
        </section>
      )}
      <section className="band tight">
        <div className="wrap">
          {!t ? <NoEngine what="the state of the token" /> : !t.live ? (
            <div className="notlive"><b>$CLAVIS is not live yet.</b><p>There is no address to buy it at. Any other token with this name is not ours. When it goes live, its address is shown here, and nowhere before.</p></div>
          ) : (
            <dl className="nums big">
              <div><dd>{many(t.supply)}</dd><dt>$CLAVIS exist right now, read from Solana</dt></div>
              <div><dd>Pump.fun</dd><dt>where it was launched</dt></div>
              {l && <div><dd>{coins(l.levels[0]!.amount)}</dd><dt>opens the first level</dt></div>}
            </dl>
          )}
          <div className="flow page">
            <div className="st"><span className="label">01</span><b>Find the address here</b><p>The address of $CLAVIS stands at the top of this page once it is live. A name can be copied, an address cannot.</p></div>
            <div className="ar"><svg viewBox="0 0 34 14"><path d="M0 7h32M26 1l6 6-6 6" /></svg></div>
            <div className="st"><span className="label">02</span><b>Compare it</b><p>Hold it against the address in your wallet and on Pump.fun, all of it, not only the ends.</p></div>
            <div className="ar"><svg viewBox="0 0 34 14"><path d="M0 7h32M26 1l6 6-6 6" /></svg></div>
            <div className="st last"><span className="label">03</span><b>Then decide</b><p>If one character is different, it is another token.</p></div>
          </div>
        </div>
      </section>
      <section className="band paper tight">
        <div className="wrap">
          <div className="three">
            <article><h3>You do not need it</h3><p>The lock, the feed, the extension and the tools are free and open source, with or without $CLAVIS.</p></article>
            <article><h3>No promise</h3><p>$CLAVIS is a token, not a share and not a promise. Its price can fall to zero. What the levels give can change.</p></article>
            <article><h3>Own risk</h3><p>Buy only what you can afford to lose. Nothing here is financial advice. <Link className="tlink" href="/risk">Own risk</Link></p></article>
          </div>
        </div>
      </section>
    </>
  )
}
