import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import sharp from 'sharp'
import { MARK } from '../components/Logo'

export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'
export const alt = 'Clavis. If the code changes, the gate stays shut.'
export default async function Image() {
  const file = await readFile(join(process.cwd(), 'public/photos/hero-day-1920.webp'))
  const photo = await sharp(file).resize(1200, 800).extract({ left: 0, top: 0, width: 1200, height: 630 }).jpeg({ quality: 88 }).toBuffer()
  const font = await readFile(join(process.cwd(), 'fonts/Newsreader-og.ttf'))
  return new ImageResponse(
    (
      <div style={{ display: 'flex', width: '100%', height: '100%', position: 'relative', fontFamily: 'Newsreader', color: '#171915' }}>
        <img src={`data:image/jpeg;base64,${photo.toString('base64')}`} width={1200} height={630} style={{ position: 'absolute', top: 0, left: 0 }} />
        <div style={{ position: 'absolute', top: 0, left: 0, width: 1200, height: 630, display: 'flex', background: 'linear-gradient(90deg, rgba(236,228,210,.8) 0%, rgba(236,228,210,.66) 30%, rgba(236,228,210,0) 54%)' }} />
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '56px 64px', position: 'relative' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 38 }}><svg width={42} height={44} viewBox="314 300 626 654"><path fill="#171915" d={MARK} /></svg>Clavis</div>
          <div style={{ display: 'flex', flexDirection: 'column', fontSize: 92, lineHeight: 0.98, letterSpacing: '-0.025em' }}><span>If the code</span><span>changes,</span><span>the gate</span><span>stays shut.</span></div>
          <div style={{ display: 'flex', fontSize: 28 }}>A lock for Solana apps</div>
        </div>
      </div>
    ),
    { ...size, fonts: [{ name: 'Newsreader', data: font, weight: 400 }] },
  )
}
