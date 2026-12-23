'use client'
import { useState } from 'react'

export function Copy({ text, label = 'Copy', className }: { text: string; label?: string; className?: string }) {
  const [state, set] = useState<'' | 'Copied' | 'Select it by hand'>('')
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        const done = (s: 'Copied' | 'Select it by hand') => {
          set(s)
          setTimeout(() => set(''), 1600)
        }
        if (!navigator.clipboard) return done('Select it by hand')
        navigator.clipboard.writeText(text).then(() => done('Copied'), () => done('Select it by hand'))
      }}
    >
      {state || label}
    </button>
  )
}
