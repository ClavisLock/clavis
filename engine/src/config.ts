import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const list = (v: string | undefined) => (v ?? '').split(',').map(s => s.trim()).filter(Boolean)
const number = (v: string | undefined, fallback: number) => {
  const n = Number(v)
  return v && Number.isFinite(n) ? n : fallback
}

export interface Config {
  port: number
  host: string
  dataDir: string
  /** Free public nodes, asked first. */
  nodes: string[]
  /** Paid or private nodes, asked only when every free node failed. */
  backupNodes: string[]
  /** Turns off everything that asks a node on its own (used by tests and by a second copy of the API). */
  watch: boolean
  siteUrl: string
  openrouterKey: string
  modelSmall: string
  modelLarge: string
  vapidPublic: string
  vapidPrivate: string
  vapidSubject: string
  tokenMint: string
  perkAmount: string
  /** Four amounts, lowest first: what a wallet has to hold for Latch, Bolt, Gate and Keystone. */
  levels: string
  keeperKey: string
  keeperShare: number | null
  /** Smallest amount of SOL the keeper makes a transaction for. */
  keeperLeast: number
  /** How many requests one address may make per minute. */
  requestsPerMinute: number
  /** Number of trusted proxies in front, to read the visitor's address for fairness limits. */
  trustedProxies: number
  /** Shared with the site's own server, whose requests stand for many visitors. */
  siteSecret: string
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const dataDir = resolve(env.CLAVIS_DATA_DIR ?? env.RAILWAY_VOLUME_MOUNT_PATH ?? join(import.meta.dirname, '..', 'data'))
  mkdirSync(join(dataDir, 'code'), { recursive: true })
  const share = env.CLAVIS_KEEPER_SHARE
  return {
    port: number(env.PORT, 8787),
    host: env.HOST ?? '0.0.0.0',
    dataDir,
    nodes: list(env.CLAVIS_RPC).length ? list(env.CLAVIS_RPC) : ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'],
    backupNodes: list(env.CLAVIS_RPC_BACKUP),
    watch: env.CLAVIS_WATCH !== '0',
    siteUrl: (env.CLAVIS_SITE_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    openrouterKey: env.OPENROUTER_API_KEY ?? '',
    modelSmall: env.CLAVIS_MODEL_SMALL ?? 'anthropic/claude-haiku-5.5',
    modelLarge: env.CLAVIS_MODEL_LARGE ?? 'anthropic/claude-sonnet-5.6',
    vapidPublic: env.VAPID_PUBLIC_KEY ?? '',
    vapidPrivate: env.VAPID_PRIVATE_KEY ?? '',
    vapidSubject: env.VAPID_SUBJECT ?? env.CLAVIS_SITE_URL ?? 'https://localhost',
    tokenMint: env.CLAVIS_TOKEN_MINT ?? '',
    perkAmount: env.CLAVIS_PERK_AMOUNT ?? '',
    levels: env.CLAVIS_LEVELS ?? '',
    keeperKey: env.CLAVIS_KEEPER_KEY ?? '',
    keeperShare: share === undefined || share === '' ? null : Number(share),
    keeperLeast: number(env.CLAVIS_KEEPER_LEAST_SOL, 0.05),
    requestsPerMinute: number(env.CLAVIS_REQUESTS_PER_MINUTE, 240),
    trustedProxies: number(env.CLAVIS_TRUSTED_PROXIES, 1),
    siteSecret: env.CLAVIS_SITE_SECRET ?? '',
  }
}
