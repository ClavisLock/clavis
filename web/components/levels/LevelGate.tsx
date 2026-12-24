import type { LevelName } from 'clavis-sdk'
import { ARCH, gateOf } from '@/lib/arch'

/** The gate of one level. */
export function LevelGate({ level, className = '' }: { level: LevelName; className?: string }) {
  return (
    <svg className={`lgate ${className}`} viewBox={`0 0 ${ARCH.width} ${ARCH.height}`} aria-hidden="true">
      {gateOf(level).map((s, i) => <path key={i} d={s.d} className={`m-${s.is}`} {...(s.line ? { fill: 'none', strokeWidth: s.line } : {})} />)}
    </svg>
  )
}
