# Feed data

All data comes from Solana itself, by asking a public node for lists and comparing them.

## Sources and pace

| What | Question to the node | Pace |
|---|---|---|
| new versions | ProgramData headers whose deploy slot is in the current or previous window of 65,536 slots | every 15 s |
| open uploads | all Buffer headers | every 20 s |
| key changes, closed apps | all ProgramData headers | every 10 min |
| address book | all Program accounts | every 6 h, and at once for an unknown ProgramData |
| source records | verified build records and program metadata | every hour |
| settings of apps | the accounts that hold them, 100 in one question | every minute for the 150 most used apps with settings, every 10 min for the others |
| where settings are | the interface file on chain, real transactions of the app, and its accounts of that kind | after every deploy, and once a day |
| which apps are used | programs called in sampled blocks | one block every 30 s |
| full code | ProgramData of the apps on the save list, one at a time | queue |
| old versions | the public upload transactions of the version before | queue, about one transaction a second |

## Events

Every event has `id`, `kind`, `program`, `slot`, `time` (unix seconds) and `seen` (when the engine noticed).

| Kind | When |
|---|---|
| `change` | the deploy slot of an app moved. Carries `from` and `to` version ids where the code is saved |
| `new` | an app that was not on the list before |
| `key` | the upgrade key moved. Carries `from` and `to` |
| `frozen` | the upgrade key was removed for good |
| `closed` | the app was closed |
| `upload` | an open upload now belongs to a key that holds one or more apps (early warning) |
| `settings` | a setting of the app is another one. Carries every changed setting with `from` and `to` |

`time` is the block time of the slot when the node gives it, otherwise an estimate from known slot times and marked
`timeExact: false`.

## Settings

- Fields are sorted by fixed rules over their names: fee, limit, switch, admin, price. Names that say total, last, accrued and the like are left out.
- Reading stops at the first field whose length changes, because nothing behind it has a certain place.
- A kind of account counts when the app has at most 40 of them. More than that belong to pools or people.
- What is there at the first look is not news. A later answer from a node that is behind is ignored.
- A field that changes three times in a day is not a setting, whatever it is called. It is left out from then on, and taken out of earlier events.
- `time` is when the change was seen.

## Versions

A version is the code of one app at one deploy slot. Its id is `<program>:<slot>`. The code is stored once per SHA-256,
compressed. Findings (instructions, text, IDL, functions) are computed once per code hash and stored next to it.

## Save list

The save list holds the apps seen in sampled blocks, apps with an open upload on their key, apps somebody asked for, and every
app at the moment it changes. A version not on disk is shown as "not saved", with a rebuild from its public uploads where those exist.

## Early warning

- An open upload is shown when its key also holds apps.
- One key can hold many apps. Until the uploaded code is matched, the text is "one of these N apps".
- The code is matched by comparing its text and functions with the saved versions of those apps. A match below the
  threshold stays "one of these". This is also true when the key holds a single app, because anyone can hand an upload
  to a key without its holder signing.
- One app gets at most 3 upload events in a day. Every open upload stays on the early warning page.
- The strong signal is a hand-over: the upload's key becomes the key of an app.
- Notice time depends on the team. When code is handed to a team wallet it is often hours. When one wallet does it all
  it is often under 30 seconds. Nothing promises a minimum.

## Levels for holders

- The balance of a holder is read at sign-in, before long work and every four hours. A lower balance counts after a second reading 45 seconds later.
- Votes are counted every six hours, from all balances read together. The ten apps on top are read first.
- An app is known when it has a public name and was seen in use. Its key is then a known key. A new app is on the radar when a
  known key signed its deploy, and marked as handed over when somebody else did.
- A kept transaction is saved with its accounts a few minutes after it happened. It runs only when it also runs on the code that was live then.
  When a price has moved past its limit, the pools are set back to what they held right before it, and the answer says so.
- Accounts that a transaction made itself are left out, so that it runs like the first time.
- Runs are kept by app, old code, new code and transaction, and never done twice. One test runs at a time.
