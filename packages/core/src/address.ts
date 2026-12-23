/** Where the Clavis engine and site live. The only place where these are written down. */
export const API_ADDRESS = 'https://api.clavislock.app'
export const SITE_ADDRESS = 'https://clavislock.app'
/** Free public Solana nodes, used when somebody does not name a node of their own. */
export const PUBLIC_NODES = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com']

/**
 * Nodes to ask when somebody names none. The first public node refuses questions from web pages, so in a browser the other
 * one is asked, and the Clavis engine passes on what that one cannot answer.
 */
export function defaultNodes(api: string = API_ADDRESS): string[] {
  const g = globalThis as { process?: { versions?: { node?: string } }; document?: unknown; importScripts?: unknown }
  const page = !g.process?.versions?.node && ('document' in g || 'importScripts' in g)
  return page ? [PUBLIC_NODES[1]!, `${api.replace(/\/+$/, '')}/v1/node`] : PUBLIC_NODES
}
