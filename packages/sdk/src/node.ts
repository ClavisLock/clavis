import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { LOCK_FILE, parseLockFile, writeLockFile } from '@clavis/core'
import type { ApprovalStore } from './clavis.js'

/** Keeps approvals in a `clavis.lock` file, so they can be reviewed and shared like any other file of a project. */
export function fileStore(path: string = LOCK_FILE): ApprovalStore & { path: string } {
  return {
    path,
    read: () => (existsSync(path) ? parseLockFile(readFileSync(path, 'utf8')).apps : []),
    write(apps) {
      const text = writeLockFile({ apps })
      parseLockFile(text)
      writeFileSync(`${path}.new`, text)
      renameSync(`${path}.new`, path)
    },
  }
}
