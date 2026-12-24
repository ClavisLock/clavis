# Read API

Everything the site shows comes from this API. It is open, it needs no key, and it answers in JSON. Set `CLAVIS_API` to the address shown at the top of this page.

```bash
curl "$CLAVIS_API/v1/feed?kinds=change&limit=3"
curl "$CLAVIS_API/v1/apps/JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"
curl "$CLAVIS_API/v1/search?q=jup"
```

| Address | Answer |
|---|---|
| `GET /v1/feed` | changes, newest first |
| `GET /v1/changes/{id}` | one change with explanation, evidence, comparison and tests |
| `GET /v1/apps/{program}` | one app |
| `GET /v1/apps?ids=a,b` | a short state for up to 100 apps |
| `GET /v1/apps` | the apps people use most |
| `GET /v1/bases` | apps that many others are built on |
| `GET /v1/apps/{program}/changes` | the history of one app |
| `GET /v1/apps/{program}/compare?from=&to=` | the difference between two deploy slots |
| `GET /v1/uploads` | new code that is uploaded and not live yet |
| `GET /v1/search?q=` | apps by name or address |
| `GET /v1/stream` | changes as they happen, as server sent events |
| `GET /v1/badge/{program}.svg` | a small picture for a website |
| `GET /v1/status` | how the engine is doing |

## Feed

| Parameter | |
|---|---|
| `kinds` | `change`, `new`, `key`, `frozen`, `closed`, `upload`, with commas |
| `level` | `same`, `control`, `interface`, `behaviour`, `logic`, `rebuild`, `unknown` |
| `apps` | addresses, with commas |
| `used=1` | only apps people were seen using |
| `compared=1` | only changes that are explained |
| `since` | unix seconds |
| `limit` | 1 to 100 |
| `before` | `next` from the page before |

## Live

```bash
curl --no-buffer --max-time 2 "$CLAVIS_API/v1/stream" || true
```

`seen` comes when a change is noticed, usually within half a minute. `ready` comes when it is compared and explained.

## Asking again

Answers that are the same for everybody come with an `etag`. Send it back as `if-none-match`, and when nothing changed you get status 304 and an empty body instead of the whole answer. Browsers do this on their own.

```bash
tag=$(curl -s -o /dev/null -w '%header{etag}' "$CLAVIS_API/v1/bases")
curl -s -o /dev/null -w '%{http_code}\n' -H "if-none-match: $tag" "$CLAVIS_API/v1/bases"
```

## Compare

`compare` answers with status 202 and `{"working":true}` while the engine still puts an older version together. Ask again after a few seconds.

## Fair use

Everybody shares the same engine, so many requests in a short time are slowed down. The answer then has status 429 and says in `retry-after` how many seconds to wait. Nobody is shut out.

## Badge

A line for the website of an app. It shows a fact, such as how long the code has been the same, and it is always up to date.

```bash
curl "$CLAVIS_API/v1/badge/JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"
```
