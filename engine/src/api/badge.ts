import type { AppSummary } from '@clavis/core'

const esc = (t: string) => t.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

export function badgeText(a: AppSummary, now: number): string {
  if (!a.known) return 'App not found'
  if (a.closed) return 'App was closed'
  if (a.key?.kind === 'nobody') return 'Code can no longer change'
  if (!a.deployedAt) return 'Code changes watched'
  const s = Math.max(0, now - a.deployedAt)
  const n = (x: number, w: string) => `${x} ${w}${x === 1 ? '' : 's'}`
  if (s < 3600) return `New code ${n(Math.max(1, Math.floor(s / 60)), 'minute')} ago`
  if (s < 86_400) return `New code ${n(Math.floor(s / 3600), 'hour')} ago`
  return `Same code for ${n(Math.floor(s / 86_400), 'day')}`
}

/** A small picture for the app's own website. It shows a fact, not a verdict. */
export function badgeSvg(a: AppSummary, now: number, dark: boolean): string {
  const text = badgeText(a, now)
  const left = 66
  const width = left + 24 + Math.ceil(text.length * 6.9)
  const c = dark ? { bg: '#131612', line: '#34392f', ink: '#ECE4D2', key: '#1E3228' } : { bg: '#F6F1E5', line: '#D3C8AF', ink: '#171915', key: '#1E3228' }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="32" viewBox="0 0 ${width} 32" role="img" aria-label="${esc(`Clavis. ${text}`)}"><title>${esc(`Clavis. ${text}`)}</title><rect x=".5" y=".5" width="${width - 1}" height="31" rx="3.5" fill="${c.bg}" stroke="${c.line}"/><path d="M4 .5h${left - 4}v31H4A3.5 3.5 0 0 1 .5 28V4A3.5 3.5 0 0 1 4 .5z" fill="${c.key}"/><text x="${left / 2}" y="20.5" text-anchor="middle" font-family="Georgia,'Times New Roman',serif" font-size="14" fill="#F6F1E5">Clavis</text><text x="${left + 12}" y="20" font-family="Verdana,Geneva,sans-serif" font-size="11.5" fill="${c.ink}">${esc(text)}</text></svg>`
}
