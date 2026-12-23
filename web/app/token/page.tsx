import type { Metadata } from 'next'
import Link from 'next/link'
import { NoEngine, PageHead } from '@/components/bits'
import { Copy } from '@/components/Copy'
import { HolderSignIn } from '@/components/HolderSignIn'
import { Ago } from '@/components/Time'
import { short } from '@/lib/format'
import { token } from '@/lib/server'

export const metadata: Metadata = { title: '$CLAVIS', description: 'The fees of $CLAVIS buy it back and burn it.' }
const many = (v: string | null) => (v === null ? 'being read' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 }))
const WORD = { claim: 'Fees came in', buy: 'Bought', burn: 'Bought and burned' } as const
export default async function Page() {
  const t = await token()
  // buying and burning are one transaction, so they are one line
  const steps = (t?.actions ?? []).filter(a => a.kind !== 'buy' || !t!.actions.some(b => b.kind === 'burn' && b.signature === a.signature)).slice(0, 20)
  return (
    <>
      <PageHead label="The token" title="$CLAVIS" photo="bolt">
        <p className="lead">The fees of $CLAVIS buy it back and burn it. It is burned with the token&apos;s own burn, so the supply gets smaller each time.</p>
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
            <>
              <dl className="nums big">
                <div><dd>{many(t.supply)}</dd><dt>$CLAVIS exist right now</dt></div>
                <div><dd>{many(t.burned)}</dd><dt>burned so far</dt></div>
              </dl>
              <div className="panel">
                <div className="c-bar"><span>What the fees did</span><span>Every step is a transaction on Solana</span></div>
                {steps.length ? <ul>{steps.map((a, i) => <li key={i} className="trow"><b>{WORD[a.kind]}</b><span className="mono">{Number(a.amount).toLocaleString('en-US', { maximumFractionDigits: a.kind === 'claim' ? 4 : 0 })} {a.kind === 'claim' ? 'SOL' : '$CLAVIS'}</span><small><Ago at={a.at} /></small>{a.signature ? <a className="tlink" href={`https://explorer.solana.com/tx/${a.signature}`} rel="noreferrer">{short(a.signature)}</a> : <span />}</li>)}</ul> : <div className="quiet in"><b>No fees have been used yet.</b><p>The first purchase and burn show up here.</p></div>}
              </div>
            </>
          )}
          <div className="flow page">
            <div className="st"><span className="label">01</span><b>Fees come in</b><p>Pump.fun pays the creator of a token a fee on its trades. For $CLAVIS they go to the wallet of the engine.</p></div>
            <div className="ar"><svg viewBox="0 0 34 14"><path d="M0 7h32M26 1l6 6-6 6" /></svg></div>
            <div className="st"><span className="label">02</span><b>They buy $CLAVIS</b><p>On the open market, where everybody can see it.</p></div>
            <div className="ar"><svg viewBox="0 0 34 14"><path d="M0 7h32M26 1l6 6-6 6" /></svg></div>
            <div className="st last"><span className="label">03</span><b>It is burned</b><p>With the burn instruction of the token program. The supply on Solana drops.</p></div>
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
