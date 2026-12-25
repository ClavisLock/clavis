'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { encode } from 'uqr'

/** A code to scan. Always dark on light, so that every camera reads it. */
export function Code({ text, label }: { text: string; label: string }) {
  const { d, size } = useMemo(() => {
    const q = encode(text, { ecc: 'M', border: 0 })
    return { size: q.size, d: q.data.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('') }
  }, [text])
  return <svg className="qr" viewBox={`-3 -3 ${size + 6} ${size + 6}`} role="img" aria-label={label} shapeRendering="crispEdges"><rect x="-3" y="-3" width={size + 6} height={size + 6} fill="#FBF8F0" /><path d={d} fill="#171915" /></svg>
}

/** Reads a code with the camera. The picture never leaves the phone. `onText` says whether it could use what it read. */
export function Scanner({ onText, onClose, hint }: { onText: (text: string) => boolean; onClose: () => void; hint: string }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const [wrong, setWrong] = useState(false)
  const take = useRef(onText)
  useEffect(() => {
    take.current = onText
  })
  useEffect(() => {
    let off = false
    let stream: MediaStream | null = null
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('none')
        const [{ default: read }, s] = await Promise.all([import('jsqr'), navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false })])
        stream = s
        if (off) return s.getTracks().forEach(t => t.stop())
        const v = video.current!
        v.srcObject = s
        await v.play()
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!
        while (!off) {
          const scale = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight, 1))
          canvas.width = Math.round(v.videoWidth * scale)
          canvas.height = Math.round(v.videoHeight * scale)
          if (canvas.width && canvas.height) {
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
            const hit = read(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })
            if (hit?.data) {
              if (take.current(hit.data)) return
              setWrong(true)
            }
          }
          await new Promise(r => setTimeout(r, 140))
        }
      } catch {
        if (!off) setError('The camera could not be opened. Allow it for Clavis in the settings of your phone, or paste the code.')
      }
    })()
    return () => {
      off = true
      stream?.getTracks().forEach(t => t.stop())
    }
  }, [])
  return (
    <div className="pscan" role="dialog" aria-modal="true" aria-label="Scan a code">
      <video ref={video} muted playsInline />
      <i className="eye" aria-hidden="true" />
      <p role="status">{error || (wrong ? 'This code is not one Clavis can use.' : hint)}</p>
      <button className="btn btn-saffron" onClick={onClose}>Close</button>
    </div>
  )
}
