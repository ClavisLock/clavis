# clavis-mcp

Lets an AI agent check Solana apps, read what changed and lock transactions to the code you approved.

```json
{
  "mcpServers": {
    "clavis": { "command": "npx", "args": ["-y", "clavis-mcp"] }
  }
}
```

The agent can look and lock. Approving is up to you. `approve_app` asks you in the window of your client. If the client cannot ask, nothing is approved and you get the command to run yourself.

| Setting | |
|---|---|
| `CLAVIS_LOCK_FILE` | the lock file. Otherwise `clavis.lock` in the folder the agent works in, or in `.clavis` in your home folder |
| `CLAVIS_NODE` | your own Solana node |
| `CLAVIS_API` | another Clavis engine |
| `CLAVIS_TEAMS` | team locks to follow, with commas |
| `--approve-in-client` | the client's normal confirmation counts as your word |

MIT. You use it at your own risk.
