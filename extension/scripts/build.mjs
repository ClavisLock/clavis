// Builds the extension into dist/ and packs it into web/public/clavis-extension.zip, where the site offers it.
// CLAVIS_API_URL and CLAVIS_SITE_URL name the engine and the site it belongs to. CLAVIS_NODES names Solana nodes, separated by commas,
// when it should not ask the public ones.
import { build } from 'esbuild'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { zip } from './zip.mjs'

const here = new URL('..', import.meta.url).pathname
const root = join(here, '..')
const dist = process.env.CLAVIS_EXTENSION_DIST ?? join(here, 'dist')
const source = readFileSync(join(root, 'packages/core/src/address.ts'), 'utf8')
const written = name => new RegExp(`${name} = '([^']+)'`).exec(source)[1]
const address = (setting, name) => new URL(process.env[setting] || written(name)).origin
const api = address('CLAVIS_API_URL', 'API_ADDRESS')
const site = address('CLAVIS_SITE_URL', 'SITE_ADDRESS')

rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })
await build({
  entryPoints: ['page', 'bridge', 'worker', 'window', 'popup', 'options'].map(n => join(here, `src/${n}.ts`)),
  outdir: dist, bundle: true, format: 'iife', target: 'chrome120', legalComments: 'none', minify: false, logLevel: 'warning', charset: 'utf8',
  define: { __API__: JSON.stringify(api), __SITE__: JSON.stringify(site), __NODES__: JSON.stringify((process.env.CLAVIS_NODES ?? '').split(',').filter(Boolean)) },
})
cpSync(join(here, 'static'), dist, { recursive: true, filter: f => !/\/\._|\.DS_Store$/.test(f) })
mkdirSync(join(dist, 'fonts'))
for (const f of ['AlbertSans-normal.woff2', 'Newsreader-normal.woff2', 'SplineSansMono-normal.woff2', 'LICENSE.txt']) cpSync(join(root, 'web/public/fonts', f), join(dist, 'fonts', f))
cpSync(join(root, 'LICENSE'), join(dist, 'LICENSE'))
if (!process.env.CLAVIS_EXTENSION_DIST) {
  const out = join(root, 'web/public/clavis-extension.zip')
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, zip(dist, 'clavis-extension'))
  console.log(`Extension for ${site}, engine ${api}\n${dist}\n${out}`)
}
