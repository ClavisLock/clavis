'use client'
import { useEffect, useRef } from 'react'
import type { PlayState } from './usePlay'

/** The same number for the same cell, every time. */
export const noise = (a: number, b: number) => {
  let h = Math.imul(a + 11, 374761393) ^ Math.imul(b + 7, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const COLS = 19
/** How full a cell is. Code comes in stretches: dense functions, then tables, then empty space. */
const weight = (x: number, y: number) => {
  const run = noise(Math.floor((y * COLS + x) / 7), 3)
  if (run < 0.13) return 0.05
  return 0.14 + 0.62 * noise(x, y) * (0.35 + 0.65 * run)
}
/** The cells that are different in the new version: one function and a table. */
const changed = (x: number, y: number) => {
  const n = y * COLS + x
  return (n >= 5 * COLS + 6 && n < 8 * COLS + 13 && noise(x, y + 90) > 0.1) || (n >= 13 * COLS + 2 && n < 13 * COLS + 11)
}

/** A program drawn as cells, a slice of its code in each. `from` and `rows` cut a strip out of it. */
export function CodeMap({ mode, state, from = 0, rows }: { mode: 'read' | 'change' | 'diff'; state: PlayState; from?: number; rows?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    const g = cv?.getContext('2d')
    if (!cv || !g) return
    let frame = 0
    const t0 = performance.now()
    const draw = () => {
      const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(devicePixelRatio || 1, 3)
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr) }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      const t = state === 'done' ? 99 : state === 'ready' ? -1 : (performance.now() - t0) / 1000
      const pitch = (w + 2) / COLS, size = pitch - 2, n = rows ?? Math.floor((h + 2) / pitch)
      const line = (t / 1.5) * n // the row being read
      for (let r = 0; r < n; r++) {
        for (let x = 0; x < COLS; x++) {
          const y = r + from, px = x * pitch, py = r * pitch
          let a = weight(x, y), rgb = '239,232,214'
          if (mode === 'read') {
            const age = line - r - x / COLS
            if (age < 0) a = 0.045
            else if (age < 2.2) { rgb = '140,195,160'; a = Math.max(a, 1 - age / 2.4) }
          } else if (changed(x, y)) {
            const at = mode === 'diff' ? -1 : 0.25 + ((y * COLS + x) % 61) * 0.022 + noise(x, y + 40) * 0.5
            const age = t - at
            if (age > 0) {
              rgb = age < 0.12 ? '255,250,235' : '237,182,62'
              a = age < 0.12 ? 1 : 0.55 + 0.45 * noise(x + 5, y)
            }
          } else a *= mode === 'diff' ? 0.55 : 0.8
          g.fillStyle = `rgba(${rgb},${a.toFixed(3)})`
          g.fillRect(px, py, size, size)
        }
      }
      if (mode === 'read' && line > 0 && line < n) {
        g.fillStyle = 'rgba(140,195,160,.9)'
        g.fillRect(0, line * pitch - 1.5, w, 1)
      }
      if (state === 'play' && t < 2.6) frame = requestAnimationFrame(draw)
    }
    draw()
    const ro = new ResizeObserver(() => { cancelAnimationFrame(frame); draw() })
    ro.observe(cv)
    return () => { cancelAnimationFrame(frame); ro.disconnect() }
  }, [mode, state, from, rows])
  return <canvas ref={ref} aria-hidden="true" style={rows ? { aspectRatio: `${COLS}/${rows}`, flex: 'none' } : undefined} />
}
