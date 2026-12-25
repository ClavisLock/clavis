import { type AppSettings, type AppSummary, ClavisApi, parseLockFile, settingLabel, settingText, type SettingChange } from 'clavis-sdk'
import { approveShown } from './approve.ts'
import { ago, brand, draw, h, holder, link } from './dom.ts'
import { API, type Answer, type AppLine, type Case, type Finding, type Handover, LEVEL, short, SITE } from './shared.ts'
import { ownApprovals, putApprovals, readTeam, saveTeams, teams } from './store.ts'
import { askSync } from './sync.ts'

const id = new URLSearchParams(location.search).get('id') ?? ''
const api = new ClavisApi(API)
const answer = async (a: Answer) => {
  await chrome.runtime.sendMessage({ type: 'answer', id, answer: a })
  window.close()
}
setInterval(() => void chrome.runtime.sendMessage({ type: 'beat' }).catch(() => window.close()), 20_000)

let busy = false
const host = (o: string) => o.replace(/^https?:\/\//, '')
const named = (a: AppLine) => a.name ?? short(a.program)

function title(f: Finding): [string, string, string] {
  const one = f.apps.length === 1 ? f.apps[0]! : null
  const first = f.apps.find(a => a.state === 'changed')
  switch (f.case) {
    case 'changed': {
      const changed = f.apps.filter(a => a.state === 'changed')
      const h1 = changed.length > 1 ? `${changed.length} apps are not what you approved` : first!.status === 'closed' ? `${named(first!)} was closed` : first!.status === 'key-moved' ? `The key of ${named(first!)} moved` : first!.status === 'expired' ? `Your approval of ${named(first!)} ran out` : first!.status === 'settings' ? (first!.changes.length ? `${named(first!)} changed its settings` : `${named(first!)} uses other settings`) : `${named(first!)} has new code`
      return ['The gate is shut', h1, 'Your lock would stop this transaction. Read what changed, then decide.']
    }
    case 'new':
      return ['First time', one ? `${named(one)} is not approved yet` : `${f.apps.length} apps are not approved yet`, 'Approve them as they are today. This transaction and all later ones are then locked to that code.'.replace('them as they are', one ? 'it as it is' : 'them as they are')]
    case 'signed':
      return ['Warning only', 'No lock can be added', 'The site signed this transaction before you, so nothing can be added to it.']
    case 'no-room':
      return ['Warning only', 'The lock does not fit', f.detail ?? 'This transaction has no room left for the lock.']
    case 'unreadable':
      return ['Warning only', 'This cannot be read', 'Clavis cannot read what the site wants you to sign, so it cannot say which apps it uses.']
    case 'other-network':
      return ['Warning only', 'Not the main network', `The site says that this transaction is for another network (${f.detail}). Clavis only knows the main Solana network.`]
    case 'no-answer':
      return ['Not checked', 'Solana did not answer', f.detail ?? 'The apps in this transaction could not be checked.']
  }
}
const WARN: Case[] = ['signed', 'no-room', 'unreadable', 'other-network', 'no-answer']

function appBox(a: AppLine, info: AppSummary | undefined, showState: boolean): HTMLElement {
  const box = h('section', { class: `app ${a.state}` },
    h('div', { class: 'who' }, h('b', { class: a.name ? '' : 'mono' }, named(a)), a.name ? h('small', { class: 'mono' }, short(a.program)) : null),
    h('dl', {},
      a.approval ? h('div', {}, h('dt', {}, 'You approved'), h('dd', { class: 'mono' }, short(a.approval.codeHash))) : null,
      h('div', {}, h('dt', {}, 'Can be changed by'), h('dd', {}, holder(info?.key))),
      info?.deployedAt && info.slot === a.slot ? h('div', {}, h('dt', {}, 'Code last changed'), h('dd', {}, ago(info.deployedAt))) : null,
      showState ? h('div', {}, h('dt', {}, 'Your approval'), h('dd', { class: a.state === 'same' ? 'ok' : 'no' }, a.state === 'same' ? (a.approval?.settings ? 'same code and settings' : 'same code') : a.state === 'new' ? 'none yet' : a.status === 'settings' ? 'other settings' : 'other code')) : null,
    ),
  )
  // what changed comes first, it is what the person has to read
  if (a.state === 'changed' && a.approval && a.slot && a.slot !== a.approval.slot) box.insertBefore(whatChanged(a), box.lastElementChild)
  else if (a.state === 'changed' && a.message && !a.changes.length) box.append(h('p', { class: 'note' }, a.message))
  if (a.changes.length) box.insertBefore(changedSettings(a.changes), box.lastElementChild)
  if (!a.approval?.settings && a.state === 'new') box.querySelector('dl')!.append(settingsRow(a.program))
  if (a.team) box.append(h('p', { class: 'small' }, `This approval comes from the list of your team, ${a.team.name}. A member renews it there. `, link('Open the list', `${SITE}/teams/${a.team.id}`)))
  if (info?.openUploads && a.state !== 'changed') box.append(h('p', { class: 'small' }, 'New code waits with the key of this app. It can go live at any moment.'))
  return box
}

const known = new Map<string, Promise<AppSettings | null>>()
/** Says before the approval whether the settings will be part of it. */
function settingsRow(program: string): HTMLElement {
  const dd = h('dd', {}, 'being read')
  if (!known.has(program)) known.set(program, (async () => {
    for (let i = 0; i < 4; i++) {
      const s = await api.settings(program)
      if (s.state !== 'reading') return s
      await new Promise(r => setTimeout(r, 2000))
    }
    return null
  })().catch(() => null))
  void known.get(program)!.then(s => {
    const n = s?.accounts.reduce((sum, a) => sum + s.types[a.type]!.fields.length, 0) ?? 0
    dd.textContent = !s ? 'not read, only the code is locked' : n ? `${n} ${n === 1 ? 'value is' : 'values are'} locked too` : 'none that can be read'
  })
  return h('div', {}, h('dt', {}, 'Its settings'), dd)
}

const say = (c: SettingChange, v: string | null) => {
  const t = settingText(c, v)
  return c.type === 'pubkey' && t.length > 20 ? short(t) : t
}
/** The approved value next to the one that is there now. */
function changedSettings(list: SettingChange[]): HTMLElement {
  return h('div', { class: 'what set' },
    h('span', { class: 'tag l-control' }, 'Settings changed'),
    ...list.slice(0, 8).map(c => h('div', { class: 'ba' }, h('span', {}, c.name ? settingLabel(c.name) : c.of), h('s', { class: 'mono' }, c.name ? say(c, c.from) : 'approved'), h('b', { class: 'mono' }, c.name ? say(c, c.to) : c.to === null ? 'gone' : 'other'))),
    list.length > 8 ? h('p', { class: 'small' }, `and ${list.length - 8} more`) : null,
  )
}

/** The explanation of the engine. While it still reads the versions, the box asks again. */
function whatChanged(a: AppLine): HTMLElement {
  const box = h('div', { class: 'what' }, h('p', { class: 'small' }, 'Asking what changed.'))
  const more = link('The evidence', `${SITE}/apps/${a.program}/compare?from=${a.approval!.slot}&to=${a.slot}`)
  void (async () => {
    for (let i = 0; i < 40; i++) {
      try {
        const d = await api.compare(a.program, a.approval!.slot, a.slot!)
        if (d) {
          box.replaceChildren(h('span', { class: `tag l-${d.level}` }, LEVEL[d.level]), h('b', {}, d.explanation.headline), ...d.explanation.sentences.slice(0, 4).map(s => h('p', {}, s.text)), h('p', { class: 'small' }, more))
          return
        }
        box.replaceChildren(h('p', { class: 'small' }, 'Clavis is reading both versions now. That can take some minutes.'))
      } catch {
        box.replaceChildren(h('p', { class: 'small' }, 'What changed is not known. One of the two versions is not saved, or the Clavis engine does not answer.'))
        return
      }
      await new Promise(r => setTimeout(r, 5000))
    }
  })()
  return box
}

function showFinding(f: Finding, infos: AppSummary[]) {
  const [label, h1, text] = title(f)
  const warn = WARN.includes(f.case)
  const mine = f.apps.filter(a => a.state !== 'same' && !a.team && a.status !== 'closed')
  const canApprove = !warn && mine.length > 0 && f.apps.every(a => a.state === 'same' || (!a.team && a.status !== 'closed'))
  const error = h('p', { class: 'err', role: 'alert', hidden: true })
  const quiet = h('input', { type: 'checkbox', id: 'quiet' })
  const stop = h('button', { class: 'btn line', click: () => void answer('stop') }, 'Stop')
  const on = () => void answer(quiet.checked ? 'without-quiet' : 'without')
  const main = f.codeFits ? h('button', { class: 'btn ink', click: () => void answer(quiet.checked ? 'code-only-quiet' : 'code-only') }, 'Lock the code only')
    : f.case === 'no-answer' ? h('button', { class: 'btn ink', click: () => void answer('again') }, 'Try again')
    : warn ? h('button', { class: 'btn ink', click: on }, 'Go on without')
    : canApprove ? h('button', { class: 'btn ink', id: 'approve' }, f.case === 'changed' ? (mine.every(a => a.status === 'settings') ? 'Approve new settings' : 'Approve new version') : mine.length > 1 ? `Approve all ${mine.length}` : 'Approve') : null
  if (canApprove)
    main!.addEventListener('click', () => {
      busy = true
      const all = [...document.querySelectorAll('button')]
      all.forEach(b => (b.disabled = true))
      error.hidden = true
      approveShown(mine, n => (main!.textContent = mine.length > 1 ? `Reading ${n} of ${mine.length}` : 'Reading the code'))
        .then(() => answer('again'))
        .catch(e => {
          error.textContent = e instanceof Error ? e.message : 'That did not work.'
          error.hidden = false
          main!.textContent = 'Try again'
          all.forEach(b => (b.disabled = false))
        })
    })
  const others = f.apps.filter(a => a.state !== 'same').length
  draw(
    brand(h('span', { class: 'site' }, host(f.origin))),
    h('div', { class: `plate ${f.case === 'new' ? 'go' : 'shut'}` }, h('span', { class: 'label' }, label), h('h1', {}, h1), h('p', {}, text)),
    f.case === 'signed' && f.apps.length > 0 ? h('p', { class: 'sum' }, others ? 'These apps are in it. Look at those that are not what you approved.' : 'Every app in it runs the code you approved, right now.') : null,
    h('div', { class: 'apps' }, ...f.apps.map(a => appBox(a, infos.find(i => i.program === a.program), warn))),
    f.count > 1 ? h('p', { class: 'small pad' }, `The site asks for ${f.count} transactions at once. Your answer counts for all of them.`) : null,
    h('footer', {},
      error,
      warn && f.key ? h('label', { class: 'tick' }, quiet, h('span', {}, 'Do not ask again on this site while these apps stay the same')) : null,
      h('div', { class: 'acts' }, stop, main),
      !warn || f.case === 'no-answer' || f.codeFits ? h('button', { class: 'tlink plain', click: on }, 'Go on without the lock') : null,
    ),
  )
  calm(main)
}

/** The window can open while somebody is typing or about to click. The button that says yes waits for a moment, and never has the focus. */
const opened = Date.now()
function calm(main: HTMLButtonElement | null) {
  const left = 700 - (Date.now() - opened)
  if (!main || left <= 0) return
  main.disabled = true
  setTimeout(() => (main.disabled = false), left)
}

async function showHandover(o: Handover) {
  const error = h('p', { class: 'err', role: 'alert', hidden: true })
  const done = (text: string) => {
    draw(brand(), h('div', { class: 'plate go' }, h('span', { class: 'label' }, 'Done'), h('h1', {}, text), h('p', {}, 'The extension uses it from now on.')), h('footer', {}, h('div', { class: 'acts' }, h('button', { class: 'btn ink', click: () => void answer('stop') }, 'Close'))))
  }
  const frame = (label: string, h1: string, text: string, list: Node[], act: string, take: () => Promise<void>) => {
    const yes = h('button', { class: 'btn ink', id: 'take', click: () => void take().catch(e => ((error.textContent = e instanceof Error ? e.message : 'That did not work.'), (error.hidden = false))) }, act)
    draw(brand(h('span', { class: 'site' }, host(SITE))), h('div', { class: 'plate go' }, h('span', { class: 'label' }, label), h('h1', {}, h1), h('p', {}, text)), h('div', { class: 'apps' }, ...list), h('footer', {}, error, h('div', { class: 'acts' }, h('button', { class: 'btn line', click: () => void answer('stop') }, 'No'), yes)))
  }
  const row = (name: string, small: string, right: string) => h('div', { class: 'row' }, h('div', { class: 'who' }, h('b', {}, name), h('small', { class: 'mono' }, small)), h('span', {}, right))
  const wrong = (text: string) => draw(brand(), h('div', { class: 'plate shut' }, h('span', { class: 'label' }, 'Not taken over'), h('h1', {}, 'This list cannot be used'), h('p', {}, text)), h('footer', {}, h('div', { class: 'acts' }, h('button', { class: 'btn ink', click: () => void answer('stop') }, 'Close'))))
  try {
    if (o.kind === 'approvals') {
      const file = parseLockFile(o.lockFile)
      const own = await ownApprovals()
      if (!file.apps.length) return wrong('There is no approved app on it.')
      frame('Your approvals', file.apps.length === 1 ? 'Take over 1 approved app' : `Take over ${file.apps.length} approved apps`, 'From the list you keep on the Clavis site in this browser.',
        file.apps.map(a => {
          const had = own.find(x => x.program === a.program)
          return row(a.name ?? short(a.program), `${short(a.program)}  code ${short(a.codeHash)}`, !had ? 'new here' : had.codeHash === a.codeHash && had.slot === a.slot ? 'same as here' : 'replaces yours')
        }),
        'Take over', async () => {
          await putApprovals(file.apps)
          done('Your approvals are here')
        })
    } else if (o.kind === 'sync') {
      frame('Your other devices', 'Keep one list', 'This extension, the Clavis site and your phone then have the same approved apps. What is on both lists now is brought together.', [], 'Share the list', async () => {
        await askSync({ join: o.code })
        done('Your devices have one list')
      })
    } else {
      const known = await teams()
      const t = await readTeam(o.id, known.find(x => x.id === o.id))
      if (t.closed) return wrong('A member closed this list.')
      frame('Team lock', `Use the list "${t.name}"`, 'The apps its members approved count in your browser too, and follow every signed change.', t.approvals.map(a => row(a.name ?? short(a.program), short(a.program), `code ${short(a.codeHash)}`)), 'Use this list', async () => {
        await saveTeams([...known.filter(x => x.id !== t.id), t])
        done('The team list is here')
      })
    }
  } catch (e) {
    wrong(e instanceof Error ? e.message : 'It could not be read.')
  }
}

void (async () => {
  const w = (await chrome.runtime.sendMessage({ type: 'what', id })) as { finding?: Finding; handover?: Handover } | null
  if (w?.handover) return showHandover(w.handover)
  if (!w?.finding) return window.close()
  const f = w.finding
  showFinding(f, [])
  if (f.apps.length) {
    const infos = await api.apps(f.apps.map(a => a.program)).catch(() => [])
    // keep what the person sees steady: only fill in, never rebuild once a button was used
    if (infos.length && !busy) showFinding({ ...f, apps: f.apps.map(a => ({ ...a, name: a.name ?? infos.find(i => i.program === a.program)?.name ?? null })) }, infos)
  }
})()
