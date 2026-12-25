# Settings lock

An app can change without any new code. Its team can raise a fee, move the admin key to another wallet or switch the price feed, and the code stays the same. The settings lock covers that too.

## What it checks

Many apps keep their settings in an account of their own on Solana. When you approve such an app, your approval holds a copy of the values. The lock then compares that account with your copy inside the transaction. If one value is different, the whole transaction fails.

| | |
|---|---|
| Fees and limits | the numbers the app runs on, and switches such as paused |
| Admin keys | who can change the settings, and where fees go |
| Price sources | which price feed the app reads |

Totals, balances and prices move with every trade. They are not settings, so they are left out. The same goes for the books of an app, such as what it still has to pay out, and for exchange rates that follow the market.

A large number that changes three times in a day is left out as well, whatever its name says. For a rate, a switch or an address it takes twelve. Some addresses do move by themselves, such as the receiver of an app that pays whoever makes the next block.

## In the browser

Open the page of an app and look for its settings. **Approve** takes them in together with the code. In the rules of an approval you can switch that off, or on for an app you approved before.

When a setting changes, your lock is shut. You see the old value next to the new one, and you decide whether to approve it.

## On the command line

```bash
clavis settings 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P
clavis approve 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P --settings --yes
clavis check
```

An app you approved with its settings keeps them when you approve a new version.

## In code

```ts
import { Clavis } from 'clavis-sdk'

const clavis = new Clavis()
await clavis.approve('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', { settings: true })

const result = await clavis.lock(transaction)
if (result.ok) console.log(result.settings.locked)
else console.log(result.message)
```

```python
from clavis_sdk import Clavis

clavis = Clavis()
clavis.approve("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", settings=True)
print(clavis.lock(transaction).settings)
```

## Before and after

Clavis reads the settings of the apps people use most every minute, and those of the others every ten minutes. Each change is an event in [the feed](/feed) with the value before and the value after. Alerts and [webhooks](/docs/webhooks) have the kind `settings` for it.

Clavis also looks for the transaction that made the change. When exactly one can have done it, the event links to it and carries its time. When there are several, the event says when the change was seen and names none.

```bash
curl "$CLAVIS_API/v1/feed?kinds=settings&limit=5"
curl "$CLAVIS_API/v1/apps/6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P/settings"
```

## Where the values come from

The Clavis server only says which accounts hold the settings and what the parts are called. The values in your approval are read from your own Solana node, and two nodes have to agree where that is possible. While a transaction is being locked, the server is not asked about settings at all.

## What it does not cover

- **Apps without an interface file.** Clavis finds settings through the file a team puts on Solana to describe its app. Without that file it cannot tell what is a fee and what is a balance, so it locks the code and says that the settings are not in the lock.
- **Settings of a single pool, market or vault.** Only settings that count for the whole app are locked. The fee of one pool can still change.
- **Names it does not know.** Settings are recognised by the name the team gave them. The list on the page of an app shows which ones are in.
- **Lists with a changing length.** What comes after one in an account cannot be read reliably and is left out.

## When it does not fit

The settings lock adds about 60 to 130 bytes for each settings account a transaction uses. When there is no room for it you are asked, and nothing is left out in silence. The extension offers to lock only the code for that transaction. In the SDK that is `settings: 'code-only'`, on the command line `--code-only`. Without it you get no transaction.
