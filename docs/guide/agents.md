# AI agents

An agent that signs transactions runs whatever code an app has at that moment. With Clavis it only runs the code you approved.

## MCP server

`clavis-mcp` works with every client that speaks MCP. For most of them this is the whole setup.

```json
{
  "mcpServers": {
    "clavis": { "command": "npx", "args": ["-y", "clavis-mcp"] }
  }
}
```

In Claude Code one line does it.

```text
claude mcp add clavis -- npx -y clavis-mcp
```

| Tool | What it does |
|---|---|
| `find_app` | finds an app by name |
| `check_app` | what it runs, who can change it, its settings, whether you approved it |
| `what_changed` | explains the changes since your approval, with evidence |
| `my_approvals` | your apps and their state |
| `recent_changes` | the newest changes on Solana, or only in your apps |
| `read_change` | one change in full |
| `lock_transaction` | adds the lock to a transaction before it is signed |
| `approve_app` | asks you whether the app is approved as it is now, with its settings when you want that |

## You approve, not the agent

`approve_app` puts the question to you, in the client's own window. If the client cannot ask you, the tool approves nothing and gives you the command to run yourself. If you want the client's normal confirmation to count as your word, start the server with `--approve-in-client`.

## Where approvals are kept

In the `clavis.lock` of the folder the agent works in. If there is none, in `.clavis/clavis.lock` in your home folder. `CLAVIS_LOCK_FILE` names another one.

## An agent you write yourself

Wrap the function that signs. Then there is no way around the lock inside your own program, whatever the model decides.

```ts
import { Clavis, withLock } from 'clavis-sdk'
import { fileStore } from 'clavis-sdk/node'

const clavis = new Clavis({ store: fileStore('clavis.lock') })
export const signForAgent = withLock(clavis, sign)
```

```python
from clavis_sdk import Clavis, FileStore, with_lock

clavis = Clavis(store=FileStore("clavis.lock"))
sign_for_agent = with_lock(clavis, sign)
```

## Rules for the agent

A tool only helps when the agent uses it. Put these rules where your agent reads its instructions. The agents page has a ready text for Claude, ChatGPT, Cursor, Codex and Grok.

```text
Before you sign, send or hand over a Solana transaction, lock it with Clavis and use the locked one.
If an app is not approved or has changed, stop. Show me what Clavis says and wait for my answer.
Never approve an app on your own, and never go around the lock.
```
