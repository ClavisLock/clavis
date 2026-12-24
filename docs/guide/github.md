# GitHub check

The check compares `clavis.lock` with Solana on every pull request and once a day. It fails when an app is not what you approved any more, in its code or in the settings you approved, and it lists every approval a pull request changes.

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

`main` is the newest version. Put the hash of a commit there instead if the check itself should never change without you.

| Input | Default | |
|---|---|---|
| `file` | `clavis.lock` | the lock file |
| `node` | public nodes | your own Solana node, as a secret |
| `on-change` | `fail` | `warn` keeps the check green and only leaves a note |

| Output | |
|---|---|
| `ok` | `true` when every app runs the approved code |
| `changed-apps` | addresses, with commas between them |
| `changed-approvals` | how many approvals the pull request changes |

A new approval in a pull request is held against the chain. If the file names a code hash that is not the code at that slot, the check fails.

Without GitHub the same check is one command.

```bash
npx clavis-sdk check
```
