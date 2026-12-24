# JavaScript and TypeScript

```bash
npm install clavis-sdk
```

It works in Node, in browsers and in edge functions. It takes and gives back transactions as bytes, as `Transaction` or `VersionedTransaction` from `@solana/web3.js`, and as compiled transactions from `@solana/kit`.

## Approve and lock

```ts
import { Clavis } from 'clavis-sdk'
import { fileStore } from 'clavis-sdk/node'

const clavis = new Clavis({ store: fileStore('clavis.lock') })

const app = await clavis.look('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')
console.log(app.slot, app.codeHash, app.authority)

// after a person has said yes
await clavis.approve(app.program, { seen: app, name: 'Jupiter' })

const result = await clavis.lock(transaction)
if (result.ok) {
  await sign(result.transaction)
} else {
  // 'changed', 'not-approved', 'already-signed', 'too-big', 'too-many', 'nothing-to-lock' or 'unreadable'
  console.log(result.code, result.message)
}
```

`seen` holds what the person was shown. If the app changes between looking and approving, `approve` fails.

## Lock everything a key signs

For servers and agents. What the function signs is locked first. If that is not possible it throws, and nothing is signed.

```ts
import { Clavis, NotLockedError, withLock } from 'clavis-sdk'

const clavis = new Clavis()
const signLocked = withLock(clavis, sign)

try {
  await signLocked(transaction)
} catch (error) {
  if (error instanceof NotLockedError) console.log(error.message)
  else throw error
}
```

## Rules

```ts
import { Clavis } from 'clavis-sdk'

const clavis = new Clavis()
await clavis.approve('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', {
  rule: { code: 'wait', key: true, waitSeconds: 86400 },
  expiresAt: Math.floor(Date.now() / 1000) + 30 * 86400,
})
for (const { approval, message } of await clavis.check()) console.log(approval.program, message)
```

`code` is `exact`, `wait` or `any`. `key: true` also checks the upgrade key. `any` only makes sense together with `key: true`.

With `settings: true` the fees, limits, admin keys and price feeds of the app are approved as well, where they can be read. More about the [settings lock](/docs/settings).

## After a transaction failed

```ts
import { Clavis } from 'clavis-sdk'

const clavis = new Clavis()
await clavis.approve('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')
const error = { InstructionError: [1, { Custom: 6001 }] }
const stop = await clavis.whyStopped(error, transaction)
console.log(stop ? stop.message : 'The lock had nothing to do with it.')
```

## Read what changed

```ts
import { ClavisApi } from 'clavis-sdk'

const api = new ClavisApi(process.env.CLAVIS_API)
const { events } = await api.feed({ kinds: ['change'], limit: 5 })
for (const event of events) console.log(event.app.name ?? event.app.program, event.headline)

const stop = api.follow({ onEvent: (event, stage) => console.log(stage, event.headline) })
stop()
```

## Your own node

Free public nodes are used when you name none. For real use give your own, with a second one to compare when you approve.

```ts
import { Clavis } from 'clavis-sdk'

const clavis = new Clavis({ node: ['https://your-node.example', 'https://api.mainnet-beta.solana.com'] })
```

`CLAVIS_NODE` and `CLAVIS_API` in the environment do the same, for the SDK, the command line and the MCP server.
