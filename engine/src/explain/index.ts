import { type Db, now } from '../db.ts'
import { savedHolder } from '../holders.ts'
import { log, reason } from '../log.ts'
import { nameMap } from '../names.ts'
import type { Pipeline } from '../pipeline.ts'
import type { EventRow } from '../watch.ts'
import { checkHeadline, checkSentences } from './check.ts'
import { buildEvidence, type Evidence, explainByRules, type Explanation } from './evidence.ts'
import { LEVEL_NAME, type Level } from './levels.ts'
import { type ExplainModel, promptFor } from './model.ts'

/** The apps people use most get the stronger model. */
const TOP_APPS = 40

export function evidenceFor(db: Db, pipeline: Pick<Pipeline, 'comparison' | 'replays'>, e: EventRow): Evidence[] {
  const c = pipeline.comparison(e.id)
  return buildEvidence(e, c, pipeline.replays(e.id), {
    from: e.from_key ? savedHolder(db, e.from_key) : null,
    to: e.kind === 'frozen' || e.kind === 'key' || e.kind === 'change' ? savedHolder(db, e.to_key) : null,
    names: c ? nameMap(db, [...c.mentions.added, ...c.mentions.removed]) : new Map(),
  })
}

/** Explains one event: always by rules, and by a language model when there is one and its text passes the checks. */
export class Explainer {
  constructor(private readonly db: Db, private readonly model: ExplainModel | null) {}

  private rank(used: number): number {
    return (this.db.prepare('select count(*) n from programs where used > ?').get(used) as { n: number }).n
  }

  async explain(pipeline: Pick<Pipeline, 'comparison' | 'replays'>, e: EventRow, final = true): Promise<Explanation | null> {
    const evidence = evidenceFor(this.db, pipeline, e)
    if (!evidence.length) return null
    let out = explainByRules(evidence)
    let used: string | null = null
    const app = this.db.prepare('select name, used from programs where program = ?').get(e.program) as { name: string | null; used: number } | undefined
    const plainCase = evidence.every(x => x.kind === 'same-code' || x.kind === 'key')
    if (this.model && final && !plainCase && app) {
      try {
        const r = await this.model.ask(promptFor(evidence, { name: app.name, level: LEVEL_NAME[(e.level as Level) ?? 'unknown'] }), this.rank(app.used) < TOP_APPS && app.used > 0 ? 'large' : 'small')
        this.db.prepare('insert into spend (at, model, event, tokens_in, tokens_out, usd) values (?, ?, ?, ?, ?, ?)').run(now(), r.model, e.id, r.tokensIn, r.tokensOut, r.usd)
        out = merge(out, r.answer, evidence, app.name)
        if (out.by === 'model') used = r.model
      } catch (err) {
        log('warn', 'model not used', { event: e.id, why: reason(err) })
      }
    }
    this.db.prepare('insert or replace into explanations (event, body, model, made_at) values (?, ?, ?, ?)').run(e.id, JSON.stringify(out), used, now())
    return out
  }
}

/** Facts nobody should miss. When the model leaves one out, the sentence written by rules is added. */
const MUST: Evidence['kind'][] = ['key', 'instruction-added', 'instruction-removed', 'address', 'test-different', 'test-stopped']

export function merge(rules: Explanation, answer: { headline?: unknown; sentences?: unknown }, evidence: Evidence[], appName: string | null): Explanation {
  const { kept, dropped } = checkSentences(answer.sentences, evidence, appName)
  if (dropped.length) log('info', 'sentences dropped', { dropped: dropped.map(d => d.why) })
  if (!kept.length) return rules
  const covered = new Set(kept.flatMap(s => s.evidence))
  const missing = rules.sentences.filter(s => s.evidence.some(id => !covered.has(id) && MUST.includes(evidence.find(e => e.id === id)!.kind)) && !/speaks? of control/.test(s.text))
  return { headline: checkHeadline(answer.headline, evidence, appName) ?? rules.headline, sentences: [...kept, ...missing].slice(0, 8), evidence, by: 'model' }
}
