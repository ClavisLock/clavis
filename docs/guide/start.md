# Start here

Whoever holds the upgrade key of a Solana app can replace its code at any time. Your wallet does not tell you when that happens.

Clavis is a lock for that. You approve an app as it is today. If the code changes, your next transaction through the lock fails, and nothing in it happens, until you have read what changed and approved the new version.

## In the browser

1. Open the site and connect your wallet. You see the apps you used lately, and who can change each of them.
2. Approve the ones you use. Approvals are kept in your browser, not on a server.
3. Install the extension. It adds the lock to transactions before your wallet shows them to you. On a phone, use the [phone app](/docs/phone).

## On the command line

You need Node 20 or newer.

```bash
npx clavis-sdk look JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4
npx clavis-sdk approve JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 --yes
npx clavis-sdk check
```

`check` compares every app in `clavis.lock` with Solana. It ends with an error when one of them is not what you approved, so it fits into any script.

## In code

```ts
import { Clavis } from 'clavis-sdk'

const clavis = new Clavis()
await clavis.approve('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')

const locked = await clavis.lock(transaction)
if (locked.ok) await sign(locked.transaction)
else console.log(locked.message)
```

## What it does not do

- It cannot add anything to a transaction the app has signed before your wallet sees it. The extension tells you when that is the case.
- It locks code, and [settings](/docs/settings) where they can be read. Prices and pools still change all the time.
- It does not say whether an app is good. It makes sure you run the code you decided on.
