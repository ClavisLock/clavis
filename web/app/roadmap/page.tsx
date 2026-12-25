import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHead } from '@/components/bits'
import { MARK } from '@/components/Logo'
import { GITHUB, X } from '@/lib/config'
import { STEPS, TODAY } from '@/lib/roadmap'

const about = 'What Clavis built and what comes next, up to one open lock for every wallet on Solana.'
export const metadata: Metadata = { title: 'Roadmap', description: about, openGraph: { title: 'The Clavis roadmap.', description: about } }

/** How deep the key is cut at each step, in pixels from its back. */
const CUTS = [62, 80, 54, 72, 52, 84, 58, 76, 54, 66]

export default function Page() {
  return (
    <>
      <PageHead label="Roadmap" title={<>One key, <em>cut step by step.</em></>} lead="Clavis started with one idea. Your wallet should only run the code you approved. That lock works today, with the one for settings and the app on your phone. This is what we build around them." />
      <section className="band tight rm">
        <div className="wrap">
          <div className="rm-row now">
            <div className="rm-key" aria-hidden="true"><i className="bow"><svg viewBox="314 300 626 654"><path fill="currentColor" d={MARK} /></svg></i></div>
            <div className="rm-t"><p className="label">Works today</p><h2 className="h2s">Where it starts</h2><p className="mut">Live, open and free to use.</p></div>
            <ul className="rm-p">{TODAY.map(([href, title, text]) => <li key={href}><h3><Link href={href}>{title}</Link></h3><p>{text}</p></li>)}</ul>
          </div>
          <ol>
            {STEPS.map((s, i) => (
              <li key={s.id} id={s.id} className={`rm-row${s.done ? ' done' : ''}`} style={{ '--cut': `${CUTS[i]}px` } as React.CSSProperties}>
                <div className="rm-key" aria-hidden="true"><i className="blade" /><span className="pin" data-r=""><i /><i /></span></div>
                <div className="rm-t" data-r="">{s.done ? <p className="label rm-done">Works today</p> : STEPS[i - 1]?.done && <p className="label">Next</p>}<h2 className="h2s">{s.done ? <Link href={s.done}>{s.name}</Link> : s.name}</h2><p className="mut">{s.why}</p></div>
                <ul className="rm-p" data-r="">{s.parts.map(([title, text]) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}</ul>
              </li>
            ))}
          </ol>
          <div className="rm-row end">
            <div className="rm-key" aria-hidden="true"><i className="blade" /></div>
            <div className="rm-t"><h2 className="h2s">And the key keeps going.</h2><p className="mut">All of the code is public, so you can follow every step.</p>
              <div className="cta"><a className="btn btn-ink" href={GITHUB} rel="noreferrer">See it on GitHub</a><a className="tlink" href={X} rel="noreferrer">Follow on X</a></div>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
