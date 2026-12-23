import { type ChildProcess, fork } from 'node:child_process'
import type { Comparison } from './compare.ts'
import type { Findings } from './findings.ts'
import type { ReplayResult } from './replay.ts'
import type { WorkerTask } from './worker.ts'

/** Talks to the worker process, one task at a time, with a time limit. Restarts it when it dies. */
export class Lab {
  private child: ChildProcess | null = null
  private chain: Promise<unknown> = Promise.resolve()
  private counter = 0
  private known: string[] = []
  private closed = false
  private rest: NodeJS.Timeout | null = null
  /** `restMs`: a worker without a task for this long is stopped, because it holds several hundred megabytes. */
  constructor(private readonly timeoutMs = 120_000, private readonly restMs = 60_000) {}

  setKnown(programs: string[]) {
    this.known = programs
    if (this.child) void this.run({ kind: 'known', programs }).catch(() => {})
  }

  private start(): ChildProcess {
    const child = fork(new URL('./worker.ts', import.meta.url), {
      execArgv: ['--import', 'tsx', '--max-old-space-size=1024'],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      // the worker gets no settings and no keys
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? '/tmp' },
    })
    child.on('exit', () => {
      if (this.child === child) this.child = null
    })
    if (this.known.length) child.send({ id: -1, task: { kind: 'known', programs: this.known } satisfies WorkerTask })
    return child
  }

  private run<T>(task: WorkerTask): Promise<T> {
    const next = this.chain.then(
      () =>
        new Promise<T>((resolve, reject) => {
          if (this.closed) return reject(new Error('closed'))
          if (this.rest) clearTimeout(this.rest)
          const child = (this.child ??= this.start())
          const id = ++this.counter
          const done = (f: () => void) => {
            clearTimeout(timer)
            child.off('message', onMessage)
            child.off('exit', onExit)
            this.rest = setTimeout(() => {
              this.child = null
              child.kill()
            }, this.restMs)
            this.rest.unref()
            f()
          }
          const onMessage = (m: any) => m.id === id && done(() => (m.ok ? resolve(m.value as T) : reject(new Error(m.error))))
          const onExit = () => done(() => reject(new Error('the worker stopped while reading this file')))
          const timer = setTimeout(() => {
            child.kill('SIGKILL')
          }, this.timeoutMs)
          child.on('message', onMessage)
          child.on('exit', onExit)
          child.send({ id, task })
        }),
    )
    this.chain = next.catch(() => {})
    return next
  }

  analyse = (path: string) => this.run<Findings>({ kind: 'analyse', path })
  compare = (t: Omit<Extract<WorkerTask, { kind: 'compare' }>, 'kind'>) => this.run<Comparison>({ kind: 'compare', ...t })
  match = (path: string, candidates: { program: string; path: string }[]) => this.run<{ program: string; likeness: number }[]>({ kind: 'match', path, candidates })
  replay = (t: Omit<Extract<WorkerTask, { kind: 'replay' }>, 'kind'>) => this.run<ReplayResult | null>({ kind: 'replay', ...t })

  close() {
    this.closed = true
    if (this.rest) clearTimeout(this.rest)
    this.child?.kill()
  }
}
