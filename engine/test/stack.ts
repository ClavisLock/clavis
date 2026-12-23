// Everything running together on local ports: a small Solana, the engine and its API.
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { base58encode } from '@clavis/core'
import { type Api, createApi } from '../src/api/index.ts'
import type { Post } from '../src/api/outside.ts'
import { createEngine, type Engine } from '../src/app.ts'
import { readConfig } from '../src/config.ts'
import { wallet } from './fake-chain.ts'
import { memoOne, memoTwo, World } from './world.ts'

export const APP = wallet('memo app')
export const SECOND = wallet('second app')
export const DEV = wallet('dev')

export interface Stack {
  world: World
  node: string
  api: string
  engine: Engine
  inner: Api
  /** Puts new code on an app and lets the engine see it. */
  swap(program?: string, code?: Uint8Array): Promise<void>
  look(): Promise<void>
  settled(program?: string): Promise<void>
  close(): void
}

export async function startStack(options: { env?: Record<string, string>; post?: Post; port?: number } = {}): Promise<Stack> {
  const dir = mkdtempSync(join(tmpdir(), 'clavis-stack-'))
  const world = new World()
  for (const [p, code] of [[APP, memoOne()], [SECOND, memoOne()]] as const) world.deploy(p, world.upload(p, code, DEV), DEV)
  world.tick(5)
  const node = await world.listen()
  const engine = createEngine(readConfig({ CLAVIS_DATA_DIR: dir, CLAVIS_WATCH: '0', ...options.env }), { node: world.node(), model: null })
  const inner = createApi(engine, options.post ? { post: options.post } : {})
  await new Promise<void>(r => inner.server.listen(options.port ?? 0, '127.0.0.1', r))
  await engine.watcher.start()
  for (const p of [APP, SECOND]) await engine.pipeline.save(p)
  engine.pipeline.start()
  const headers = () =>
    [...world.accounts]
      .filter(([, a]) => a.data[0] === 3 && a.owner.startsWith('BPFLoaderUp'))
      .map(([pda, a]) => ({ pda, slot: Number(new DataView(a.data.buffer, a.data.byteOffset).getBigUint64(4, true)), authority: a.data[12] ? base58encode(a.data.subarray(13, 45)) : null }))
  const look = () => engine.watcher.takeHeaders(headers(), true)
  return {
    world, node: node.url, api: `http://127.0.0.1:${(inner.server.address() as AddressInfo).port}`, engine, inner, look,
    async swap(program = APP, code = memoTwo()) {
      world.tick(60)
      world.upgrade(program, world.upload(`swap ${world.slot}`, code, DEV), DEV)
      await look()
    },
    async settled(program = APP) {
      const end = Date.now() + 30_000
      const waiting = () => engine.db.prepare("select 1 from events e where program = ? and kind = 'change' and not exists (select 1 from explanations x where x.event = e.id)").get(program) || engine.db.prepare("select 1 from jobs where kind in ('save', 'event', 'compare', 'replay', 'explain')").get()
      while (waiting()) {
        if (Date.now() > end) throw new Error('the engine did not finish')
        await new Promise(r => setTimeout(r, 40))
      }
    },
    close() {
      inner.close()
      engine.stop()
      node.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
