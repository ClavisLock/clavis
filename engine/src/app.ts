import { join } from 'node:path'
import { SolanaNode } from './chain/node.ts'
import type { Config } from './config.ts'
import { type Db, getMeta, now, openDb, setMeta } from './db.ts'
import { Explainer } from './explain/index.ts'
import { type ExplainModel, OpenRouter } from './explain/model.ts'
import { Jobs } from './jobs.ts'
import { log, reason } from './log.ts'
import { clean } from './clean.ts'
import { Levels } from './levels/index.ts'
import { seedNames } from './names.ts'
import { Pipeline } from './pipeline.ts'
import { Lab } from './program/lab.ts'
import { readAllRecords } from './sources.ts'
import { SettingsWatch } from './settings/index.ts'
import { CodeStore } from './store.ts'
import { Keeper } from './token/keeper.ts'
import { sampleBlock } from './usage.ts'
import { type EventRow, Watcher } from './watch.ts'

export interface Engine {
  config: Config
  db: Db
  node: SolanaNode
  store: CodeStore
  jobs: Jobs
  lab: Lab
  pipeline: Pipeline
  watcher: Watcher
  explainer: Explainer
  settings: SettingsWatch
  levels: Levels
  listeners: Set<(e: EventRow, stage: 'seen' | 'ready') => void>
  stop(): void
}

export function createEngine(config: Config, options: { node?: SolanaNode; model?: ExplainModel | null; dbPath?: string } = {}): Engine {
  const db = openDb(options.dbPath ?? join(config.dataDir, 'clavis.db'))
  const node = options.node ?? new SolanaNode(config.nodes, config.backupNodes)
  const store = new CodeStore(db, join(config.dataDir, 'code'))
  const jobs = new Jobs(db)
  const lab = new Lab()
  const model = options.model !== undefined ? options.model : config.openrouterKey ? new OpenRouter(config.openrouterKey, { small: config.modelSmall, large: config.modelLarge }, config.siteUrl) : null
  const explainer = new Explainer(db, model)
  const listeners: Engine['listeners'] = new Set()
  // made below, once the parts it uses are there
  let levels: Levels | null = null
  const tell = (e: EventRow, stage: 'seen' | 'ready') => {
    quiet(() => levels?.event(e, stage))
    for (const l of listeners)
      try {
        l(e, stage)
      } catch (err) {
        log('warn', 'listener failed', { why: reason(err) })
      }
  }
  const pipeline: Pipeline = new Pipeline(db, node, store, jobs, lab, { onReady: e => tell(e, 'ready'), onUpload: e => tell(e, 'seen'), onCode: (address, program) => quiet(() => levels?.code(address, program)), onDetails: e => quiet(() => levels?.details(e)) }, async (e, final) => void (await explainer.explain(pipeline, e, final)))
  const watcher = new Watcher(db, node, jobs, e => {
    if (e.kind === 'key' || e.kind === 'frozen') void explainer.explain(pipeline, e, false).catch(() => {})
    tell(e, 'seen')
  })
  const keeper = config.tokenMint ? new Keeper(db, node, { mint: config.tokenMint, key: config.keeperKey, share: config.keeperShare, least: config.keeperLeast }) : null
  const settings = new SettingsWatch(db, node, jobs, e => tell(e, 'seen'))
  let stopped = false
  const parts = { config, db, node, store, jobs, lab, pipeline, watcher, explainer, settings, listeners }
  const engine: Engine = {
    ...parts,
    levels: null as unknown as Levels,
    stop() {
      stopped = true
      watcher.stop()
      jobs.stop()
      lab.close()
    },
  }
  engine.levels = levels = new Levels(engine)
  if (config.watch) void run()

  async function run() {
    for (let i = 0; !stopped; i++) {
      try {
        await watcher.start()
        break
      } catch (e) {
        log('warn', 'start failed, trying again', { why: reason(e) })
        await sleep(Math.min(60_000, 5000 * (i + 1)))
      }
    }
    seedNames(db)
    lab.setKnown((db.prepare('select program from programs where closed = 0').all() as { program: string }[]).map(r => r.program))
    pipeline.start()
    if (levels!.on) {
      levels!.start()
      void every(30_000, () => levels!.tick(), 5000)
      void every(600_000, async () => void (await levels!.radar.readRules()), 90_000)
    }
    void every(3600_000, async () => void (await clean(db, store, store.dir)), 600_000)
    void every(30_000, async () => {
      const r = await sampleBlock(db, node, watcher.currentSlot() - 60)
      setMeta(db, 'blocks_read', Number(getMeta(db, 'blocks_read') ?? 0) + 1)
      setMeta(db, 'transactions_read', Number(getMeta(db, 'transactions_read') ?? 0) + r.transactions)
      watcher.answered.usage = now()
    })
    void every(60_000, () => node.look())
    settings.start()
    void every(120_000, async () => settings.plan(), 45_000)
    void every(60_000, async () => {
      await settings.round()
      watcher.answered.settings = now()
    }, 75_000)
    void every(120_000, async () => pipeline.planUsed(400, watcher.currentSlot() - Math.floor(86_400_000 / watcher.slotMs)), 60_000)
    void every(3600_000, async () => {
      await readAllRecords(db, node)
      watcher.answered.sources = now()
    }, 20_000)
    if (keeper) {
      void every(60_000, () => keeper.read())
      if (keeper.wallet) void every(600_000, () => keeper.round(), 30_000 + Math.random() * 300_000)
    }
    void every(6 * 3600_000, async () => maintain(db), 3600_000)
  }

  async function every(ms: number, f: () => Promise<void>, first = 0) {
    if (first) await sleep(first)
    while (!stopped) {
      try {
        await f()
      } catch (e) {
        log('warn', 'regular task failed', { why: reason(e) })
      }
      await sleep(ms)
    }
  }
  return engine
}

/** A mistake in one listener must not stop what was going on. */
function quiet(f: () => void) {
  try {
    f()
  } catch (e) {
    log('warn', 'levels missed something', { why: reason(e) })
  }
}

/** Old counts fade so that "used" means used lately, and closed uploads are forgotten after a while. */
export function maintain(db: Db) {
  db.transaction(() => {
    db.prepare('update programs set used = cast(used * 0.9 as integer) where used > 0').run()
    db.prepare('delete from uploads where gone > 0 and gone < ? and used_by is null').run(now() - 14 * 86400)
    db.prepare('delete from deliveries where done_at is not null and done_at < ?').run(now() - 14 * 86400)
  })()
  db.pragma('wal_checkpoint(TRUNCATE)')
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
