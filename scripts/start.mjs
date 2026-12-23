// Builds what is missing, then runs the engine and the site together. `npm run dev` does the same with live reload.
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const dev = process.argv.includes('--dev')
const enginePort = Number(process.env.CLAVIS_ENGINE_PORT ?? 8787)
const sitePort = Number(process.env.CLAVIS_SITE_PORT ?? 3000)

const free = port => new Promise(done => {
  const s = createServer().once('error', () => done(false)).once('listening', () => s.close(() => done(true)))
  s.listen(port)
})
for (const [what, port, setting] of [['engine', enginePort, 'CLAVIS_ENGINE_PORT'], ['site', sitePort, 'CLAVIS_SITE_PORT']])
  if (!(await free(port))) {
    console.error(`Port ${port} for the ${what} is in use. Name another one with ${setting}.`)
    process.exit(1)
  }

const engine = `http://localhost:${enginePort}`
const site = `http://localhost:${sitePort}`
const env = { ...process.env, CLAVIS_API: engine, NEXT_PUBLIC_API_URL: engine, NEXT_PUBLIC_SITE_URL: site, CLAVIS_SITE_URL: site, CLAVIS_API_URL: engine }
const must = args => {
  const r = spawnSync('npm', args, { cwd: root, stdio: 'inherit', env })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
if (!dev || !existsSync(join(root, 'packages/sdk/dist/index.js')) || !existsSync(join(root, 'web/public/clavis-extension.zip'))) must(['run', '-s', 'build'])
if (!dev) must(['run', '-s', 'build', '-w', 'web'])

const children = []
const start = (cwd, args, extra = {}) => {
  const child = spawn(process.execPath, args, { cwd: join(root, cwd), stdio: 'inherit', env: { ...env, ...extra } })
  children.push(child)
  child.on('exit', code => stop(code ?? 0))
}
let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const c of children) c.kill('SIGTERM')
  setTimeout(() => process.exit(code), 1500)
}
process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())

start('engine', ['--import', 'tsx', 'src/main.ts'], { PORT: String(enginePort) })
start('web', [join(root, 'node_modules/next/dist/bin/next'), dev ? 'dev' : 'start', '-p', String(sitePort)])
console.log(`\nEngine  ${engine}\nSite    ${site}\n`)
