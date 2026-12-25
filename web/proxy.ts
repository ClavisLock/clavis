import { API } from './lib/config'
import { type NextRequest, NextResponse } from 'next/server'

/** Every page gets its own content policy. Only scripts that carry this answer's number may run. */
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID())
  const dev = process.env.NODE_ENV === 'development'
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${new URL(API).origin}`,
    "font-src 'self'",
    // people may name their own Solana node
    "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
  const headers = new Headers(request.headers)
  headers.set('x-nonce', nonce)
  headers.set('content-security-policy', policy)
  const response = NextResponse.next({ request: { headers } })
  response.headers.set('content-security-policy', policy)
  return response
}

export const config = { matcher: [{ source: '/((?!_next/static|_next/image|photos|fonts|icon|sw.js|app/sw.js|app/manifest.webmanifest|app/icon|app/badge|clavis-extension.zip).*)', missing: [{ type: 'header', key: 'next-router-prefetch' }] }] }
