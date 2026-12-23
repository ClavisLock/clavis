// Runs before every build: photos in the sizes the pages ask for, and the docs as one data file.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

const web = new URL('..', import.meta.url).pathname
const root = join(web, '..')
mkdirSync(join(web, 'public/photos'), { recursive: true })
mkdirSync(join(web, 'generated'), { recursive: true })

const SIZES = { hero: [1280, 1920, 2880, 3840], plate: [1280, 1920, 2880, 3840], beyond: [1240] }
for (const file of readdirSync(join(web, 'photos')).filter(f => f.endsWith('.jpg'))) {
  const name = file.slice(0, -4)
  const from = join(web, 'photos', file)
  for (const width of SIZES[name.split('-')[0]] ?? [1920]) {
    const to = join(web, 'public/photos', `${name}-${width}.webp`)
    if (existsSync(to) && statSync(to).mtimeMs > statSync(from).mtimeMs) continue
    await sharp(from).resize({ width, withoutEnlargement: true }).webp({ quality: width > 2000 ? 60 : 76, effort: 6 }).toFile(to)
  }
}

const guide = join(root, 'docs/guide')
const pages = Object.fromEntries(readdirSync(guide).filter(f => f.endsWith('.md')).map(f => [f.slice(0, -3), readFileSync(join(guide, f), 'utf8')]))
writeFileSync(join(web, 'generated/docs.json'), JSON.stringify(pages))
writeFileSync(join(web, 'generated/agents.json'), JSON.stringify({ rules: readFileSync(join(root, 'docs/agents/rules.md'), 'utf8'), setup: JSON.parse(readFileSync(join(root, 'docs/agents/setup.json'), 'utf8')) }))
