'use client'

export default function PageError({ reset }: { reset: () => void }) {
  return (
    <section className="phead ph-gate">
      <div className="pic" aria-hidden="true"><i className="only-day" /><i className="only-night" /></div>
      <div className="wrap"><p className="label">Something broke</p><h1>This page did not load.</h1><p className="lead">Your approvals are not touched by this.</p><div className="cta"><button className="btn btn-ink" onClick={reset}>Try again</button></div></div>
    </section>
  )
}
