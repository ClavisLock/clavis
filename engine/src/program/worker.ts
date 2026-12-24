// Runs in its own process: program files come from strangers, so a file that breaks something breaks only this process.
import { readFileSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'
import { addressBytes } from '@clavis/core'
import { type Analysis, analyse, type IdlSummary, indexKnown } from './findings.ts'
import { compare, likeness } from './compare.ts'
import { type ReplayInput, tryReplay } from './replay.ts'

const load = (path: string) => new Uint8Array(zstdDecompressSync(readFileSync(path), { maxOutputLength: 12 * 1024 * 1024 }))
let known: Set<string> | undefined

export type WorkerTask =
  | { kind: 'known'; programs: string[] }
  | { kind: 'analyse'; path: string }
  | { kind: 'compare'; from: string; to: string; sameCode: boolean; idlFrom: IdlSummary | null; idlTo: IdlSummary | null }
  | { kind: 'match'; path: string; candidates: { program: string; path: string }[] }
  | { kind: 'replay'; from: string; to: string; input: Omit<ReplayInput, 'before' | 'after' | 'codes'> & { codes: { program: string; path?: string; code?: Uint8Array }[] } }

function work(t: WorkerTask): unknown {
  switch (t.kind) {
    case 'known':
      known = indexKnown(new Map(t.programs.map(p => [p, addressBytes(p)])))
      return known.size
    case 'analyse':
      return analyse(load(t.path), known).findings
    case 'compare': {
      const a = analyse(load(t.from), known)
      const b = analyse(load(t.to), known)
      return compare(a, b, { sameCode: t.sameCode, idlFrom: t.idlFrom, idlTo: t.idlTo })
    }
    case 'match': {
      const a: Analysis = analyse(load(t.path), known)
      return t.candidates.flatMap(c => {
        try {
          return [{ program: c.program, likeness: likeness(a, analyse(load(c.path), known)) }]
        } catch {
          return []
        }
      })
    }
    case 'replay':
      return tryReplay({ ...t.input, before: load(t.from), after: load(t.to), codes: t.input.codes.map(c => ({ program: c.program, code: c.code ?? load(c.path!) })) })
  }
}

process.on('message', (m: { id: number; task: WorkerTask }) => {
  try {
    process.send!({ id: m.id, ok: true, value: work(m.task) })
  } catch (e) {
    process.send!({ id: m.id, ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) })
  }
})
process.on('disconnect', () => process.exit(0))
