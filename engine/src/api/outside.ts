import { lookup as dnsLookup } from 'node:dns/promises'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'

/** Every address range that is not the open internet. */
const CLOSED = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const)
  CLOSED.addSubnet(net, bits, 'ipv4')
/** Of IPv6 only the public range is open, without the parts that wrap an IPv4 address or are for documents. */
const OPEN6 = new BlockList()
OPEN6.addSubnet('2000::', 3, 'ipv6')
const CLOSED6 = new BlockList()
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) CLOSED6.addSubnet(net, bits, 'ipv6')

export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) return !CLOSED.check(ip, 'ipv4')
  if (kind === 6) return OPEN6.check(ip, 'ipv6') && !CLOSED6.check(ip, 'ipv6')
  return false
}

export class TargetError extends Error {}

export function checkTarget(text: string): URL {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new TargetError('That is not a web address.')
  }
  if (url.protocol !== 'https:') throw new TargetError('The address must start with https.')
  if (url.username || url.password) throw new TargetError('The address must not hold a name or password.')
  if (url.port && url.port !== '443') throw new TargetError('Only the normal https port is allowed.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) ? !isPublicAddress(host) : !host.includes('.') || /\.(local|internal|localhost|lan|home|corp|arpa|onion|test|invalid)$/i.test(host)) throw new TargetError('That address is not on the public internet.')
  if (url.href.length > 1000) throw new TargetError('That address is too long.')
  return url
}

export type Resolve = (host: string) => Promise<{ address: string; family: number }[]>
const resolveAll: Resolve = host => dnsLookup(host, { all: true, verbatim: true })

/** The addresses a name points to. If one of them is not public, none is used. */
export async function publicAddresses(host: string, resolve: Resolve = resolveAll) {
  const bare = host.replace(/^\[|\]$/g, '')
  const list = isIP(bare) ? [{ address: bare, family: isIP(bare) }] : await resolve(bare)
  if (!list.length || !list.every(a => isPublicAddress(a.address))) throw new TargetError('That address is not on the public internet.')
  return list
}

export interface OutsideAnswer {
  status: number
  text: string
}
export type Post = (url: string, body: string, headers: Record<string, string>) => Promise<OutsideAnswer>

/**
 * Sends one POST to an address somebody else gave us. The name is looked up once, checked, and the connection goes to exactly
 * that address. Redirects are not followed. At most 4 KB of the answer are read.
 */
export function outsidePost(resolve: Resolve = resolveAll): Post {
  return async (text, body, headers) => {
    const url = checkTarget(text)
    const [target] = await publicAddresses(url.hostname, resolve)
    return new Promise((done, fail) => {
      const req = request(
        url,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'user-agent': 'Clavis-Webhook/1', ...headers },
          timeout: 10_000,
          agent: false,
          lookup: (_host, options, cb: any) => (options.all ? cb(null, [target]) : cb(null, target!.address, target!.family)),
        },
        res => {
          let size = 0
          const parts: Buffer[] = []
          const end = () => done({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') })
          res.on('data', (c: Buffer) => {
            size += c.length
            parts.push(c)
            if (size > 4096) {
              end()
              req.destroy()
            }
          })
          res.on('end', end)
          res.on('error', fail)
        },
      )
      const timer = setTimeout(() => req.destroy(new Error('took too long')), 12_000)
      req.on('timeout', () => req.destroy(new Error('took too long')))
      req.on('close', () => clearTimeout(timer))
      req.on('error', fail)
      req.end(body)
    })
  }
}
