import type { KeyHolder } from 'clavis-sdk'

type Child = Node | string | null | undefined | false
type Props = Record<string, string | boolean | ((e: Event) => void) | undefined>
/** Makes an element. Texts are always set as text, so nothing from a site or a program can become markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue
    if (typeof v === 'function') e.addEventListener(k, v)
    else e.setAttribute(k, v === true ? '' : v)
  }
  e.append(...children.filter((c): c is Node | string => !!c || c === ''))
  return e
}
export const app = () => document.getElementById('app')!
export const draw = (...children: Child[]) => app().replaceChildren(...children.filter((c): c is Node | string => !!c))
export const brand = (right?: Child) => h('header', {}, h('span', { class: 'brand' }, h('i', { id: 'logo' }), 'Clavis'), right)

/** How many people have to sign a change, drawn as in the app. */
export function holder(k: KeyHolder | null | undefined): HTMLElement {
  if (!k) return h('span', { class: 'holder' }, 'Being read')
  const bars = k.kind === 'team' ? Array.from({ length: Math.min(12, k.members) }, (_, i) => i < k.needed) : k.kind === 'wallet' ? [true] : []
  const text = k.kind === 'team' ? `Team wallet, ${k.needed} of ${k.members}` : k.kind === 'wallet' ? 'One wallet' : k.kind === 'nobody' ? 'Nobody' : 'Another program'
  return h('span', { class: `holder ${k.kind}`, title: k.text }, bars.length ? h('span', { class: 'bars' }, ...bars.map(on => h('i', { class: on ? 'on' : '' }))) : null, text)
}
export function ago(seconds: number): string {
  const s = Math.max(0, Date.now() / 1000 - seconds)
  const n = (v: number, u: string) => `${Math.floor(v)} ${u}${Math.floor(v) === 1 ? '' : 's'} ago`
  return s < 60 ? 'just now' : s < 3600 ? n(s / 60, 'minute') : s < 86_400 ? n(s / 3600, 'hour') : n(s / 86_400, 'day')
}
export const link = (text: string, url: string) => h('a', { class: 'tlink', href: url, target: '_blank', rel: 'noreferrer' }, text)
