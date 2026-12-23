// Starts the test stack for programs in other languages. Prints one line of JSON, then takes the word "swap" on standard input.
import { createInterface } from 'node:readline'
import { serializeTransaction, toBase64 } from '@clavis/core'
import { APP, SECOND, startStack } from './stack.ts'
import { callApps, USER } from './world.ts'

const stack = await startStack(process.env.STACK_PORT ? { port: Number(process.env.STACK_PORT) } : {})
// the user of the tests used the first app not long ago
stack.world.tx(APP, [USER], new Uint8Array([1]))
stack.world.tick(30)
const say = (o: object) => console.log(JSON.stringify(o))
const tx = (apps: string[]) => toBase64(serializeTransaction(callApps(apps)))
say({ node: stack.node, api: stack.api, app: APP, second: SECOND, transaction: tx([APP]), both: tx([APP, SECOND]), user: USER })
createInterface({ input: process.stdin }).on('line', async line => {
  const [word, more] = line.trim().split(' ')
  if (word === 'swap') {
    await stack.swap()
    await stack.settled()
    say({ done: true })
  }
  if (word === 'run') say({ ok: stack.world.run(new Uint8Array(Buffer.from(more!, 'base64'))).ok })
}).on('close', () => {
  stack.close()
  process.exit(0)
})
