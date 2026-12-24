import { type Approval, Clavis, compareAllSettings, makeApproval, type SettingChange } from 'clavis-sdk'
import { API, type AppLine } from './shared.ts'
import { nodes, putApprovals, settings } from './store.ts'

const same = (a: SettingChange[], b: SettingChange[]) => a.length === b.length && a.every((c, i) => c.account === b[i]!.account && c.name === b[i]!.name && c.to === b[i]!.to)

/** Approves apps exactly as they were shown. Only called from a button in the extension's own windows. */
export async function approveShown(apps: Pick<AppLine, 'program' | 'name' | 'slot' | 'authority' | 'approval' | 'changes'>[], progress: (n: number) => void = () => {}): Promise<void> {
  const clavis = new Clavis({ api: API, node: nodes(await settings()) })
  const done: Approval[] = []
  const moved = (a: { name: string | null }) => new Error(`${a.name ?? 'An app'} changed a moment ago. Close this window and try again, so that you see the newest version.`)
  for (const [i, a] of apps.entries()) {
    progress(i + 1)
    const now = await clavis.look(a.program)
    if (now.slot !== a.slot || now.authority !== a.authority) throw moved(a)
    if (a.approval?.settings) {
      const seen = (await compareAllSettings(clavis.rpc, [a.approval])).get(a.approval)?.changes ?? []
      if (!same(seen.slice(0, 40), a.changes)) throw moved(a)
    }
    // An app whose settings were approved keeps that. For a new one the code alone is enough when the engine does not answer.
    const values = await clavis.settings(a.program, { waitSeconds: a.approval?.settings ? 20 : 6 }).catch(e => {
      if (a.approval?.settings) throw e
      return null
    })
    done.push(makeApproval(now, { ...(a.approval ? { rule: a.approval.rule } : {}), ...(a.name ? { name: a.name } : {}), settings: values }))
  }
  await putApprovals(done)
}
