# clavis-sdk

A lock for Solana apps. Only runs the code you approved.

```bash
npm install clavis-sdk
```

```ts
import { Clavis } from 'clavis-sdk'
import { fileStore } from 'clavis-sdk/node'

const clavis = new Clavis({ store: fileStore('clavis.lock') })

// after a person has said yes
await clavis.approve('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', { name: 'Jupiter' })

const result = await clavis.lock(transaction)
if (result.ok) await sign(result.transaction)
else console.log(result.code, result.message)
```

If the code of an approved app changes, the locked transaction fails and nothing in it happens.

It works in Node, in browsers and in edge functions, with bytes, with `@solana/web3.js` and with `@solana/kit`.

## The command

```bash
npx clavis-sdk look JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4
npx clavis-sdk approve JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 --yes
npx clavis-sdk check
```

Approvals are kept in `clavis.lock`. Put it into your repository like any other lock file.

## Good to know

- Nothing can be added to a transaction that is already signed. `lock` says so.
- With `settings: true` in `approve`, the fees, limits, admin keys and price feeds of an app are locked too, where they can be read. Prices and pools still change all the time.
- The check runs in Lighthouse, a Solana program without an upgrade key.

MIT. You use it at your own risk.
