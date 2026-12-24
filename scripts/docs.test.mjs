// Runs every example in docs/guide and in the README files against a local Solana and a local engine.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { parse as parseYaml } from 'yaml'
import { parseLockFile } from '../packages/core/dist/index.js'

const root = new URL('..', import.meta.url).pathname
const REAL = /JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4|6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P/g
const pages = [...readdirSync(join(root, 'docs/guide')).filter(f => f.endsWith('.md')).map(f => `docs/guide/${f}`), 'README.md', 'packages/sdk/README.md', 'packages/mcp/README.md', 'packages/python/README.md', 'action/README.md', 'extension/README.md', 'engine/README.md']
const blocks = pages.flatMap(page => {
  let text = ''
  try {
    text = readFileSync(join(root, page), 'utf8')
  } catch {
    return [{ page, n: 0, lang: 'missing', code: '' }]
  }
  return [...text.matchAll(/^```(\w*)\n([\s\S]*?)^```$/gm)].map((m, i) => ({ page, n: i + 1, lang: m[1], code: m[2] }))
})

let stack, child
const dirs = new Map()
before(async () => {
  child = spawn(process.execPath, ['--import', 'tsx', 'test/stack-server.ts'], { cwd: join(root, 'engine'), stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, CLAVIS_QUIET: '1' } })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  stack = JSON.parse((await lines.next()).value)
  // the app of the examples has settings
  child.stdin.write('settings {}\n')
  await lines.next()
})
after(() => {
  child.stdin.end()
  for (const d of dirs.values()) rmSync(d, { recursive: true, force: true })
})

/** One folder per page, as if somebody follows the page from top to bottom. */
function folder(page) {
  if (dirs.has(page)) return dirs.get(page)
  const dir = mkdtempSync(join(tmpdir(), 'clavis-docs-'))
  dirs.set(page, dir)
  mkdirSync(join(dir, 'bin'))
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'))
  symlinkSync(join(root, 'extension'), join(dir, 'extension'))
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
  writeFileSync(join(dir, 'transaction.txt'), stack.transaction)
  writeFileSync(join(dir, 'prelude.ts'), `export const transaction = new Uint8Array(Buffer.from('${stack.transaction}', 'base64'))\nexport const sign = async (t: Uint8Array) => t\n`)
  writeFileSync(join(dir, 'prelude.py'), `import base64\ntransaction = base64.b64decode('${stack.transaction}')\ndef sign(t):\n    return t\n`)
  const cli = join(root, 'packages/sdk/dist/cli.js')
  writeFileSync(join(dir, 'bin/clavis'), `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`, { mode: 0o755 })
  writeFileSync(join(dir, 'bin/npx'), `#!/bin/sh\n[ "$1" = "clavis-sdk" ] || { echo "unknown package $1"; exit 9; }\nshift\nexec clavis "$@"\n`, { mode: 0o755 })
  return dir
}
const env = dir => ({ PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, CLAVIS_API: stack.api, CLAVIS_NODE: stack.node, CLAVIS_QUIET: '1', CLAVIS_EXTENSION_DIST: join(dir, 'built'), PYTHONPATH: `${join(root, 'packages/python')}:${dir}`, PYTHONDONTWRITEBYTECODE: '1' })
const run = (dir, file, args) =>
  new Promise(done => execFile(file, args, { cwd: dir, env: env(dir), timeout: 60_000 }, (error, stdout, stderr) => done({ code: error ? (error.code ?? 1) : 0, stdout, stderr })))

const names = { npm: JSON.parse(readFileSync(join(root, 'packages/sdk/package.json'))).name }
const repository = 'https://github.com/ClavisLock/clavis.git'

for (const { page, n, lang, code: written } of blocks)
  test(`${page} example ${n} (${lang || 'no language'})`, async () => {
    const dir = folder(page)
    const code = written.replaceAll(REAL, stack.app)
    switch (lang) {
      case 'bash': {
        for (const m of code.matchAll(/^npm install (?:--global )?(\S+)$/gm)) assert.equal(m[1], names.npm)
        // the Python package is not on PyPI, so it has to come from this repository
        for (const m of code.matchAll(/^pip install (\S+)$/gm)) assert.equal(m[1], `"git+${repository}#subdirectory=packages/python"`)
        const left = code.replace(/^(npm|pip) install .*$/gm, '').trim()
        if (!left) return
        if (!left.includes('approve') && left.includes('clavis') && !left.startsWith('curl')) await run(dir, 'sh', ['-c', `clavis approve ${stack.app} --yes`])
        const r = await run(dir, 'bash', ['-e', '-c', left])
        assert.equal(r.code, 0, `${r.stdout}\n${r.stderr}`)
        if (left.startsWith('curl') && !left.includes('/stream'))
          for (const line of r.stdout.replaceAll('}{', '}\n{').split('\n').filter(Boolean)) {
            const body = JSON.parse(line)
            // the example address of a webhook does not exist, everything else has to be right
            assert.ok(!body.error || body.error.code === 'no-answer', line)
          }
        return
      }
      case 'ts': {
        const used = ['transaction', 'sign'].filter(w => new RegExp(`\\b${w}\\b`).test(code))
        const file = `example-${n}.ts`
        writeFileSync(join(dir, file), `${used.length ? `import { ${used.join(', ')} } from './prelude.js'\n` : ''}${code}\nexport {}\n`)
        const types = await run(dir, process.execPath, [join(root, 'node_modules/typescript/lib/tsc.js'), '--noEmit', '--strict', '--skipLibCheck', '--target', 'es2022', '--module', 'nodenext', '--types', 'node', file])
        assert.equal(types.code, 0, types.stdout)
        const r = await run(dir, process.execPath, ['--import', 'tsx', file])
        assert.equal(r.code, 0, r.stderr)
        return
      }
      case 'python': {
        writeFileSync(join(dir, `example_${n}.py`), `from prelude import sign, transaction\nfrom clavis_sdk import Clavis\n${/with_lock/.test(code) ? `Clavis().look("${stack.app}")\n` : ''}${code}`)
        const r = await run(dir, 'python3', [`example_${n}.py`])
        assert.equal(r.code, 0, r.stderr)
        return
      }
      case 'json': {
        const o = JSON.parse(written)
        if (o.clavis) assert.equal(parseLockFile(written).apps.length, o.apps.length)
        return
      }
      case 'yaml': {
        const flow = parseYaml(written)
        const action = parseYaml(readFileSync(join(root, 'action/action.yml'), 'utf8'))
        const step = Object.values(flow.jobs).flatMap(j => j.steps).find(s => /action/.test(s.uses) && !/checkout/.test(s.uses))
        for (const k of Object.keys(step.with ?? {})) assert.ok(k in action.inputs, k)
        return
      }
      case 'text':
        return
      default:
        assert.fail(lang === 'missing' ? 'this page does not exist' : 'an example without a language cannot be tested')
    }
  })

test('the tables name every tool, input and command that exists, and no other', async () => {
  const guide = f => readFileSync(join(root, 'docs/guide', f), 'utf8')
  const tools = [...readFileSync(join(root, 'packages/mcp/src/server.ts'), 'utf8').matchAll(/^\s+(?:tool\()?'(\w+_\w+)',/gm)].map(m => m[1]).sort()
  assert.deepEqual([...guide('agents.md').matchAll(/^\| `(\w+)` \|/gm)].map(m => m[1]).sort(), tools)
  const commands = [...readFileSync(join(root, 'packages/sdk/src/cli.ts'), 'utf8').matchAll(/^ {6}case '(\w+)': \{/gm)].map(m => m[1]).sort()
  assert.deepEqual([...guide('cli.md').matchAll(/^\| `clavis (\w+)/gm)].map(m => m[1]).sort(), commands)
  const file = parseYaml(readFileSync(join(root, 'action/action.yml'), 'utf8'))
  const inputs = [...Object.keys(file.inputs), ...Object.keys(file.outputs ?? {})]
  for (const m of guide('github.md').matchAll(/^\| `([\w-]+)` \| (`|public)/gm)) assert.ok(inputs.includes(m[1]), m[1])
})
