import type { FeedEvent, HolderTopic } from '@clavis/core'
import { hmac } from '@noble/hashes/hmac'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'

export type WebhookMessage =
  | { type: 'challenge'; challenge: string }
  | { id: string; type: 'change' | 'ready' | 'key' | 'frozen' | 'closed' | 'upload'; event: FeedEvent }
  /** For holders: what happened in plain words, where to read it, and the same as data. */
  | { id: string; type: 'holder'; topic: HolderTopic; title: string; text: string; url: string; data: unknown }

export class WebhookError extends Error {
  override name = 'WebhookError'
}

type Headers = { get(name: string): string | null } | Record<string, string | string[] | undefined>
const header = (h: Headers, name: string): string => {
  const v = typeof (h as any).get === 'function' ? (h as { get(n: string): string | null }).get(name) : (h as Record<string, string | string[] | undefined>)[name]
  return (Array.isArray(v) ? v[0] : v) ?? ''
}

/**
 * Checks that a message really came from Clavis and is not an old one sent again. `body` is the text exactly as it arrived.
 * Keep the ids you have handled for a day, because a message is sent again when your address did not answer.
 */
export function readWebhook(body: string, headers: Headers, secret: string, options: { toleranceSeconds?: number; now?: number } = {}): WebhookMessage {
  const m = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header(headers, 'clavis-signature'))
  const id = header(headers, 'clavis-id')
  if (!m || !id) throw new WebhookError('The signature header is missing.')
  const time = Number(m[1])
  if (Math.abs((options.now ?? Date.now() / 1000) - time) > (options.toleranceSeconds ?? 300)) throw new WebhookError('This message is too old.')
  const text = new TextEncoder()
  const want = bytesToHex(hmac(sha256, text.encode(secret), text.encode(`${time}.${id}.${body}`)))
  let different = 0
  for (let i = 0; i < 64; i++) different |= want.charCodeAt(i) ^ m[2]!.charCodeAt(i)
  if (different) throw new WebhookError('The signature is not right.')
  return JSON.parse(body) as WebhookMessage
}
