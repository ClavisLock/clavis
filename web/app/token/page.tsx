import type { Metadata } from 'next'
import Link from 'next/link'
import { NoEngine, PageHead } from '@/components/bits'
import { Copy } from '@/components/Copy'
import { HolderSignIn } from '@/components/HolderSignIn'
import { token } from '@/lib/server'

export const metadata: Metadata = { title: '$CLAVIS', description: 'The token of the Clavis project. Its real address is shown here and nowhere before.' }
const many = (v: string | null) => (v === null ? 'being read' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 }))
export default async function Page() {
  const t = await token()
  return (
    <>
      <PageHead label="The token" title="$CLAVIS" photo="bolt">
        <p className="lead">The token of the Clavis project, on Pump.fun. The lock and the tools are free and work without it.</p>
        {t?.live && t.mint ? (
          <>
            <p className="tags mono">{t.mint} <Copy text={t.mint} className="tlink" /></p>
            <div className="cta"><a className="btn btn-saffron" href={`https://pump.fun/coin/${t.mint}`} rel="noreferrer">Buy $CLAVIS</a><a className="tlink" href={`https://explorer.solana.com/address/${t.mint}`} rel="noreferrer">See it on Solana</a></div>
          </>
        ) : null}
      </PageHead>
      <section className="band tight">
        <div className="wrap">
          {!t ? <NoEngine what="the state of the token" /> : !t.live ? (
            <div className="notlive"><b>$CLAVIS is not live yet.</b><p>There is no address to buy it at. Any other token with this name is not ours. When it goes live, its address is shown here, and nowhere before.</p></div>
          ) : (
            <dl className="nums big">
              <div><dd>{many(t.supply)}</dd><dt>$CLAVIS exist right now, read from Solana</dt></div>
              <div><dd>Pump.fun</dd><dt>where it was launched</dt></div>
            </dl>
          )}
          <div className="flow page">
            <div className="st"><span className="label">01</span><b>Find the address here</b><p>This page shows the address of $CLAVIS once it is live. A name can be copied, an address cannot.</p></div>
            <div className="ar"><svg viewBox="0 0 34 14"><path d="M0 7h32M26 1l6 6-6 6" /></svg></div>
            <div className="st"><span className="label">02</span><b>Compare it</b><p>Hold it against the address in your wallet and on Pump.fun, all of it, not only the ends.</p></div>
            <div className="ar"><svg viewBox="0 0 34 14"><path d="M0 7h32M26 1l6 6-6 6" /></svg></div>
            <div className="st last"><span className="label">03</span><b>Then decide</b><p>If one character is different, it is another token.</p></div>
          </div>
        </div>
      </section>
      {t?.perks && <section className="band paper tight"><div className="wrap"><HolderSignIn amount={t.perks.amount} /></div></section>}
      <section className="band paper tight">
        <div className="wrap">
          <div className="three">
            <article><h3>You do not need it</h3><p>The lock, the feed, the extension and the tools are free and open source, with or without $CLAVIS.</p></article>
            <article><h3>No promise</h3><p>$CLAVIS is a token, not a share and not a promise. Its price can fall to zero.</p></article>
            <article><h3>Own risk</h3><p>Buy only what you can afford to lose. Nothing here is financial advice. <Link className="tlink" href="/risk">Own risk</Link></p></article>
          </div>
        </div>
      </section>
    </>
  )
}
