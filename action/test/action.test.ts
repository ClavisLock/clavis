import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Clavis, makeApproval, writeLockFile } from 'clavis-sdk'
import { fileStore } from 'clavis-sdk/node'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { publish, setSettings } from '../../engine/test/settings-app.ts'
import { APP, SECOND, type Stack, startStack } from '../../engine/test/stack.ts'
import { check, plain } from '../src/check.js'

let stack: Stack
let repo: string
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...a], { cwd: repo, encoding: 'utf8' })
beforeAll(async () => {
  stack = await startStack()
  const origin = mkdtempSync(join(tmpdir(), 'clavis-origin-'))
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  repo = mkdtempSync(join(tmpdir(), 'clavis-repo-'))
  git('init', '-q')
  git('remote', 'add', 'origin', origin)
  await new Clavis({ node: stack.node, api: stack.api, store: fileStore(join(repo, 'clavis.lock')) }).approve(APP, { name: 'Memo' })
  git('add', '-A')
  git('commit', '-qm', 'one')
  git('push', '-q', 'origin', 'HEAD:main')
})
afterAll(() => stack.close())

/** Runs the built file the way GitHub does. */
async function action(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'clavis-out-'))
  const [summary, output] = [join(dir, 'summary'), join(dir, 'output')]
  writeFileSync(summary, '')
  writeFileSync(output, '')
  const child = spawn(process.execPath, [new URL('../dist/index.js', import.meta.url).pathname], { cwd: repo, env: { PATH: process.env.PATH!, HOME: dir, INPUT_FILE: 'clavis.lock', INPUT_NODE: stack.node, INPUT_API: stack.api, 'INPUT_ON-CHANGE': 'fail', GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output, ...env } })
  let log = ''
  child.stdout.on('data', d => (log += d))
  child.stderr.on('data', d => (log += d))
  const code = await new Promise<number | null>(r => child.on('close', r))
  return { code, log, summary: readFileSync(summary, 'utf8'), output: readFileSync(output, 'utf8') }
}

describe('the GitHub check', () => {
  test('passes, names changed approvals in a pull request, and fails after a swap', async () => {
    const good = await action()
    expect(good).toMatchObject({ code: 0, output: 'ok=true\nchanged-apps=\nchanged-approvals=0\n' })
    await new Clavis({ node: stack.node, api: stack.api, store: fileStore(join(repo, 'clavis.lock')) }).approve(SECOND)
    const pr = await action({ GITHUB_BASE_REF: 'main' })
    expect(pr.code).toBe(0)
    expect(pr.summary).toContain('Approvals this pull request changes')
    expect(pr.summary).toContain(`<code>${SECOND}</code> | New approval`)
    expect(pr.output).toContain('changed-approvals=1')
    await stack.swap()
    const bad = await action()
    expect(bad.code).toBe(1)
    expect(bad.log).toMatch(/^::error file=clavis\.lock,line=\d+,title=Memo is not what you approved::The code changed/m)
    expect(bad.output).toContain(`changed-apps=${APP}`)
    expect((await action({ 'INPUT_ON-CHANGE': 'warn' })).code).toBe(0)
  })
  test('a changed setting fails too, and a list that covers less is named', async () => {
    publish(stack.world, SECOND)
    setSettings(stack.world, SECOND)
    await stack.engine.settings.learn(SECOND)
    const a = await new Clavis({ node: stack.node, api: stack.api }).approve(SECOND, { settings: true })
    const run = (now: string, before: string | null = null) => check({ file: 'clavis.lock', now, before, node: [stack.node], api: stack.api, onChange: 'fail' })
    const now = writeLockFile({ apps: [a] })
    const good = await run(now)
    expect(good).toMatchObject({ ok: true })
    expect(good.summary).toContain('settings: 6 values in 1 account')
    const { settings: _, ...less } = a
    const part = { ...a, settings: { ...a.settings!, types: [{ ...a.settings!.types[0]!, fields: a.settings!.types[0]!.fields.slice(0, 1) }] } }
    expect((await run(writeLockFile({ apps: [less] }), now)).summary).toContain('6 values in 1 account become none')
    expect((await run(writeLockFile({ apps: [part] }), now)).summary).toContain('6 values in 1 account become 1 value in 1 account')
    setSettings(stack.world, SECOND, { fee: 500 })
    const bad = await run(now)
    expect(bad).toMatchObject({ failed: true, changedApps: [SECOND] })
    expect(bad.notes[0]!.message).toContain('trade fee was 0.3%, now 5%')
  })
  test('a missing or broken file fails', async () => {
    expect((await action({ INPUT_FILE: 'other.lock' })).code).toBe(1)
    writeFileSync(join(repo, 'broken.lock'), '{"clavis":1,"apps":[{"v":1,"extra":true}]}')
    expect((await action({ INPUT_FILE: 'broken.lock' })).log).toContain('unknown field')
  })
})

describe('a hostile pull request', () => {
  test('a wrong code hash for the live slot is caught', async () => {
    const code = await new Clavis({ node: stack.node, api: stack.api }).look(SECOND)
    const now = writeLockFile({ apps: [makeApproval({ ...code, codeHash: 'ab'.repeat(32) })] })
    const r = await check({ file: 'clavis.lock', now, before: null, node: [stack.node], api: stack.api, onChange: 'warn' })
    expect(r).toMatchObject({ failed: true, ok: false })
    expect(r.notes.some(n => n.title === 'The code hash is not right')).toBe(true)
  })
  test('names cannot carry markdown, HTML or log commands', async () => {
    expect(plain('<img src=x>|`a`[b](c)')).not.toMatch(/[<>|`[\]()]/)
    const code = await new Clavis({ node: stack.node, api: stack.api }).look(SECOND)
    const now = writeLockFile({ apps: [makeApproval(code, { name: '</code>|::error::x' })] })
    const r = await check({ file: 'clavis.lock', now, before: null, node: [stack.node], api: stack.api, onChange: 'fail' })
    expect(r.summary).not.toContain('</code>|')
  })
})
