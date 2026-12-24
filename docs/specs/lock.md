# Lock rules

The lock is one or more check instructions added to the user's own transaction. If a check fails, the whole
transaction fails and nothing in it happens. The checks are run by [Lighthouse](https://github.com/Jac0xb/lighthouse),
an existing public Solana program (`L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95`) that has no upgrade key. Clavis has no
on-chain program of its own.

## What an approval is

An approval is a record the user makes and keeps.

| Field | Meaning |
|---|---|
| `program` | the app's address |
| `slot` | the deploy slot in the app's ProgramData account when it was approved |
| `codeHash` | SHA-256 of the code with trailing zero bytes removed (the same way `solana-verify` hashes) |
| `authority` | who held the upgrade key, or `null` when nobody can change the app |
| `rule` | which checks go into the transaction, see below |
| `approvedAt`, `expiresAt` | unix seconds, `expiresAt` optional |
| `settings` | optional copy of the app's settings, see [Settings](#settings) |

The Solana loader allows at most one deploy of a program per slot, and it writes the slot into ProgramData. So a deploy
slot names exactly one version of the code. `codeHash` lets people and tools compare versions; the slot is what the
transaction checks.

## Rules

| Rule | Check in the transaction |
|---|---|
| exact code (`code: "exact"`, default) | `ProgramData.slot == approved slot` |
| wait (`code: "wait"`, `waitSeconds`) | approved version: as exact. A newer version: `ProgramData.slot == its slot` and `Clock.slot >= its slot + N` |
| key holder (`key: true`) | `ProgramData.upgrade_authority == approved authority` (also when that is "nobody") |
| key holder only (`code: "any"`, `key: true`) | only the authority check |
| time limit (`expiresAt`) | `Clock.unix_timestamp <= expiresAt` |

`N` is `ceil(waitSeconds * 1000 / minSlotMs)`. `minSlotMs` is never more than 200 and is lower if the network is measured to
run faster than that, so the wait can turn out longer than asked but not shorter while slots take at least
`minSlotMs`. Both numbers in the wait rule are checked on chain, so a node that lies about the version or the
current slot can only make the transaction fail.

## Settings

An app can keep fees, limits, admin keys and the address of its price feed in accounts of its own. They change without a deploy.
With `settings` in the approval the transaction checks them as well.

`settings.types` describes each kind of account: its name, its first eight bytes, the named fields, and up to 8 spans of bytes that are
compared, 4,096 bytes together at most. `settings.accounts` holds up to 64 accounts with a copy of those spans. Every field lies inside a span.

- Each span becomes one check. A short one is written out (`AssertAccountData`, bytes equal). A long one is compared by its Keccak-256
  hash (`AssertAccountInfo`, `VerifyDatahash`), whichever is shorter.
- Only accounts that are in the transaction are checked. A settings account that is not in it cannot matter to it.
- A settings account that sits behind a lookup table is written into the transaction itself. So the app reads exactly the account that is
  checked, whatever a node said about the table.
- A settings account of a known kind that is in the transaction and not in the approval stops the client (status `settings`), such as a
  new fee tier.
- Bytes between two settings are taken along only when they are an address, a yes or no, or named as padding. A number that is not a
  setting may move with every trade.

Where settings are comes from the engine, which reads the interface file the team put on chain. The values always come from the user's
own Solana node when the approval is made. The engine is not asked while a transaction is being locked.

## Where the approved version comes from

Only from the user's own approval record, or from a team list whose signatures the client has checked. Never from what a
server answers while a transaction is being locked. A server or node can report "the code is different now". It cannot
change what the lock compares with.

## Adding it to a transaction

1. Parse the wire bytes: legacy, v0 or v1. Unknown versions are refused.
2. If any signature is present the transaction cannot be changed: `already-signed`.
3. Find every account in the transaction, including those behind lookup tables. Solana only lets a program call programs that are
   listed in the transaction, so this list contains every app that can be reached, directly or through another app.
4. For each approved app in the list, add its ProgramData account (read only) and the checks. The checks go last, so the
   position of the app's own instructions does not move.
5. If the transaction sets a compute limit or a loaded data limit, raise it by what the checks need.
6. Check the size (1,232 bytes for legacy and v0, 4,096 for v1), the number of accounts and the number of instructions.
   When it does not fit: `too-big` with the number of bytes missing. Nothing is left out silently. When only the settings do not fit,
   the caller can ask for the code alone (`settings: 'code-only'`), and the answer says `leftOut: true`.

One app costs 81 bytes (82 in a v1 transaction) and about 1,200 compute units. Each further app costs 49 bytes (50 in v1). A
transaction may use at most 64 accounts, and the lock counts towards that.

When a transaction does not fit, it can be rewritten as v1, which has room for 4,096 bytes, if the wallet accepts that version.

## Extending an app

The loader also writes a new deploy slot when a team only makes room for a bigger program. The lock stops then as well.
The code hash shows that the code is the same, and the app says so when it asks for the new approval.

## What the lock does not cover

- Transactions the app has already signed before the wallet sees them.
- Data an app reads. Prices and pools change all the time. Settings are covered when they are in the approval: only for apps with an
  interface file on chain, only settings of the whole app and not those of a single pool, market or vault, and only what the names in
  that file tell.
- What an app does with the code that was approved.
