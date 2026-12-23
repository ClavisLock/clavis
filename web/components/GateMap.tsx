'use client'
import { useEffect, useRef } from 'react'
import { noise } from './CodeMap'
import { usePlay } from './usePlay'

const ease = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2 }

/** The gate, built from the cells of a program. It is read from top to bottom, and then it opens. */
export function GateMap() {
  const { box, state } = usePlay<HTMLDivElement>()
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    const g = cv?.getContext('2d')
    if (!cv || !g) return
    let frame = 0
    const t0 = performance.now()
    const draw = () => {
      const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2)
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr) }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      const t = state === 'done' ? 99 : state === 'ready' ? 0 : (performance.now() - t0) / 1000
      const cx = w / 2, top = h * 0.1, bottom = h, half = Math.min(w * 0.36, h * 0.31), tall = bottom - top, spring = top + half * 1.5
      const turn = ease((t - 1.9) / 1.9) * 1.12 // how far the leaves have swung, in radians
      // the pointed arch: each side is part of a circle around a point on the other side
      const R = ((half * 1.5) ** 2 + half ** 2) / (2 * half)
      const arch = (k: number) => {
        const r = R + k, dx = R - half
        const up = Math.acos(dx / r)
        g.beginPath()
        g.moveTo(cx - half - k, bottom)
        g.lineTo(cx - half - k, spring)
        g.arc(cx + dx, spring, r, Math.PI, Math.PI + up)
        g.arc(cx - dx, spring, r, -up, 0)
        g.lineTo(cx + half + k, bottom)
      }
      const inside = (x: number, y: number) => y >= spring || Math.hypot(Math.abs(x) + R - half, y - spring) <= R - 3

      // what is behind it: a floor running away, and the way through
      g.save(); arch(0); g.closePath(); g.clip()
      const glow = g.createRadialGradient(cx, spring + tall * 0.2, 0, cx, spring + tall * 0.2, half * 1.7)
      const open = Math.min(1, turn / 1.12)
      glow.addColorStop(0, `rgba(237,182,62,${0.34 * open})`); glow.addColorStop(1, 'rgba(237,182,62,0)')
      g.fillStyle = '#0B110E'; g.fillRect(0, 0, w, h); g.fillStyle = glow; g.fillRect(0, 0, w, h)
      const far = spring + tall * 0.2
      g.lineWidth = 1
      for (let i = -9; i <= 9; i++) { g.strokeStyle = `rgba(237,182,62,${0.34 * open})`; g.beginPath(); g.moveTo(cx + i * 5, far); g.lineTo(cx + i * half * 0.42, bottom); g.stroke() }
      for (let i = 1; i <= 9; i++) { const y = far + (bottom - far) * (i / 9) ** 2.1; g.strokeStyle = `rgba(237,182,62,${(0.08 + 0.03 * i) * open})`; g.beginPath(); g.moveTo(cx - half, y); g.lineTo(cx + half, y); g.stroke() }

      // the two leaves
      const pitch = half / 15, size = pitch - Math.max(1.6, pitch * 0.17), f = half * 3.4, eye = top + tall * 0.55
      const read = (t / 1.7) * tall
      const cos = Math.cos(turn), sin = Math.sin(turn)
      for (const side of [-1, 1]) {
        const at = (d: number, y: number): [number, number] => { const k = f / (f + d * sin); return [cx + side * (half - d * cos) * (1 - (1 - k) * 0.35), eye + (y - eye) * k] }
        const p0 = at(0, bottom + 200), p1 = at(half - 1.5, bottom + 200)
        g.fillStyle = '#121B16'
        g.save(); g.beginPath(); g.moveTo(...p0); g.lineTo(...p1)
        // the top edge of a leaf follows the arch
        for (let i = 24; i >= 0; i--) { const d = ((half - 1.5) * i) / 24, x = half - d, y = spring - Math.sqrt(Math.max(0, R * R - (x + R - half) ** 2)); g.lineTo(...at(d, y)) }
        g.closePath(); g.fill(); g.strokeStyle = 'rgba(239,232,214,.3)'; g.stroke(); g.restore()
        for (let y = top; y < bottom + half * 0.6; y += pitch) {
          for (let c = 0; c < 15; c++) {
            const d = c * pitch + 1, mid = half - d - pitch / 2
            if (!inside(half - d, y) ) continue
            const row = Math.round((y - top) / pitch), n = noise(side * (15 - c) + 40, row), run = noise(Math.floor((row * 30 + side * (15 - c) + 15) / 8), 5)
            let a = run < 0.12 ? 0.05 : 0.12 + 0.6 * n * (0.35 + 0.65 * run), rgb = '239,232,214'
            const age = read - (y - top) - Math.abs(mid) * 0.15
            if (age < 0) a *= 0.35
            else if (age < tall * 0.16) { rgb = '140,195,160'; a = Math.max(a, 1 - age / (tall * 0.16)) }
            else if (n > 0.8) { rgb = '140,195,160'; a = 0.45 + 0.4 * run }
            a *= 1 - 0.4 * (d / half) * sin
            const q = [at(d, y), at(d + size, y), at(d + size, y + size), at(d, y + size)]
            g.fillStyle = `rgba(${rgb},${a.toFixed(3)})`
            g.beginPath(); g.moveTo(...q[0]!); g.lineTo(...q[1]!); g.lineTo(...q[2]!); g.lineTo(...q[3]!); g.fill()
          }
        }
      }
      if (read > 0 && read < tall) { g.fillStyle = 'rgba(140,195,160,.95)'; g.fillRect(cx - half, top + read, half * 2, 1) }
      g.restore()

      // the frame, with the marks of a drawing
      g.strokeStyle = 'rgba(239,232,214,.75)'; g.lineWidth = 1.25; arch(0); g.stroke()
      g.strokeStyle = 'rgba(239,232,214,.28)'; g.lineWidth = 1; arch(13); g.stroke()
      g.strokeStyle = 'rgba(239,232,214,.13)'; arch(34); g.stroke()
      g.setLineDash([2, 5]); g.strokeStyle = 'rgba(239,232,214,.22)'
      g.beginPath(); g.moveTo(cx - half - 60, spring); g.lineTo(cx + half + 60, spring); g.moveTo(cx, top - 44); g.lineTo(cx, top - 6); g.stroke(); g.setLineDash([])
      for (let y = spring; y < bottom; y += 12) { const long = Math.round((y - spring) / 12) % 5 === 0; g.fillStyle = `rgba(239,232,214,${long ? 0.5 : 0.24})`; g.fillRect(cx + half + 34, y, long ? 12 : 6, 1); g.fillRect(cx - half - 34 - (long ? 12 : 6), y, long ? 12 : 6, 1) }
      if (state === 'play' && t < 4) frame = requestAnimationFrame(draw)
    }
    draw()
    const ro = new ResizeObserver(() => { cancelAnimationFrame(frame); draw() })
    ro.observe(cv)
    return () => { cancelAnimationFrame(frame); ro.disconnect() }
  }, [state])
  return <div ref={box} style={{ position: 'absolute', inset: 0 }}><canvas ref={ref} role="img" aria-label="A gate built from the cells of a program, standing open" /></div>
}
