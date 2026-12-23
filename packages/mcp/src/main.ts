#!/usr/bin/env node
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { Clavis } from 'clavis-sdk'
import { fileStore } from 'clavis-sdk/node'
import { createServer } from './server.js'

/** The lock file of the project, or the user's own one when the project has none. */
function lockFile(): string {
  if (process.env.CLAVIS_LOCK_FILE) return resolve(process.env.CLAVIS_LOCK_FILE)
  if (existsSync('clavis.lock')) return resolve('clavis.lock')
  const dir = join(homedir(), '.clavis')
  mkdirSync(dir, { recursive: true })
  return join(dir, 'clavis.lock')
}

const file = lockFile()
const nodes = (process.env.CLAVIS_NODE ?? '').split(',').map(s => s.trim()).filter(Boolean)
const clavis = new Clavis({ store: fileStore(file), ...(nodes.length ? { node: nodes } : {}), ...(process.env.CLAVIS_API ? { api: process.env.CLAVIS_API } : {}), teams: (process.env.CLAVIS_TEAMS ?? '').split(',').map(s => s.trim()).filter(Boolean) })
await createServer({ clavis, file, approving: process.argv.includes('--approve-in-client') ? 'client' : 'ask' }).connect(new StdioServerTransport())
