'use client'
/** The pass of somebody who holds $CLAVIS. It stays in this browser and runs out after a day. */
export interface Pass {
  pass: string
  until: number
}
const KEY = 'clavis-holder'

export function holderPass(): Pass | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Pass | null
    return p && typeof p.pass === 'string' && p.until > Date.now() / 1000 ? p : null
  } catch {
    return null
  }
}
export function keepPass(p: Pass | null) {
  try {
    if (p) localStorage.setItem(KEY, JSON.stringify({ pass: p.pass, until: p.until }))
    else localStorage.removeItem(KEY)
  } catch {
    // a browser that keeps nothing still shows the pass on the page
  }
}
