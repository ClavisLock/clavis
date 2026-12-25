import type { MetadataRoute } from 'next'
import { SITE } from '@/lib/config'
import { ORDER } from '@/lib/docs'

export default function sitemap(): MetadataRoute.Sitemap {
  return ['', '/my-apps', '/wallet', '/check', '/teams', '/alerts', '/feed', '/early', '/apps', '/built-on', '/extension', '/phone', '/agents', '/roadmap', '/token', '/holder', '/radar', '/votes', '/wall', '/status', '/risk', '/terms', '/privacy', '/docs', ...ORDER.map(s => `/docs/${s}`)].map(p => ({ url: SITE + p }))
}
