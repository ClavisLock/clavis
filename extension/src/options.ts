import { LOCK_FILE, parseLockFile, SyncKey, writeLockFile } from 'clavis-sdk'
import { encode } from 'uqr'
import { ago, brand, draw, h, link } from './dom.ts'
import { API, SITE } from './shared.ts'
import { changeSettings, ownApprovals, putApprovals, saveApprovals, saveTeams, settings, teams } from './store.ts'
import { askSync, syncView } from './sync.ts'

const say = (e: unknown) => (e instanceof Error ? e.message : 'That did not work.')

/** A code for the camera of a phone, dark on light in every theme. */
function picture(text: string) {
  const q = encode(text, { ecc: 'M', border: 3 })
  const c = h('canvas', { class: 'qr', role: 'img', 'aria-label': 'Code that connects your phone' })
  c.width = c.height = q.size * 8
  const g = c.getContext('2d')!
  g.fillStyle = '#FBF8F0'
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#171915'
  q.data.forEach((row, y) => row.forEach((on, x) => on && g.fillRect(x * 8, y * 8, 8, 8)))
  return c
}

let shown = false
async function phone(): Promise<HTMLElement> {
  const s = await syncView()
  const err = h('p', { class: 'small err', role: 'alert', hidden: !s.error }, s.error)
  const go = (f: () => Promise<void>, note: string) => () => void f().then(() => show(note)).catch(e => ((err.textContent = say(e)), (err.hidden = false)))
  if (!s.on) {
    const paste = h('input', { placeholder: 'or paste the code of another device', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Code of another device' })
    return h('section', {}, h('h2', {}, 'Your phone'), h('p', {}, 'Clavis on your phone can have the same list. It is closed with a key that only your devices have, so the server keeps it without being able to read it.'),
      h('div', { class: 'acts' }, h('button', { class: 'btn ink', id: 'share', click: go(async () => (await askSync('share'), void (shown = true)), '') }, 'Show the code')),
      h('div', { class: 'acts field' }, paste, h('button', { class: 'btn line', click: go(() => askSync({ join: paste.value }), 'Your devices have one list.') }, 'Connect')), err)
  }
  const link = SyncKey.parse(s.code).link(SITE)
  const copy = h('button', { class: 'btn line' }, 'Copy the code')
  copy.addEventListener('click', () => void navigator.clipboard.writeText(s.code).then(() => (copy.textContent = 'Copied')))
  return h('section', {}, h('h2', {}, 'Your phone'), h('p', {}, `Your devices have one list${s.at ? `, in step ${ago(s.at)}` : ''}.`),
    shown ? h('div', { class: 'phone' }, picture(link), h('div', {}, h('p', {}, 'Scan it with the camera of your phone.'), h('p', { class: 'small' }, 'Whoever has this code can read and change your list, so show it to nobody.'), copy)) : null,
    h('div', { class: 'acts' }, h('button', { class: 'btn line', click: () => ((shown = !shown), void show()) }, shown ? 'Hide the code' : 'Connect another device'), h('button', { class: 'btn line', click: go(() => askSync('leave'), 'This browser no longer shares its list.') }, 'Stop here'), h('button', { class: 'btn line', click: go(() => askSync('end'), 'Sharing was ended on all devices.') }, 'Stop on all devices')), err)
}

async function show(note = '') {
  const [s, lists, share] = await Promise.all([settings(), teams(), phone()])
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
    share,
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
