# Command line and lock file

```bash
npm install --global clavis-sdk
clavis --help
```

| Command | What it does |
|---|---|
| `clavis find <name>` | finds the address of an app |
| `clavis look <app>` | says what the app runs now and who can change it |
| `clavis settings <app>` | lists its fees, limits, admin keys and price feeds |
| `clavis approve <app>` | approves the app as it is now |
| `clavis list` | lists your approvals |
| `clavis check` | compares your approvals with Solana |
| `clavis changes <app>` | explains what changed since you approved it |
| `clavis lock <transaction>` | adds the lock to an unsigned transaction |
| `clavis remove <app>` | takes back an approval |
| `clavis follow` | shows changes as they happen |

Every command answers in JSON with `--json`. It ends with 0 when all is well, 1 when something changed or was refused, and 2 when the command could not run.

## The lock file

`clavis approve` writes `clavis.lock` into the folder you are in. Keep it in your repository, next to the code that uses the apps. A change to it is a change to what your transactions may run, so review it like code.

```bash
clavis approve JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 --name Jupiter --wait 24h --key --until 90d --yes
clavis list
clavis check --json
```

The file looks like this.

```json
{
  "clavis": 1,
  "apps": [
    {
      "v": 1,
      "name": "Jupiter",
      "program": "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
      "slot": 402119873,
      "codeHash": "9f2c1a7e5b3d8f60412c7be95a08d3f61e4b7c290da5f8836b1e47c02d9a5f13",
      "authority": "So11111111111111111111111111111111111111112",
      "rule": { "code": "wait", "key": true, "waitSeconds": 86400 },
      "approvedAt": 1800000000,
      "expiresAt": 1807776000
    }
  ]
}
```

With `--settings` the entry also holds `settings`, a copy of the values that were approved.

Unknown fields, wrong values and apps that are listed twice are refused. A file that is only half understood is worse than none.

## Lock a transaction

`clavis lock` takes a transaction in base64, a file with one, or `-` for standard input. It writes the locked transaction to standard output, so it fits between the program that builds a transaction and the one that signs it.

```bash
clavis lock transaction.txt > locked.txt
```
