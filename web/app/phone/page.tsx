import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHead } from '@/components/bits'
import { Code } from '@/components/phone/Code'
import { SITE } from '@/lib/config'

const about = 'Clavis on iPhone and Android. One list with your computer, a message when an approved app gets new code, and a swap with the lock inside.'
export const metadata: Metadata = { title: 'Phone app', description: about, openGraph: { title: 'The lock, in your pocket.', description: about } }

/** Pictures of the app itself. */
function Phone({ name, alt }: { name: string; alt: string }) {
  return <span className="ph1">{(['day', 'night'] as const).map(t => <img key={t} className={`only-${t}`} src={`/phone/${name}-${t}.webp`} width={780} height={1688} alt={alt} loading="lazy" />)}</span>
}
const PARTS = [
  ['home', 'Your apps, open or shut', 'Every app you approved, checked on Solana each time you look. When one of them runs other code, its gate is shut.', 'The list of approved apps on a phone, every gate open'],
  ['change', 'Read it, then decide', 'What changed, in plain words with the evidence. Approve the new version or keep it shut, and your computer knows it too.', 'An app with new code on a phone, with what changed and the button to approve it'],
  ['swap', 'Swap with the lock on', 'Only through apps you approved. The lock goes into the transaction before your wallet is asked to sign.', 'A swap on a phone that goes through two approved apps'],
] as const

export default function Page() {
  const app = `${SITE}/app`
  return (
    <>
      <PageHead label="Phone app" title={<>The lock, <em>in your pocket.</em></>} lead="For iPhone and Android. It goes onto your home screen straight from this site." group="yours">
        <div className="cta"><Link className="btn btn-ink on-phone" href="/app/home">Open the app</Link><a className="btn btn-ink on-computer" href="#get">Get it on your phone</a><Link className="tlink" href="/docs/phone">How it works</Link></div>
      </PageHead>
      <section className="band tight">
        <div className="wrap">
          <ul className="ph3">{PARTS.map(([name, title, text, alt]) => <li key={name} data-r=""><Phone name={name} alt={alt} /><h2 className="h2s">{title}</h2><p>{text}</p></li>)}</ul>
        </div>
      </section>
      <section className="band paper tight" id="get">
        <div className="wrap">
          <div className="get">
            <div className="on-computer"><Code text={app} label="Code that opens the Clavis app" /></div>
            <div>
              <h2 className="h2s">Put it on your home screen</h2>
              <p className="lead"><span className="on-computer">Scan the code with your phone, or open {new URL(app).host}/app there.</span><span className="on-phone">Open the app, then add it.</span></p>
              <div className="ways">
                <div><h3>iPhone</h3><ol><li>Open it in Safari</li><li>Tap the share button</li><li>Choose Add to Home Screen</li></ol></div>
                <div><h3>Android</h3><ol><li>Open it in Chrome</li><li>Open the menu</li><li>Choose Install app</li></ol></div>
                <div><h3>Your computer</h3><ol><li>Open <Link className="tlink" href="/my-apps#phone">My apps</Link></li><li>Choose Your phone</li><li>Scan the code in the app</li></ol></div>
              </div>
            </div>
          </div>
        </div>
      </section>
      <section className="band tight">
        <div className="wrap">
          <div className="three">
            <article><h3>One list, closed to us</h3><p>Phone and computer share your approvals. They are closed with a key that only your devices have. The server keeps the box and cannot read it.</p></article>
            <article><h3>A message when it counts</h3><p>When an app you approved gets new code, other settings or a new key holder, your phone tells you. A touch opens what changed.</p></article>
            <article><h3>What it does not do</h3><p>Phones have no browser extensions. The lock covers what you start in the app. A site you open directly in your wallet gets no lock there.</p></article>
          </div>
        </div>
      </section>
    </>
  )
}
