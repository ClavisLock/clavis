// Copy rules for everything in the repo: no long dashes, no emojis, and none of the words on the private list.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\n').filter(f => f && !/(^|\/)(package-lock\.json)$|\.(woff2|jpg|jpeg|png|ico|webp|zip|gz|bin|wasm)$/.test(f) && existsSync(join(root, f)))
// the address of the badge pictures holds one of the words
const read = f => readFileSync(join(root, f), 'utf8').replaceAll('img.shields.io', 'badges')
const lines = (f, re) => read(f).split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => re.test(l)).map(([n, l]) => `${f}:${n}: ${l.trim().slice(0, 140)}`)

test('no em or en dashes', () => {
  const hits = files.flatMap(f => lines(f, /[\u2012-\u2015]/))
  assert.deepEqual(hits, [])
})

test('no emojis', () => {
  const hits = files.flatMap(f => lines(f, /[\u{1F000}-\u{1FAFF}\u2705\u274C\u2728\u26A0]/u))
  assert.deepEqual(hits, [])
})

test('no words from the private list', t => {
  const list = join(homedir(), '.clavis-forbidden.txt')
  if (!existsSync(list)) return t.skip('no private list on this machine')
  const words = readFileSync(list, 'utf8').split('\n').map(w => w.trim()).filter(Boolean)
  const esc = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const re = new RegExp(`(?<![A-Za-z])(${esc.join('|')})s?(?![a-z])`, 'i')
  const hits = files.filter(f => !f.endsWith('words.test.mjs')).flatMap(f => [...(re.test(f) ? [`file name ${f}`] : []), ...lines(f, re)])
  assert.deepEqual(hits, [])
})
