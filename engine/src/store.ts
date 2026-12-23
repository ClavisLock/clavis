import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { hashCode, trimCode } from '@clavis/core'
import { type Db, now } from './db.ts'

/** Saved program files, one per SHA-256, compressed. Two apps or versions with the same code share one file. */
export class CodeStore {
  constructor(private readonly db: Db, private readonly dir: string) {
    mkdirSync(dir, { recursive: true })
  }

  path(hash: string) {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('not a code hash')
    return join(this.dir, hash.slice(0, 2), `${hash}.zst`)
  }

  has(hash: string): boolean {
    return existsSync(this.path(hash))
  }

  put(raw: Uint8Array): { hash: string; size: number; fresh: boolean } {
    const code = trimCode(raw)
    const hash = hashCode(code)
    const path = this.path(hash)
    if (existsSync(path)) {
      this.db.prepare('insert or ignore into codes (hash, size, stored) values (?, ?, ?)').run(hash, code.length, statSync(path).size)
      return { hash, size: code.length, fresh: false }
    }
    const packed = zstdCompressSync(code, { params: { [constants.ZSTD_c_compressionLevel]: 17, [constants.ZSTD_c_enableLongDistanceMatching]: 1 } })
    mkdirSync(join(this.dir, hash.slice(0, 2)), { recursive: true })
    writeFileSync(`${path}.part`, packed)
    renameSync(`${path}.part`, path)
    this.db.prepare('insert or replace into codes (hash, size, stored) values (?, ?, ?)').run(hash, code.length, packed.length)
    return { hash, size: code.length, fresh: true }
  }

  get(hash: string): Uint8Array | null {
    const path = this.path(hash)
    if (!existsSync(path)) return null
    const code = new Uint8Array(zstdDecompressSync(readFileSync(path), { maxOutputLength: 12 * 1024 * 1024 }))
    if (hashCode(code) !== hash) throw new Error(`saved file ${hash.slice(0, 12)} is damaged`)
    return code
  }

  addVersion(program: string, slot: number, raw: Uint8Array, source: 'chain' | 'rebuilt' | 'upload'): string {
    const { hash, size } = this.put(raw)
    this.db.prepare('insert or ignore into versions (program, slot, hash, size, source, saved_at) values (?, ?, ?, ?, ?, ?)').run(program, slot, hash, size, source, now())
    return hash
  }

  usage(): { files: number; raw: number; stored: number; versions: number } {
    const c = this.db.prepare('select count(*) files, coalesce(sum(size), 0) raw, coalesce(sum(stored), 0) stored from codes').get() as { files: number; raw: number; stored: number }
    const v = this.db.prepare('select count(*) n from versions').get() as { n: number }
    return { ...c, versions: v.n }
  }
}
