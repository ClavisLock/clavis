import { createApi } from './api/index.ts'
import { createEngine } from './app.ts'
import { readConfig } from './config.ts'
import { log } from './log.ts'

const config = readConfig()
const engine = createEngine(config)
const api = createApi(engine)
api.server.listen(config.port, config.host, () => log('info', 'engine started', { port: config.port, nodes: engine.node.stats.map(s => (s.backup ? 'backup' : s.host)), model: Boolean(config.openrouterKey) }))
for (const s of ['SIGINT', 'SIGTERM'] as const)
  process.on(s, () => {
    api.close()
    engine.stop()
    setTimeout(() => process.exit(0), 300)
  })
process.on('unhandledRejection', e => log('error', 'unhandled', { why: e instanceof Error ? e.message : String(e) }))
