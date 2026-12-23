// Writes the type files and puts the types of the core next to them, because the core is not published on its own.
import { execFileSync } from 'node:child_process'
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const here = new URL('..', import.meta.url).pathname
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript')), 'tsc.js')
execFileSync(process.execPath, [tsc, '--project', 'tsconfig.types.json'], { cwd: here, stdio: 'inherit' })
cpSync(join(here, '../core/dist'), join(here, 'dist/core'), { recursive: true, filter: f => !f.endsWith('.js') })
for (const f of readdirSync(join(here, 'dist')).filter(f => f.endsWith('.d.ts'))) {
  const path = join(here, 'dist', f)
  writeFileSync(path, readFileSync(path, 'utf8').replaceAll('@clavis/core', './core/index.js'))
}
