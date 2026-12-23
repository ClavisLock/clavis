// Checks the explanations of real updates that the engine has compared.
//   npm run quality                 the texts written by rules, and what asking the models would cost. Spends nothing.
//   npm run quality -- --ask        asks the models too. Needs OPENROUTER_API_KEY and stops at twice the expected cost.
//   more: --count 40   --show   (prints every text)
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readConfig } from '../src/config.ts'
import { openDb } from '../src/db.ts'
import { checkHeadline, checkSentences } from '../src/explain/check.ts'
import { explainByRules, type Explanation } from '../src/explain/evidence.ts'
import { evidenceFor, merge } from '../src/explain/index.ts'
import { LEVEL_NAME, type Level } from '../src/explain/levels.ts'
import { OpenRouter, promptFor } from '../src/explain/model.ts'
import { Pipeline } from '../src/pipeline.ts'
import type { EventRow } from '../src/watch.ts'

const flag = (name: string) => process.argv.includes(name)
const value = (name: string, fallback: number) => {
  const i = process.argv.indexOf(name)
  return i > 0 ? Number(process.argv[i + 1]) : fallback
}
/** Dollars for a million tokens in and out, used only for the estimate. */
const PRICE: Record<string, [number, number]> = { 'anthropic/claude-haiku-5.5': [0.1, 0.5], 'anthropic/claude-sonnet-5.6': [2, 10] }
const ANSWER_TOKENS = 260

const config = readConfig()
const db = openDb(join(config.dataDir, 'clavis.db'))
const reads = { comparison: Pipeline.prototype.comparison, replays: Pipeline.prototype.replays, db } as unknown as Pipeline
const rows = db.prepare("select e.* from events e join comparisons c on c.event = e.id where e.kind = 'change' order by e.id desc limit ?").all(value('--count', 60)) as EventRow[]
const cases = rows
  .map(e => {
    const app = db.prepare('select name, used from programs where program = ?').get(e.program) as { name: string | null; used: number }
    const evidence = evidenceFor(db, reads, e)
    const rank = (db.prepare('select count(*) n from programs where used > ?').get(app.used) as { n: number }).n
    const size: 'large' | 'small' = rank < 40 && app.used > 0 ? 'large' : 'small'
    return { e, app, evidence, size, rules: explainByRules(evidence), prompt: promptFor(evidence, { name: app.name, level: LEVEL_NAME[(e.level as Level) ?? 'unknown'] }) }
  })
  .filter(c => c.evidence.length)

const words = (t: string) => t.split(/\s+/).length
function grade(x: Explanation, c: (typeof cases)[number]): string[] {
  const bad: string[] = []
  for (const d of checkSentences(x.sentences, c.evidence, c.app.name).dropped) bad.push(`does not pass the checks: ${d.why}`)
  if (!checkHeadline(x.headline, c.evidence, c.app.name)) bad.push(`headline refused: ${x.headline}`)
  if (!x.sentences.length) bad.push('no sentence')
  if (x.sentences.length > 8) bad.push('too long')
  for (const s of x.sentences) if (words(s.text) > 45) bad.push(`a sentence of ${words(s.text)} words`)
  if (new Set(x.sentences.map(s => s.text)).size !== x.sentences.length) bad.push('says something twice')
  return bad
}
const print = (name: string, x: Explanation) => console.log(`  ${name}: ${x.headline}\n${x.sentences.map(s => `    ${s.text} [${s.evidence.join(' ')}]`).join('\n')}`)

const cost = cases.reduce((sum, c) => {
  const [i, o] = PRICE[c.size === 'large' ? config.modelLarge : config.modelSmall] ?? [3, 15]
  return sum + ((c.prompt.system.length + c.prompt.user.length) / 3.5 / 1e6) * i + (ANSWER_TOKENS / 1e6) * o
}, 0)
console.log(`${cases.length} real updates. Asking the models about all of them would cost about $${cost.toFixed(4)} (${cases.filter(c => c.size === 'large').length} with ${config.modelLarge}, the rest with ${config.modelSmall}).\n`)

let good = 0
for (const c of cases) {
  const bad = grade(c.rules, c)
  if (!bad.length) good++
  if (flag('--show') || bad.length) {
    console.log(`${c.app.name ?? c.e.program} ${c.e.slot} ${c.e.level}`)
    print('rules', c.rules)
    for (const b of bad) console.log(`    PROBLEM ${b}`)
  }
}
console.log(`Written by rules: ${good} of ${cases.length} pass every check.`)

if (flag('--ask')) {
  if (!config.openrouterKey) {
    console.log('\nOPENROUTER_API_KEY is not set, so no model was asked.')
    process.exit(1)
  }
  const ask = new OpenRouter(config.openrouterKey, { small: config.modelSmall, large: config.modelLarge }, config.siteUrl)
  let usd = 0
  let passed = 0
  let fallback = 0
  let lost = 0
  let total = 0
  const out: object[] = []
  for (const c of cases) {
    if (usd > cost * 2) {
      console.log(`Stopped at $${usd.toFixed(4)}, twice the expected cost.`)
      break
    }
    const name = `${c.app.name ?? c.e.program} ${c.e.slot}`
    try {
      const r = await ask.ask(c.prompt, c.size)
      usd += r.usd
      const x = merge(c.rules, r.answer, c.evidence, c.app.name)
      const { kept, dropped } = checkSentences(r.answer.sentences, c.evidence, c.app.name)
      total += kept.length + dropped.length
      lost += dropped.length
      if (x.by !== 'model') fallback++
      const bad = grade(x, c)
      if (!bad.length) passed++
      out.push({ program: c.e.program, slot: c.e.slot, model: r.model, usd: r.usd, answer: r.answer, shown: x, dropped, bad })
      console.log(`\n${name} (${r.model})`)
      print('shown', x)
      for (const d of dropped) console.log(`    DROPPED ${d.why}`)
      for (const b of bad) console.log(`    PROBLEM ${b}`)
    } catch (e) {
      fallback++
      console.log(`\n${name}: ${e instanceof Error ? e.message : e}`)
    }
  }
  const file = join(config.dataDir, 'quality.json')
  writeFileSync(file, JSON.stringify(out, null, 1))
  console.log(`\nWith models: ${passed} of ${out.length} pass every check, ${lost} of ${total} sentences were dropped, ${fallback} fell back to the text written by rules. Cost $${usd.toFixed(4)}. Answers are in ${file}.`)
}
