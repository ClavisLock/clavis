// Starts the test stack for programs in other languages. Prints one line of JSON, then takes words on standard input: "swap" puts new code on the app, "swap back" the old one again.
import { createInterface } from 'node:readline'
import { serializeTransaction, toBase64 } from '@clavis/core'
import { wallet } from './fake-chain.ts'
import { callWith, publish, setSettings } from './settings-app.ts'
import { APP, SECOND, startStack } from './stack.ts'
import { callApps, memoOne, USER } from './world.ts'

const site = process.env.STACK_SITE
const stack = await startStack({ port: Number(process.env.STACK_PORT ?? 0), ...(site ? { env: { CLAVIS_TOKEN_MINT: wallet('mint'), CLAVIS_SITE_URL: site } } : {}) })
// with a site there is a token as well, so that its holders can sign in
if (site) stack.engine.levels.start()
for (const p of [APP, SECOND]) await stack.engine.settings.learn(p)
// the user of the tests used the first app not long ago
stack.world.tx(APP, [USER], new Uint8Array([1]))
stack.world.tick(30)
const say = (o: object) => console.log(JSON.stringify(o))
const tx = (apps: string[]) => toBase64(serializeTransaction(callApps(apps)))
say({ node: stack.node, api: stack.api, app: APP, second: SECOND, transaction: tx([APP]), withSettings: toBase64(serializeTransaction(callWith(APP))), noRoom: toBase64(serializeTransaction(callWith(APP, undefined, { text: 'x'.repeat(895) }))), both: tx([APP, SECOND]), user: USER })
createInterface({ input: process.stdin }).on('line', async line => {
  const [word, more] = line.trim().split(' ')
  if (word === 'swap') {
    await stack.swap(APP, more === 'back' ? memoOne() : undefined)
    await stack.settled()
    say({ done: true })
  }
  if (word === 'hold') {
    stack.world.give(USER, Number(more))
    say({ done: true })
  }
  // settings {"fee":500}: the first time the app gets an interface file, later the engine sees a change
  if (word === 'settings') {
    setSettings(stack.world, APP, JSON.parse(more ?? '{}'))
    if (stack.engine.settings.of(APP).state === 'ready') await stack.engine.settings.round()
    else {
      publish(stack.world, APP)
      await stack.engine.settings.learn(APP)
    }
    say({ done: true })
  }
  if (word === 'run') say({ ok: stack.world.run(new Uint8Array(Buffer.from(more!, 'base64'))).ok })
}).on('close', () => {
  stack.close()
  process.exit(0)
})
