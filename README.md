<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/masthead-dark.webp">
  <img src=".github/readme/masthead-light.webp" alt="Clavis. If the code changes, the gate stays shut." width="100%">
</picture>

<br><br>

**[How it works](#one-transaction) · [The 81 bytes](#the-81-bytes) · [What changed](#what-changed-in-plain-english) · [Use it](#use-it) · [Limits](#what-it-does-not-do) · [Run it](#run-it) · [Roadmap](https://clavislock.app/roadmap) · [Docs](docs/guide/start.md)**

[![Site](https://img.shields.io/badge/clavislock.app-1E3228?style=flat)](https://clavislock.app)
[![X](https://img.shields.io/badge/@ClavisLock-171915?style=flat&logo=x&logoColor=F6F1E5)](https://x.com/ClavisLock)
![Solana](https://img.shields.io/badge/Solana-mainnet-1E3228?style=flat&logo=solana&logoColor=F6F1E5)
![Program](https://img.shields.io/badge/own%20program%20on%20Solana-none-1E3228?style=flat)
![SDK](https://img.shields.io/badge/SDK-TypeScript%20%C2%B7%20Python-3F5F4C?style=flat)
![MCP](https://img.shields.io/badge/AI%20agents-MCP-E3A51C?style=flat)
[![Checks](https://img.shields.io/github/actions/workflow/status/ClavisLock/clavis/checks.yml?branch=main&style=flat&label=checks)](https://github.com/ClavisLock/clavis/actions/workflows/checks.yml)
[![License](https://img.shields.io/badge/license-MIT-8F6000?style=flat)](LICENSE)

</div>

<br>

Most Solana apps can be replaced overnight. Whoever holds the upgrade key puts in new code, the address stays the same,
and your wallet does not tell you. The app you looked at yesterday and the app you sign for today can be two different
programs.

**Clavis ties your transactions to the code you approved.** If the code changes, your next transaction through the lock
fails as a whole, until you have read what is new and approved it.

## One transaction

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/lock-dark.svg">
  <img src=".github/readme/lock-light.svg" alt="A transaction with a swap and the lock. While the app runs the approved code, the slots match and it goes through. After the key holder puts in new code, the slots differ and the whole transaction fails." width="100%">
</picture>

Every deploy on Solana writes the slot it happened in into the app's ProgramData account. A program can be deployed at
most once per slot, so **the slot names exactly one version of the code**. The lock is one more instruction in your own
transaction that says which slot you approved.

The check runs on Solana, while the transaction runs. Code that is swapped between your signature and the moment the
transaction lands is stopped too. You sign once, as always.

## The 81 bytes

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/bytes-dark.svg">
  <img src=".github/readme/bytes-light.svg" alt="The 81 bytes the lock adds: 32 for the Lighthouse program, 32 for the ProgramData account and 17 for the check with the approved slot in it." width="100%">
</picture>

This is the whole lock, here for Jupiter at slot 484256245. The check is carried out by
[Lighthouse](https://github.com/Jac0xb/lighthouse), a public Solana program made by others for checks like this one. It
has no upgrade key. Clavis has no program of its own on Solana, so there is none that could be changed.

Five rules, all checked on chain and all part of what you sign:

| Rule | A transaction goes through when |
|:--|:--|
| **Only this version** | the app runs exactly the deploy you approved. This is the default |
| **Wait** | newer code has been live for as long as you say, such as 24 hours. Others go first |
| **Same key** | the upgrade key is still with the holder you approved |
| **Time limit** | your approval has not run out |
| **Same settings** | its fees, limits, admin keys and price feeds are the ones you approved. [Settings lock](docs/guide/settings.md) |

<details>
<summary><b>What happens to a transaction, step by step</b></summary>

<br>

1. The wire bytes are read: legacy, v0 or v1. A transaction that already has a signature cannot be changed, and Clavis says so.
2. Every app the transaction can reach is listed, also those that other apps call and those behind lookup tables.
3. For each app you approved, its ProgramData account and the check are added at the end.
4. If the transaction sets a compute limit, it is raised by what the checks need.
5. If the lock does not fit into 1,232 bytes, you are told how many bytes are missing. Nothing is left out silently.

The full rules are in [docs/specs/lock.md](docs/specs/lock.md).

</details>

## What changed, in plain English

A lock that only says no would be annoying. So an engine reads Solana all day, saves every new version it sees, takes
both versions apart and writes down what is different. **Every sentence has its evidence next to it.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/change-dark.webp">
  <img src=".github/readme/change-light.webp" alt="A real change from 23 December 2026. Six sentences in plain English, each with numbered evidence, and who holds the upgrade key." width="100%">
</picture>

This is a real one. The engine noticed it 10 seconds after it went live, then took five real transactions of the app and
ran them on the old and the new code with the same accounts. Three of them stop on the new code.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/compare-dark.webp">
  <img src=".github/readme/compare-light.webp" alt="The same change side by side: 96 functions the same, 7 changed, 16 new, 30 gone, with the texts and numbers that changed." width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/read-dark.svg">
  <img src=".github/readme/read-light.svg" alt="Solana is asked for new code, open uploads and upgrade keys. Both versions are saved and taken apart: what is in the code, and what it does when real transactions run on both. You get sentences with evidence and a level by fixed rules." width="100%">
</picture>

A change gets a level, such as *Behaviour changed* or *Control changed*. It says what kind of change it is. It is never an
opinion about an app or a team, and it is computed by [fixed rules](docs/specs/change-levels.md), not by a language model.

## Use it

| | For | |
|:--|:--|:--|
| **Browser extension** | people | adds the lock before your wallet shows the transaction. [Guide](docs/guide/extension.md) |
| **SDK** | apps, bots, servers | TypeScript and Python, the same bytes from both. [TypeScript](docs/guide/sdk.md) · [Python](docs/guide/python.md) |
| **MCP server** | AI agents | the agent can look and lock. Approving stays with you. [Guide](docs/guide/agents.md) |
| **Command line** | developers | `clavis.lock`, a lock file for the Solana apps your project calls. [Guide](docs/guide/cli.md) |
| **Phone app** | people | your list, what changed and a swap with the lock, on iPhone and Android. [Guide](docs/guide/phone.md) |
| **GitHub check** | teams | a pull request fails when an app is not what you approved. [Guide](docs/guide/github.md) |
| **Team locks** | teams | one approved list, every change signed by a member. [Guide](docs/guide/teams.md) |
| **API and webhooks** | everybody | the whole feed, open and without a key. [API](docs/guide/api.md) · [Webhooks](docs/guide/webhooks.md) |

> [!NOTE]
> `clavis-sdk` and `clavis-mcp` are on npm. Install the SDK with `npm install clavis-sdk`. The Python package
> installs straight from this repository, the command is in its [guide](docs/guide/python.md).

**Lock everything a key signs.** What the function signs is locked first. If that is not possible it throws, and nothing
is signed.

```ts
import { Clavis, NotLockedError, withLock } from 'clavis-sdk'
import { fileStore } from 'clavis-sdk/node'

const clavis = new Clavis({ store: fileStore('clavis.lock') })

// once, after a person has looked at the app
const app = await clavis.look('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')
await clavis.approve(app.program, { seen: app, name: 'Jupiter' })

const signLocked = withLock(clavis, sign)
try {
  await signLocked(transaction)
} catch (error) {
  if (error instanceof NotLockedError) console.log(error.message)
  else throw error
}
```

**The same in Python**, with no other package needed.

```python
from clavis_sdk import Clavis, FileStore, with_lock

clavis = Clavis(store=FileStore("clavis.lock"))
sign_locked = with_lock(clavis, sign)
```

**For Claude, Cursor, Codex** and every other client that speaks MCP.

```json
{
  "mcpServers": {
    "clavis": { "command": "npx", "args": ["-y", "clavis-mcp"] }
  }
}
```

`find_app` · `check_app` · `what_changed` · `my_approvals` · `recent_changes` · `read_change` · `lock_transaction` · `approve_app`

**On every pull request**, and once a day.

```yaml
name: Clavis
on:
  pull_request:
  schedule:
    - cron: '17 6 * * *'
permissions:
  contents: read
jobs:
  lock:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: ClavisLock/clavis/action@main
```

## For holders of $CLAVIS

The lock, the feed, the warnings and the [wallet check](https://clavislock.app/wallet) are free for everybody. Holders get
work done for them on top. They sign a text to show the wallet is theirs, and nothing is moved.

| Level | Holds | |
|:--|--:|:--|
| **Latch** | 250,000 | a vote on what is read first, a weekly report, a holder card |
| **Bolt** | 1,000,000 | a watch on the wallet, and its last real swaps run on new code |
| **Gate** | 5,000,000 | the launch radar, key watch, and tests before new code goes live |
| **Keystone** | 10,000,000 | one app under constant tests, a live stream, a name on the wall |

What each level does, and how a test works, is in the [guide](docs/guide/levels.md).

## Who could try to get past it

| Attempt | What happens |
|:--|:--|
| Code is swapped after you approved | the slot is another one, the transaction fails |
| Code is swapped after you signed | the check runs when the transaction runs, it fails |
| A fee, an admin key or a price feed is changed without new code | the approved settings are compared in the transaction, it fails |
| New code goes in, does its work, and the old code comes back | every deploy has a new slot, your old approval does not match |
| The changed part moves into a second app | every app the transaction can reach is listed, unapproved ones are shown before you sign |
| Our own server lies about an app | the lock compares with your own approval, never with what the server says |
| A Solana node lies | it can make a transaction fail. It cannot make changed code pass |
| A team list is changed on our server | every change is signed by a member and chained to the first one, clients check all of it |
| A program carries text that speaks to the AI | text from programs is data. A sentence without evidence is dropped |

The complete list, with the limits marked, is the [attack plan](docs/specs/attack-plan.md).

## What it does not do

- It cannot lock a transaction that the app has signed before your wallet sees it. The extension says so.
- It does not see prices or pools. Settings are locked only for apps whose team put an interface file on Solana, and only those of the
  whole app, not of a single pool.
- It does not say whether an app is good. It says whether it is still the one you approved, and what is different if not.
- It never holds money, and it never asks for a key.

## Run it

You need Node 22.15 or newer. No account, no key and no Solana node of your own.

```text
git clone https://github.com/ClavisLock/clavis.git
cd clavis
npm install
npm start
```

This builds the packages, starts the engine and the site, and prints both addresses. The list of all apps is there after
about a minute. The command line then works as well:

```text
node packages/sdk/dist/cli.js look JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4
```

To put it on a host, see [deploy](deploy/README.md): two containers and one volume.

<details>
<summary><b>What is in here</b></summary>

<br>

```text
packages/core      the lock: reads transactions, adds the checks, compares approvals with the chain
packages/sdk       clavis-sdk for JavaScript and TypeScript, with the clavis command
packages/python    clavis-sdk for Python, no dependencies
packages/mcp       clavis-mcp, the MCP server for AI agents
action             the GitHub check for clavis.lock
extension          the browser extension
engine             watches Solana, saves and compares versions, explains changes, serves the API
web                the site and the app
deploy             container files and settings for a host
docs/guide         how to use every part
docs/specs         the exact rules: lock, levels, feed, team lists, privacy, attack plan
```

</details>

<details>
<summary><b>Tests</b></summary>

<br>

```text
npm test                  everything that runs in memory, with real Solana programs
npm run test:docs         runs every example in the docs and in this file
npm run test:validator    real deploys and swaps of code on a local validator, needs the Solana tools
```

The first two, the types and the Python package run [on GitHub](https://github.com/ClavisLock/clavis/actions) on every change, with the
site and the extension in a real browser. The built action has to match its source there, and every outside action is
named by commit, because a tag can be moved to new code.

The checks are compared byte for byte with the official Lighthouse SDK. The Python and the TypeScript package have to
make the same bytes. The validator tests deploy a program, approve it, replace its code and see the transaction fail.

</details>

## License

[MIT](LICENSE). Clavis is software, not advice. You use it at your own risk.
