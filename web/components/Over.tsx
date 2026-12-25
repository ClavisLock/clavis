'use client'
import { useRef } from 'react'
import { createPortal } from 'react-dom'

/** A window over the page. It hangs on the body, so no bar or sticky part of the page can lie on top of it. The page behind stands still. */
export function Over({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const at = useRef<HTMLDivElement>(null)
  return createPortal(
    <div className="over" ref={at} role="dialog" aria-modal="true" aria-label={label} onClick={e => { e.stopPropagation(); if (e.target === at.current) onClose() }} onKeyDown={e => e.key === 'Escape' && onClose()}>{children}</div>,
    document.body,
  )
}
