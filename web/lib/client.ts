'use client'
import { ClavisApi, defaultNodes, Rpc } from 'clavis-sdk'
import { API, NODES } from './config'

export const api = new ClavisApi(API)
const KEY = 'clavis-node'

export function ownNode(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}
export function setOwnNode(url: string) {
  if (url) localStorage.setItem(KEY, url)
  else localStorage.removeItem(KEY)
}

/** A visitor's own node first when there is one, then a public one, then the engine, which passes questions on. */
export const nodes = (): string[] => [...(ownNode() ? [ownNode()] : []), ...(NODES.length ? NODES : defaultNodes(API))]
export const rpc = () => new Rpc(nodes(), { retries: 2 })
