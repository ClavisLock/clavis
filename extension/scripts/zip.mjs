// A small zip writer. The same files always give the same bytes, so anybody can build the download again and compare.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'

const DAY = (46 << 9) | (1 << 5) | 1
export function zip(folder, top) {
  const names = []
  const walk = d => readdirSync(join(folder, d)).sort().forEach(n => (statSync(join(folder, d, n)).isDirectory() ? walk(join(d, n)) : names.push(join(d, n))))
  walk('')
  const parts = []
  const list = []
  let at = 0
  for (const n of names) {
    const data = readFileSync(join(folder, n))
    const packed = deflateRawSync(data, { level: 9 })
    const name = Buffer.from(`${top}/${n}`)
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(0x800, 2)
    common.writeUInt16LE(8, 4)
    common.writeUInt16LE(DAY, 8)
    common.writeUInt32LE(crc32(data), 10)
    common.writeUInt32LE(packed.length, 14)
    common.writeUInt32LE(data.length, 18)
    common.writeUInt16LE(name.length, 22)
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), common, name, packed)
    const entry = Buffer.alloc(46)
    entry.write('PK\x01\x02', 'latin1')
    entry.writeUInt16LE(20, 4)
    common.copy(entry, 6, 0, 26)
    entry.writeUInt32LE(at, 42)
    list.push(entry, name)
    at += 30 + name.length + packed.length
  }
  const index = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(names.length, 8)
  end.writeUInt16LE(names.length, 10)
  end.writeUInt32LE(index.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, index, end])
}
