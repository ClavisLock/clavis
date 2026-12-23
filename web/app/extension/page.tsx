import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHead } from '@/components/bits'
import { Copy } from '@/components/Copy'
import { Installed } from '@/components/Installed'
import { SITE, STORE } from '@/lib/config'

export const metadata: Metadata = { title: 'Browser extension', description: 'Adds the lock to Solana transactions before your wallet shows them, and warns you when it cannot.' }
export default function Page() {
  return (
    <>
      <PageHead label="Browser extension" title="The lock, before your wallet opens.">
        <p className="lead">It works next to Phantom and other Solana wallets, in Chrome, Edge, Brave and other browsers built on Chrome.</p>
        <div className="cta">
          {STORE ? <a className="btn btn-ink on-computer" href={STORE} rel="noreferrer">Add to browser</a> : <a className="btn btn-ink on-computer" href="/clavis-extension.zip" download>Download the extension</a>}
          <Copy className="btn btn-ink on-phone" text={`${SITE}/extension`} label="Copy the link" />
          <Installed />
        </div>
        <p className="on-phone">Phones cannot run browser extensions. Open the link in Chrome on your computer.</p>
      </PageHead>
      <section className="band tight">
        <div className="wrap">
          <div className="ext flip">
            <div className="txt">
              <h2 className="h2s">What you see</h2>
              <p className="lead">Mostly nothing. When every app in a transaction is one you approved and none has changed, the lock goes in and your wallet opens as usual.</p>
              <p className="lead">A window only opens when there is something to decide.</p>
              <p className="honest"><b>What it does not do.</b> It cannot add a lock to a transaction that the app has already signed. There it warns you. It does not help against a site that was made to get around it, so the window of your wallet stays the last check.</p>
            </div>
            <div className="pops">
              <div>
                <div className="pop">
                  <div className="ph"><b>New code in Tarn Swap</b><span>tarnswap.app</span></div>
                  <div className="pb">
                    <div className="pr"><span>You approved</span><b>7f3a…c21e</b></div>
                    <div className="pr"><span>Code now</span><b>b90d…44e7</b></div>
                    <div className="note wn"><b>The gate is shut</b>A new fee on every swap, paid to a wallet the key holder picks.</div>
                    <div className="pa"><span>Stop</span><span className="go">Approve new version</span></div>
                  </div>
                </div>
                <p className="pop-cap"><b>When an app changed,</b> it says what is new.</p>
              </div>
              <div>
                <div className="pop">
                  <div className="ph"><b>Not approved yet</b><span>coblepay.app</span></div>
                  <div className="pb">
                    <div className="pr"><span>App</span><b>Coble Pay</b></div>
                    <div className="pr"><span>Changed by</span><b>3 of 5 people</b></div>
                    <div className="note lk"><b>First time</b>Approve it as it is today, and this transaction and all later ones are locked to it.</div>
                    <div className="pa"><span>Stop</span><span className="go">Approve</span></div>
                  </div>
                </div>
                <p className="pop-cap"><b>When an app is new to you,</b> it asks once.</p>
              </div>
            </div>
          </div>
          <p className="made-up">The names in these pictures are invented.</p>
        </div>
      </section>
      {!STORE && (
        <section className="band paper tight">
          <div className="wrap">
            <h2 className="h2s">Install it on your computer</h2>
            <ol className="how-l four">
              <li><b>Download and unzip</b><p>Put the folder somewhere it can stay.</p></li>
              <li><b>Open the extensions page</b><p>Type <span className="mono">chrome://extensions</span> into the address bar.</p></li>
              <li><b>Switch on developer mode</b><p>It is at the top right of that page.</p></li>
              <li><b>Load unpacked</b><p>Choose the folder. Then open <Link className="tlink" href="/my-apps">My apps</Link> and hand your approvals over.</p></li>
            </ol>
          </div>
        </section>
      )}
      <section className="band tight">
        <div className="wrap">
          <h2 className="h2s">What it can see</h2>
          <div className="three">
            <article><h3>Transactions, not keys</h3><p>It reads what a site hands to your wallet. It cannot sign, and it never sees your keys or your secret words.</p></article>
            <article><h3>Your list stays with you</h3><p>Approvals are kept in the extension. A site gets back a transaction or a refusal, never your list.</p></article>
            <article><h3>Who it asks</h3><p>A Solana node about the apps in a transaction, and the Clavis engine what changed. You can name your own node. <Link className="tlink" href="/docs/extension">More</Link></p></article>
          </div>
        </div>
      </section>
    </>
  )
}
