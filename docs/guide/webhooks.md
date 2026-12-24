# Webhooks

Clavis can call your server when an app you use changes.

## Add one

```bash
curl -X POST "$CLAVIS_API/v1/webhooks" -H 'content-type: application/json' -d '{
  "url": "https://hooks.example.com/clavis",
  "programs": ["JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"],
  "kinds": ["change", "ready", "key", "upload"]
}'
```

Your server first gets a challenge and has to answer with it. That shows the address is yours.

```json
{ "type": "challenge", "challenge": "Zk3v0mD1xq9sJw2u" }
```

The answer to your request then holds an `id` and a `secret`. The secret is shown once. Keep it like a password.

## Kinds

| Kind | When |
|---|---|
| `change` | new code went live |
| `ready` | the change is compared and explained |
| `key` | the upgrade key moved |
| `frozen` | the upgrade key was removed |
| `closed` | the app was closed |
| `upload` | new code is uploaded and not live yet |
| `settings` | a fee, limit, admin key or price feed is another one |

## Receive events

```ts
import { createServer } from 'node:http'
import { readWebhook } from 'clavis-sdk'

const server = createServer(async (request, response) => {
  let body = ''
  for await (const part of request) body += part
  if (body.includes('"challenge"')) return response.end(JSON.parse(body).challenge)
  try {
    const message = readWebhook(body, request.headers, process.env.CLAVIS_WEBHOOK_SECRET ?? '')
    if (message.type === 'holder') console.log(message.topic, message.title, message.url)
    else if (message.type !== 'challenge') console.log(message.type, message.event.app.program, message.event.headline)
    response.end('ok')
  } catch {
    response.statusCode = 400
    response.end()
  }
})
```

```python
from clavis_sdk import WebhookError, read_webhook

def receive(body: bytes, headers: dict, secret: str):
    try:
        return read_webhook(body, headers, secret)
    except WebhookError:
        return None
```

`readWebhook` checks the signature and refuses messages that are older than five minutes.

## Messages for holders

A webhook added on [your level page](/docs/levels) gets messages of the type `holder`. They have a `topic`, a `title`, a `text`, a `url` to read more, and the same as `data`.

| Topic | When | From |
|---|---|---|
| `wallet` | an app of a watched wallet changed, its key moved, or new code waits for it | Bolt |
| `tests` | your swaps ran on new code, or a deep test is done | Bolt |
| `radar` | a known team deployed a new app | Gate |
| `keys` | the key of one of your apps moved, or its team wallet has new rules | Gate |
| `reports` | a weekly report is ready | Latch |

## Signature

`clavis-signature` holds `t`, the time in unix seconds, and `v1`. `v1` is the HMAC SHA-256 of the time, a dot, the `clavis-id` header, a dot and the body, with your secret as key, in hex.

## When your server does not answer

Clavis tries again after 30 seconds, 5 minutes, 30 minutes, 2 hours, 8 hours and a day. The `id` stays the same, so you can tell a repeat from a new event. After 20 failures in a row the webhook is switched off until you change it. An answer with status 410 removes it.

## Look at it, change it, remove it

`GET`, `PUT` and `DELETE` on `/v1/webhooks/{id}` with the secret in an `authorization: Bearer` header. `GET` also lists the last deliveries.
