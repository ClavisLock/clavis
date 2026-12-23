import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHead } from '@/components/bits'
import { Code } from '@/components/Code'
import { AGENTS } from '@/components/marks'
import data from '@/generated/agents.json'

export const metadata: Metadata = { title: 'AI agents', description: 'Give Claude, ChatGPT, Cursor, Codex or Grok the lock, and rules it follows before it signs a Solana transaction.' }
type Setup = Record<string, { name: string; file: string; steps: string[]; command: string }>
export default function Page() {
  const setup = data.setup as Setup
  return (
    <>
      <PageHead label="AI agents" title="An agent that only runs code you approved." lead="It looks apps up, locks every transaction and tells you what changed. Approving stays with you." group="build">
        <ul className="ais small">{AGENTS.map(a => <li key={a.id}><a href={`#${a.id}`}>{a.mark}{a.name}</a></li>)}</ul>
      </PageHead>
      <section className="band tight">
        <div className="wrap">
          <div className="agents">
            {AGENTS.map(a => {
              const s = setup[a.id]!
              return (
                <article key={a.id} id={a.id} className="agent">
                  <div className="ag-h">{a.mark}<h2 className="h2s">{s.name}</h2><span className="mono">{s.file}</span></div>
                  <ol>{s.steps.map(t => <li key={t}>{t}</li>)}</ol>
                  <Code lang={s.command.startsWith('{') ? 'json' : 'bash'} text={s.command.startsWith('{') ? JSON.stringify(JSON.parse(s.command), null, 2) : s.command} />
                </article>
              )
            })}
          </div>
        </div>
      </section>
      <section className="band paper tight">
        <div className="wrap">
          <div className="half docs-top">
            <div>
              <h2 className="h2s">The rules to copy</h2>
              <p className="lead">The same text works for all of them. It tells the agent to lock before it signs, to stop when something changed, and to leave the decision to you.</p>
              <p className="mut">Rules are a text, and an agent can forget them. In your own programs wrap the function that signs, so there is no way around the lock. <Link className="tlink" href="/docs/agents">How to wrap it</Link></p>
            </div>
            <Code lang="md" text={data.rules.trim()} />
          </div>
        </div>
      </section>
    </>
  )
}
