# Team lock

A team lock is one approved list shared by several people. The server stores it and hands it out. It cannot change it.

## Revisions

A list is a chain of revisions. Each revision is a JSON body and one signature.

| Field | Meaning |
|---|---|
| `v` | `1` |
| `team` | id of the list: SHA-256 of revision 0's canonical body with `team` empty |
| `seq` | 0, 1, 2 ... |
| `prev` | SHA-256 of the previous revision's canonical body, empty for revision 0 |
| `name` | up to 60 characters |
| `members` | addresses that may sign the next revision, 1 to 50 |
| `approvals` | the full list after this revision, up to 200 |
| `at` | unix seconds |
| `closed` | true ends the list |
| `signer` | the address that signed |

Canonical body: JSON with keys sorted at every level, no spaces, integers only, UTF-8.

The wallet signs a short readable text, so the person can see what it is:

```
Clavis team lock
List: <name>
Id: <team>
Revision: <seq>
Apps: <number of approvals>
Members: <number of members>
Content: <sha256 of the canonical body>
```

For revision 0 the `Id` line holds the id computed from the body.

## What every client checks

1. Revision 0 hashes to the team id in the link the person was given. `signer` is one of its members.
2. Each further revision has `seq` one higher and `prev` equal to the hash before it.
3. Its `signer` is in the `members` of the revision before it, and the signature is valid.
4. The chain is not shorter than, and contains, the newest revision this client has seen.
5. No revision follows a closed one.

If one check fails, the list is not used and nothing from it reaches the lock. The team's approvals and the person's own
approvals can both cover an app. Then both are checked, and the stricter one decides.
