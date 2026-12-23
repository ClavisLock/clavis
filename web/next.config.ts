import type { NextConfig } from 'next'

const config: NextConfig = {
  // the Docker image needs only what the server uses
  ...(process.env.CLAVIS_STANDALONE ? { output: 'standalone' as const } : {}),
  outputFileTracingRoot: new URL('..', import.meta.url).pathname,
  distDir: process.env.CLAVIS_NEXT_DIST || '.next',
  poweredByHeader: false,
  reactStrictMode: true,
  experimental: { cpus: 3 },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'x-content-type-options', value: 'nosniff' },
          { key: 'x-frame-options', value: 'DENY' },
          { key: 'referrer-policy', value: 'strict-origin-when-cross-origin' },
          { key: 'permissions-policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
          { key: 'strict-transport-security', value: 'max-age=31536000' },
          { key: 'cross-origin-opener-policy', value: 'same-origin-allow-popups' },
        ],
      },
      { source: '/photos/:file*', headers: [{ key: 'cache-control', value: 'public, max-age=2592000' }] },
      { source: '/fonts/:file*', headers: [{ key: 'cache-control', value: 'public, max-age=31536000, immutable' }] },
    ]
  },
}
export default config
