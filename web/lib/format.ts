export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`
export const number = (n: number) => n.toLocaleString('en-US')
export const plural = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (n: number) => String(n).padStart(2, '0')
/** Always UTC, so the server and every visitor write the same thing. */
export const day = (s: number) => {
  const d = new Date(s * 1000)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}
export const month = (s: number) => MONTHS[new Date(s * 1000).getUTCMonth()]!
export const clock = (s: number) => {
  const d = new Date(s * 1000)
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`
}
export const moment = (s: number) => `${day(s)}, ${clock(s)} UTC`

export function length(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return plural(s, 'second')
  if (s < 3600) return plural(Math.floor(s / 60), 'minute')
  if (s < 86_400) return plural(Math.floor(s / 3600), 'hour')
  return plural(Math.floor(s / 86_400), 'day')
}
export const ago = (s: number, now = Date.now() / 1000) => (now - s < 45 ? 'just now' : `${length(now - s)} ago`)

export function bytes(n: number): string {
  if (n < 1000) return `${n} bytes`
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)} KB`
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`
  return `${(n / 1e9).toFixed(1)} GB`
}
/** Token amounts come as whole numbers in text. */
export function amount(raw: string, decimals: number): string {
  const n = BigInt(raw)
  const unit = 10n ** BigInt(decimals)
  return (n / unit).toLocaleString('en-US')
}
export const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
/** An amount of a coin, without its sign. As many digits as somebody reads, never more than there are. */
export function coin(raw: string, decimals: number): string {
  const n = Math.abs(Number(raw)) / 10 ** decimals
  if (n === 0) return '0'
  return n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n >= 1 ? n.toLocaleString('en-US', { maximumFractionDigits: 4 }) : n.toLocaleString('en-US', { maximumSignificantDigits: 4, maximumFractionDigits: 12 })
}
