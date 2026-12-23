import { LOCK_FILE, parseLockFile, writeLockFile } from 'clavis-sdk'
import { brand, draw, h, link } from './dom.ts'
import { API, SITE } from './shared.ts'
import { changeSettings, ownApprovals, putApprovals, saveApprovals, saveTeams, settings, teams } from './store.ts'

const say = (e: unknown) => (e instanceof Error ? e.message : 'That did not work.')

async function show(note = '') {
  const [s, lists] = await Promise.all([settings(), teams()])
  let count: number | null = null
  try {
    count = (await ownApprovals()).length
  } catch {
    /* shown below */
  }
  const node = h('input', { value: s.node, placeholder: 'https://', spellcheck: 'false', 'aria-label': 'Address of your Solana node' })
  const nodeNote = h('p', { class: 'small' }, 'Public nodes are used when you name none. Yours is asked first, and a public one is compared with it when you approve.')
  const saveNode = async () => {
    const text = node.value.trim()
    if (text) {
      const url = new URL(text)
      if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('The address has to start with https.')
      await chrome.permissions.request({ origins: [`${url.protocol}//${url.hostname}/*`] })
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getGenesisHash' }) }).then(x => x.json()).catch(() => null)
      if (r?.result !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d') throw new Error('This address does not answer as a node of the main Solana network.')
    }
    await changeSettings({ node: text })
  }
  const file = h('input', { type: 'file', accept: '.lock,application/json,text/plain', hidden: true })
  file.addEventListener('change', () => void (async () => {
    try {
      const { apps } = parseLockFile(await file.files![0]!.text())
      if (count === null) await saveApprovals(apps)
      else await putApprovals(apps)
      await show(`${apps.length} approved ${apps.length === 1 ? 'app' : 'apps'} read from the file.`)
    } catch (e) {
      await show(say(e))
    }
  })())
  const sites = Object.entries(s.sites)
  draw(
    brand(link('My apps', `${SITE}/my-apps`)),
    h('h1', {}, 'Settings'),
    note ? h('p', { class: 'note', role: 'status' }, note) : null,
    h('section', {}, h('h2', {}, 'Your approvals'), h('p', {}, count === null ? 'The list cannot be read. Import your lock file to start again.' : count === 1 ? '1 app, kept in this browser.' : `${count} apps, kept in this browser.`),
      h('div', { class: 'acts' }, h('button', { class: 'btn line', disabled: !count, click: () => void ownApprovals().then(l => {
        const url = URL.createObjectURL(new Blob([writeLockFile({ apps: l })], { type: 'text/plain' }))
        h('a', { href: url, download: LOCK_FILE }).click()
        setTimeout(() => URL.revokeObjectURL(url), 5000)
      }) }, 'Download lock file'), h('button', { class: 'btn line', click: () => file.click() }, 'Import lock file'), file)),
    h('section', {}, h('h2', {}, 'Team lists'), lists.length ? h('div', { class: 'apps' }, ...lists.map(t => h('div', { class: 'row' }, h('div', { class: 'who' }, h('b', {}, t.name), h('small', {}, t.closed ? 'Closed by a member' : `${t.approvals.length} apps, revision ${t.pin.seq}`)), h('button', { class: 'tlink plain', click: () => void saveTeams(lists.filter(x => x.id !== t.id)).then(() => show()) }, 'Remove')))) : h('p', {}, 'None. Open a team page on the Clavis site and hand it over from there.')),
    h('section', {}, h('h2', {}, 'Sites'), sites.length ? h('div', { class: 'apps' }, ...sites.map(([o, m]) => h('div', { class: 'row' }, h('div', { class: 'who' }, h('b', {}, o.replace(/^https?:\/\//, '')), h('small', {}, m === 'off' ? 'Clavis is off here' : 'Clavis only warns here')), h('button', { class: 'tlink plain', click: () => void settings().then(n => {
      const next = { ...n.sites }
      delete next[o]
      return changeSettings({ sites: next })
    }).then(() => show()) }, 'Add the lock again')))) : h('p', {}, 'The lock is added on every site. You can change that for one site in the small window of the extension.'),
      s.quiet.length ? h('p', {}, `${s.quiet.length} ${s.quiet.length === 1 ? 'warning is' : 'warnings are'} hidden because you asked for it. `, h('button', { class: 'tlink plain', click: () => void changeSettings({ quiet: [] }).then(() => show()) }, 'Show them again')) : null),
    h('section', {}, h('h2', {}, 'Your own Solana node'), nodeNote, h('div', { class: 'acts field' }, node, h('button', { class: 'btn line', click: () => void saveNode().then(() => show('Saved.')).catch(e => ((nodeNote.textContent = say(e)), nodeNote.classList.add('err'))) }, 'Save'))),
    h('p', { class: 'small' }, `Version ${chrome.runtime.getManifest().version}. What changed in an app is asked at ${API.replace(/^https?:\/\//, '')}. `, link('What the extension can see', `${SITE}/docs/extension`)),
  )
}
void show()
