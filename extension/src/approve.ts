import { type Approval, Clavis, makeApproval } from 'clavis-sdk'
import { API, type AppLine } from './shared.ts'
import { nodes, putApprovals, settings } from './store.ts'

/** Approves apps exactly as they were shown. Only called from a button in the extension's own windows. */
export async function approveShown(apps: Pick<AppLine, 'program' | 'name' | 'slot' | 'authority' | 'approval'>[], progress: (n: number) => void = () => {}): Promise<void> {
  const clavis = new Clavis({ api: API, node: nodes(await settings()) })
  const done: Approval[] = []
  for (const [i, a] of apps.entries()) {
    progress(i + 1)
    const now = await clavis.look(a.program)
    if (now.slot !== a.slot || now.authority !== a.authority) throw new Error(`${a.name ?? 'An app'} changed a moment ago. Close this window and try again, so that you see the newest version.`)
    done.push(makeApproval(now, { ...(a.approval ? { rule: a.approval.rule } : {}), ...(a.name ? { name: a.name } : {}) }))
  }
  await putApprovals(done)
}
