import type { Metadata } from 'next'
import { PageHead } from './bits'

export const legalMeta = (title: string, description: string): Metadata => ({ title, description })
export function Legal({ label, title, lead, parts }: { label: string; title: string; lead: string; parts: [string, string[]][] }) {
  return (
    <>
      <PageHead label={label} title={title} lead={lead} group="legal" photo="bolt" />
      <section className="band tight">
        <div className="wrap legal">
          {parts.map(([h, list], i) => (
            <article key={h}><span className="mono">{String(i + 1).padStart(2, '0')}</span><h2>{h}</h2><div>{list.map(p => <p key={p.slice(0, 40)}>{p}</p>)}</div></article>
          ))}
        </div>
      </section>
    </>
  )
}
