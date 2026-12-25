import { type AppStatus, type Approval, sameApprovals } from 'clavis-sdk'
import { approveShown } from './approve.ts'
import { ago, brand, draw, h, link } from './dom.ts'
import { short, SITE, type SiteMode } from './shared.ts'
import { changeSettings, openClavis, ownApprovals, removeApproval, settings } from './store.ts'
import { askSync, syncView } from './sync.ts'

const rule = (a: Approval) => (a.rule.code === 'exact' ? 'This code only' : a.rule.code === 'wait' ? `New code after ${Math.round(a.rule.waitSeconds! / 3600)} hours` : 'Any code') + (a.rule.key ? ', same key' : '') + (a.settings ? ', same settings' : '')
const fine = (s: AppStatus) => s.status === 'same' || s.status === 'accepted'

async function siteLine(): Promise<HTMLElement | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.url || !/^https?:/.test(tab.url)) return null
  const origin = new URL(tab.url).origin
  const s = await settings()
  const pick = h('select', { 'aria-label': 'What Clavis does on this site' }, ...([['lock', 'Adds the lock'], ['warn', 'Only warns'], ['off', 'Is off']] as const).map(([v, t]) => h('option', { value: v, selected: (s.sites[origin] ?? 'lock') === v }, t)))
  pick.addEventListener('change', () => void settings().then(n => {
    const sites = { ...n.sites }
    if (pick.value === 'lock') delete sites[origin]
    else sites[origin] = pick.value as SiteMode
    return changeSettings({ sites })
  }))
  return h('div', { class: 'siteline' }, h('span', {}, origin.replace(/^https?:\/\//, '')), pick)
}

async function show() {
  const head = brand(h('button', { class: 'tlink plain', click: () => chrome.runtime.openOptionsPage() }, 'Settings'))
  const site = await siteLine()
  const foot = h('footer', { class: 'links' }, link('My apps', `${SITE}/my-apps`), link('Live feed', `${SITE}/feed`), link('How it decides', `${SITE}/docs/extension`))
  let own: Approval[]
  try {
    own = await ownApprovals()
  } catch {
    return draw(head, site, h('p', { class: 'pad' }, 'Your list cannot be read. Import your lock file again in the settings.'), foot)
  }
  if (!own.length)
    return draw(head, site, h('div', { class: 'plate go' }, h('span', { class: 'label' }, 'Ready'), h('h1', {}, 'No app approved yet'), h('p', {}, 'Use any Solana site as always. The first time an app wants a signature, Clavis asks. Or bring the list from your apps page.')), h('div', { class: 'acts pad' }, h('a', { class: 'btn ink', href: `${SITE}/my-apps`, target: '_blank' }, 'Find my apps')), foot)
  const rows = new Map(own.map(a => [a.program, h('div', { class: 'row' }, h('div', { class: 'who' }, h('b', { class: a.name ? '' : 'mono' }, a.name ?? short(a.program)), h('small', {}, `${rule(a)}, approved ${ago(a.approvedAt)}`)), h('span', { class: 'mut' }, 'asking'))]))
  draw(head, site, h('div', { class: 'apps' }, ...rows.values()), foot)
  try {
    const { clavis } = await openClavis()
    const list = (await clavis.check()).filter(c => own.some(a => a.program === c.approval.program && a.slot === c.approval.slot))
    for (const c of list) {
      const a = c.approval
      const row = rows.get(a.program)!
      const ok = fine(c.status)
      const right = h('span', { class: ok ? 'ok' : 'no' }, ok ? 'open' : 'shut')
      row.replaceChild(right, row.lastElementChild!)
      const more = h('div', { class: 'more' }, h('p', {}, c.message))
      if (!ok && c.status.status !== 'closed') {
        const changes = c.state.settings?.changes.slice(0, 40) ?? []
        const only = c.status.status === 'settings'
        const yes = h('button', { class: 'btn ink sm' }, only ? 'Approve new settings' : 'Approve new version')
        yes.addEventListener('click', () => {
          yes.disabled = true
          yes.textContent = 'Reading the code'
          approveShown([{ program: a.program, name: a.name ?? null, slot: c.state.slot, authority: c.state.authority, approval: a, changes }]).then(show).catch(e => {
            yes.disabled = false
            yes.textContent = 'Try again'
            more.append(h('p', { class: 'err' }, e instanceof Error ? e.message : 'That did not work.'))
          })
        })
        more.append(only ? link('Its settings', `${SITE}/apps/${a.program}#settings`) : link('What changed', `${SITE}/apps/${a.program}/compare?from=${a.slot}${c.state.slot ? `&to=${c.state.slot}` : ''}`), yes)
      }
      more.append(h('button', { class: 'tlink plain', click: () => void removeApproval(a.program).then(show) }, 'Remove'))
      if (ok) {
        more.hidden = true
        row.classList.add('fold')
        row.addEventListener('click', e => {
          if (!(e.target as HTMLElement).closest('.more')) more.hidden = !more.hidden
        })
      }
      row.append(more)
    }
  } catch (e) {
    for (const row of rows.values()) if (row.lastElementChild?.textContent === 'asking') row.lastElementChild.textContent = 'not known'
    foot.before(h('p', { class: 'small pad' }, e instanceof Error ? e.message : 'Solana did not answer.'))
  }
}
void show()
// the phone may have approved something since
void syncView().then(async s => {
  if (!s.on) return
  const before = await ownApprovals().catch(() => [])
  await askSync('round').catch(() => {})
  if (!sameApprovals(before, await ownApprovals().catch(() => []))) await show()
})
