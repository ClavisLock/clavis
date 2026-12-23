'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'

const PLAN = [
  { open: 1, ms: 3800, text: 'You approve the app' },
  { open: 0, ms: 3600, text: 'The code changes' },
  { open: 0, ms: 3400, text: 'Your transaction stops' },
  { open: 0, ms: 4400, text: 'You read what changed' },
  { open: 1, ms: 4600, text: 'You approve again' },
]
const sizes = '(max-width: 760px) 162vw, max(100vw, 150vh)'
const set = (name: string) => [1280, 1920, 2880, 3840].map(w => `/photos/${name}-${w}.webp ${w}w`).join(', ')

/** The gate in the photo opens and shuts with the story underneath. Tarn Swap is an invented app. */
export function Hero() {
  const [step, setStep] = useState(-1)
  useEffect(() => {
    // #hold=3 stops the story at one step, for pictures
    const hold = /hold=([1-5])/.exec(location.hash)?.[1]
    const t = setTimeout(() => setStep(s => (hold ? Number(hold) - 1 : (s + 1) % PLAN.length)), step < 0 ? 700 : hold ? 1e9 : PLAN[step]!.ms)
    return () => clearTimeout(t)
  }, [step])
  const now = Math.max(0, step)
  return (
    <section className="hero" id="hero" data-step={now + 1} data-open={step < 0 ? 0 : PLAN[now]!.open}>
      <div className="stage-clip">
        <div className="stage">
          <img className="only-day" src="/photos/hero-day-1920.webp" srcSet={set('hero-day')} sizes={sizes} width={3840} height={2560} alt="A heavy green wooden gate set in a sunlit limestone wall" fetchPriority="high" />
          <img className="only-night" src="/photos/hero-night-1920.webp" srcSet={set('hero-night')} sizes={sizes} width={3840} height={2560} alt="The same wooden gate in the limestone wall at night" loading="lazy" />
          <div className="scrim" />
          <div className="gate" aria-hidden="true">
            <div className="beyond" />
            <div className="leaf l" />
            <div className="leaf r" />
          </div>
          <div className="bar" aria-hidden="true"><i /><span className="b2">Code changed 02:14 UTC</span><span className="b3">Transaction stopped</span></div>
          <aside className="plaque" aria-label="Your lock on Tarn Swap">
            <div className="pl-head"><span className="label">Your lock on</span><strong>Tarn Swap</strong></div>
            <dl>
              <div className="appr"><dt>You approved</dt><dd className="sw"><span className="a">7f3a…c21e</span><span className="b">b90d…44e7</span></dd></div>
              <div className="now"><dt>Code now</dt><dd className="sw"><span className="a">7f3a…c21e</span><span className="b">b90d…44e7</span></dd></div>
            </dl>
            <div className="pl-msg">
              <p className="m1 ok"><b>Match</b>Same code you approved. Your transaction goes through.</p>
              <p className="m2 ch"><b>Code replaced</b>The key holder put new code in the app overnight.</p>
              <p className="m3 no"><b>Stopped</b>Not the code you approved. Nothing moved.</p>
              <p className="m4 ch"><b>What changed</b>Swaps now take a new fee, paid to a wallet the key holder picks.</p>
              <p className="m5 ok"><b>Approved again</b>You read it and said yes. Your transaction goes through.</p>
            </div>
            <div className="pl-btn">Approve new version</div>
          </aside>
        </div>
      </div>
      <div className="hero-copy">
        <div className="wrap">
          <div className="in">
            <p className="label">A lock for Solana apps</p>
            <h1>If the code<br /> changes,<br className="m" /> the gate<br /> <em>stays shut.</em></h1>
            <p className="sub">Clavis ties your transactions to the code you approved. Most Solana apps can swap theirs overnight. When one does, yours stop until you have read what is new.</p>
            <div className="cta"><Link className="btn btn-ink" href="/my-apps">Lock my apps</Link><Link className="tlink" href="/extension">Add to browser</Link></div>
            <p className="fine"><span>Works with Phantom</span><span>Never holds your money</span></p>
          </div>
        </div>
      </div>
      <div className="strip" aria-hidden="true">
        <div className="wrap">
          {PLAN.map((p, i) => (
            <div key={p.text} className={`cell${i === step ? ' on' : i < step ? ' done' : ''}`} style={{ '--dur': `${p.ms}ms` } as React.CSSProperties}>
              <span className="p"><i /></span><span className="n">0{i + 1}</span><span className="t">{p.text}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
