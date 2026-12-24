import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LevelName } from 'clavis-sdk'
import { ImageResponse } from 'next/og'
import { MARK } from '@/components/Logo'
import { ARCH, gateOf, type Material } from '@/lib/arch'
import { SITE } from '@/lib/config'
import { day } from '@/lib/format'
import { card } from '@/lib/server'

export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'
export const alt = 'A holder card of $CLAVIS'

interface Look {
  back: string
  ink: string
  soft: string
  line: string
  gate: Record<Material, string>
}
const GATE = { deep: '#0E130F', wood: '#2C4737', grain: '#1E3228', iron: '#10140F', gold: '#E3A51C', glint: '#F6CF69' }
const LOOK: Record<LevelName, Look> = {
  latch: { back: '#ECE4D2', ink: '#171915', soft: '#5A584C', line: '#CFC5AC', gate: { ...GATE, stone: '#CDBF9E', joint: '#A99A76' } },
  bolt: { back: '#D9CBA9', ink: '#171915', soft: '#4F4A38', line: '#BCAB82', gate: { ...GATE, stone: '#F1E9D6', joint: '#C5B68F' } },
  gate: { back: '#1E3228', ink: '#EFE8D6', soft: '#B3B7A5', line: '#34503F', gate: { ...GATE, wood: '#3F5F4C', grain: '#2C4737', stone: '#CDBF9E', joint: '#9C8C66' } },
  keystone: { back: '#151713', ink: '#EFE8D6', soft: '#A9AB9A', line: '#30352D', gate: { ...GATE, wood: '#2C4737', grain: '#1E3228', stone: '#E6DAC0', joint: '#A3946E' } },
}
export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const c = await card((await params).id)
  const v = c.ok ? c.value : null
  const look = LOOK[v?.level ?? 'latch']
  const font = await readFile(join(process.cwd(), 'fonts/Newsreader-og.ttf'))
  const big = v ? v.name ?? v.title : '$CLAVIS'
  const tall = 560
  return new ImageResponse(
    (
      <div style={{ display: 'flex', width: '100%', height: '100%', position: 'relative', background: look.back, color: look.ink, fontFamily: 'Newsreader' }}>
        {/* courses of a wall behind the gate */}
        <svg width={1200} height={630} viewBox="0 0 1200 630" style={{ position: 'absolute', top: 0, left: 0 }}>
          {[90, 180, 270, 360, 450, 540].map((y, i) => <path key={y} fill="none" stroke={look.line} strokeWidth={1.5} d={`M690 ${y}H1200M${760 + (i % 2) * 90} ${y}v90M${1090 + (i % 2) * 60} ${y}v90`} />)}
        </svg>
        <svg width={(tall * ARCH.width) / ARCH.height} height={tall} viewBox={`0 0 ${ARCH.width} ${ARCH.height}`} style={{ position: 'absolute', right: 84, bottom: 0 }}>
          {gateOf(v?.level ?? 'latch').map((s, i) => (s.line ? <path key={i} d={s.d} fill="none" stroke={look.gate[s.is]} strokeWidth={s.line} /> : <path key={i} d={s.d} fill={look.gate[s.is]} />))}
        </svg>
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: 690, padding: '56px 0 56px 64px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 36 }}><svg width={40} height={42} viewBox="314 300 626 654"><path fill={look.ink} d={MARK} /></svg>Clavis</div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', fontSize: 30, color: look.soft, marginBottom: 14 }}>{v?.name ? v.title : '$CLAVIS holder'}</div>
            <div style={{ display: 'flex', fontSize: big.length > 14 ? 84 : 124, lineHeight: 0.95, letterSpacing: '-0.03em' }}>{big}</div>
          </div>
          <div style={{ display: 'flex', gap: 28, fontSize: 26, color: look.soft }}>{v ? <span>Since {day(v.since)}</span> : null}<span>{new URL(SITE).host}</span></div>
        </div>
      </div>
    ),
    { ...size, fonts: [{ name: 'Newsreader', data: font, weight: 400 }], headers: { 'cache-control': 'public, max-age=300' } },
  )
}
