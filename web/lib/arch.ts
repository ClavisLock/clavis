import type { LevelName } from 'clavis-sdk'

/** What a shape is made of. The pages and the picture for X give each of them a colour. */
export type Material = 'deep' | 'stone' | 'joint' | 'wood' | 'grain' | 'iron' | 'gold' | 'glint'
export interface Shape {
  is: Material
  d: string
  /** Drawn as a line of this width instead of an area. */
  line?: number
}

export const ARCH = { width: 240, height: 300 }
const CX = 120
const FLOOR = 300
const HALF = 66
const SPRING = 158
const RISE = HALF * 1.5
const R = (RISE ** 2 + HALF ** 2) / (2 * HALF)
const DX = R - HALF
const n = (v: number) => Math.round(v * 100) / 100
const top = (k: number) => SPRING - Math.sqrt((R + k) ** 2 - DX ** 2)
/** The outline of the gate, `k` further out. */
const arch = (k: number) => `M${n(CX - HALF - k)} ${FLOOR}V${SPRING}A${n(R + k)} ${n(R + k)} 0 0 1 ${CX} ${n(top(k))}A${n(R + k)} ${n(R + k)} 0 0 1 ${n(CX + HALF + k)} ${SPRING}V${FLOOR}Z`
const box = (x: number, y: number, w: number, h: number) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`

/** Joints between the stones of the arch, for a ring from `a` to `b`. */
function joints(a: number, b: number, stones: number): string {
  let d = ''
  const up = Math.acos(DX / (R + (a + b) / 2))
  for (let i = 0; i < stones; i++) {
    const t = Math.PI + (up * i) / stones
    for (const side of [1, -1]) {
      const at = (r: number) => `${n(CX + side * (DX + r * Math.cos(t)))} ${n(SPRING + r * Math.sin(t))}`
      d += `M${at(R + a)}L${at(R + b)}`
    }
  }
  for (let y = SPRING + 36; y < FLOOR; y += 36) d += `M${n(CX - HALF - a)} ${y}H${n(CX - HALF - b)}M${n(CX + HALF + a)} ${y}H${n(CX + HALF + b)}`
  return d
}
/** Where the boards of the door end at the top. */
const under = (x: number, k: number) => {
  const far = Math.abs(x - CX) + DX
  return SPRING - Math.sqrt(Math.max(0, (R + k) ** 2 - far ** 2))
}
function boards(): string {
  let d = ''
  for (let x = CX - 48; x <= CX + 48; x += 16) if (x !== CX) d += `M${x} ${n(under(x, -4) + 2)}V${FLOOR}`
  return d
}
/** A strap across one leaf, with a pointed end towards the middle. */
const strap = (y: number, side: 1 | -1) => {
  const from = CX + side * (HALF - 4)
  const to = CX + side * 16
  return `M${from} ${y - 4}L${n(to + side * 9)} ${y - 4}L${to} ${y}L${n(to + side * 9)} ${y + 4}L${from} ${y + 4}Z`
}

/**
 * One gate, four times. Every level adds a part to the one before it: a latch, a bolt, iron and a second ring, and at last the
 * stone at the top that holds the others.
 */
export function gateOf(level: LevelName): Shape[] {
  const at = ['latch', 'bolt', 'gate', 'keystone'].indexOf(level)
  const ring = at >= 2 ? 26 : 16
  const out: Shape[] = [{ is: 'stone', d: arch(ring) }]
  out.push({ is: 'joint', d: joints(0, ring, at >= 2 ? 7 : 6), line: 1 })
  if (at >= 2) out.push({ is: 'joint', d: arch(12), line: 1 })
  out.push({ is: 'deep', d: arch(0) }, { is: 'wood', d: arch(-4) }, { is: 'grain', d: boards(), line: 1 })
  out.push({ is: 'deep', d: box(CX - 1, top(-4), 2, FLOOR - top(-4)) })
  if (at >= 2) {
    for (const y of [186, 262]) for (const side of [1, -1] as const) out.push({ is: 'iron', d: strap(y, side) })
    let nails = ''
    for (const y of [160, 286]) for (const x of [-52, -36, -20, 16, 32, 48]) nails += box(CX + x, y, 4, 4)
    out.push({ is: 'iron', d: nails })
  }
  // the latch: a plate on each leaf and the bar between them
  const y = 224
  if (at === 0) {
    out.push({ is: 'iron', d: box(CX - 22, y - 9, 15, 24) + box(CX + 8, y - 6, 12, 18) }, { is: 'gold', d: box(CX - 18, y, 35, 6) }, { is: 'gold', d: box(CX - 17, y - 5, 5, 16) })
  } else {
    // the bolt: it runs through three brackets, right across both leaves
    const a = CX - 52
    out.push({ is: 'gold', d: box(a, y - 5, 104, 11) }, { is: 'glint', d: box(a, y - 5, 104, 3) })
    out.push({ is: 'iron', d: [-42, -12, 28].map(x => box(CX + x, y - 10, 10, 21)).join('') }, { is: 'gold', d: box(CX - 28, y + 6, 6, 12) })
  }
  if (at === 3) {
    // the keystone, wider at the top, through both rings
    const a = top(0) + 7
    const b = top(ring) - 9
    out.push({ is: 'gold', d: `M${CX - 11} ${n(a)}L${CX - 21} ${n(b)}H${CX + 21}L${CX + 11} ${n(a)}Z` }, { is: 'glint', d: `M${CX - 21} ${n(b)}H${CX + 21}L${CX + 20} ${n(b + 4)}H${CX - 20}Z` })
  }
  return out
}
