// Regenerates every icon from build/icon.svg. Run: node build/make-icons.mjs   (no dependencies)
// Outputs: icon.png (512), icon-glyph.png + icon-tile.png (512 layers for accent tinting, see src/main/icon-color.ts),
// icons/<n>x<n>.png (16..1024), icon.ico (16-256), icon.icns.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { join } from 'node:path'

const dir = import.meta.dirname
const svg = readFileSync(join(dir, 'icon.svg'), 'utf8')
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const gTag = svg.match(/<g id="orc-icon"[^>]*>/)[0]
const FG = hex(gTag.match(/fill="(#[0-9a-f]{6})"/i)[1])
const tf = (str) => str.match(/translate\(([\d.-]+) ([\d.-]+)\) scale\(([\d.]+)\)/).slice(1).map(Number)
const T_BIG = tf(gTag.match(/transform="([^"]+)"/)[1]), T_SMALL = tf(gTag.match(/data-small="([^"]+)"/)[1])
const rect = svg.match(/<rect id="tile"[^>]*>/)[0]
const [RX, RY, RW, RR] = ['x', 'y', 'width', 'rx'].map((k) => +rect.match(new RegExp(` ${k}="([\\d.]+)"`))[1])
const stops = [...svg.matchAll(/<stop offset="([\d.]+)" stop-color="(#[0-9a-f]{6})"/gi)].map((m) => [+m[1], hex(m[2])])
const rawPaths = [...svg.slice(svg.indexOf(gTag)).matchAll(/<path\b[^>]*?\bd="([^"]+)"[^>]*>/g)].map((m) => ({
  detail: /data-detail/.test(m[0]),
  evenodd: /fill-rule="evenodd"/.test(m[0]),
  polys: m[1].split(/(?=M)/).map((p) => (p.match(/-?[\d.]+/g) || []).map(Number)).filter((n) => n.length >= 6)
    .map((n) => { const pts = []; for (let i = 0; i < n.length; i += 2) pts.push([n[i], n[i + 1]]); return pts }),
}))
const mkPaths = ([TX, TY, SC]) => rawPaths.map((p) => ({ detail: p.detail, evenodd: p.evenodd, polys: p.polys.map((poly) => poly.map(([x, y]) => [x * SC + TX, y * SC + TY])) }))
const PATHS = { big: mkPaths(T_BIG), small: mkPaths(T_SMALL).filter((p) => !p.detail) }

function inPoly(pts, x, y) {
  let wn = 0, cr = 0
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n]
    if ((y1 > y) !== (y2 > y) && x < x1 + ((y - y1) / (y2 - y1)) * (x2 - x1)) { cr++; wn += y2 > y1 ? 1 : -1 }
  }
  return [cr & 1, wn]
}
const inGlyph = (paths, x, y) => paths.some((p) => {
  let cr = 0, wn = 0
  for (const poly of p.polys) { const [c, w] = inPoly(poly, x, y); cr += c; wn += w }
  return p.evenodd ? cr & 1 : wn !== 0
})
function inTile(x, y) { // rounded square
  const cx = RX + RW / 2, cy = RY + RW / 2, h = RW / 2
  const dx = Math.abs(x - cx) - (h - RR), dy = Math.abs(y - cy) - (h - RR)
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) <= RR
}
function tileColor(y) {
  const t = Math.min(1, Math.max(0, (y - RY) / RW))
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
    const [t0, c0] = stops[i - 1], [t1, c1] = stops[i], k = (t - t0) / (t1 - t0)
    return c0.map((v, j) => v + (c1[j] - v) * k)
  }
  return stops.at(-1)[1]
}

// layer: 'full' (tile + glyph), 'glyph' (glyph only, white), 'tile' (tile only)
function render(size, layer = 'full') {
  const paths = size <= 32 ? PATHS.small : PATHS.big
  const ss = size >= 512 ? 3 : 4, px = Buffer.alloc(size * size * 4), s = 512 / size
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let r = 0, g = 0, b = 0, al = 0
    for (let v = 0; v < ss; v++) for (let u = 0; u < ss; u++) {
      const x = (i + (u + 0.5) / ss) * s, y = (j + (v + 0.5) / ss) * s
      let c = null
      if (layer !== 'tile' && inGlyph(paths, x, y)) c = layer === 'glyph' ? [255, 255, 255] : FG
      else if (layer !== 'glyph' && inTile(x, y)) c = tileColor(y)
      if (c) { r += c[0]; g += c[1]; b += c[2]; al++ }
    }
    const o = (j * size + i) * 4
    if (al) { px[o] = r / al; px[o + 1] = g / al; px[o + 2] = b / al }
    px[o + 3] = (al / (ss * ss)) * 255
  }
  return png(size, px)
}

const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function chunk(type, data) {
  const t = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(t.length + 8)
  out.writeUInt32BE(data.length, 0); t.copy(out, 4); out.writeUInt32BE(crc(t), t.length + 4)
  return out
}
function png(size, px) {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const all = [16, 24, 32, 48, 64, 128, 256, 512, 1024], img = {}
for (const s of all) img[s] = render(s)
mkdirSync(join(dir, 'icons'), { recursive: true })
for (const s of all) writeFileSync(join(dir, 'icons', `${s}x${s}.png`), img[s])
writeFileSync(join(dir, 'icon.png'), img[512])
writeFileSync(join(dir, 'icon-glyph.png'), render(512, 'glyph'))
writeFileSync(join(dir, 'icon-tile.png'), render(512, 'tile'))

const icoSizes = [16, 24, 32, 48, 64, 128, 256]
const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(icoSizes.length, 4)
let off = 6 + 16 * icoSizes.length
const dirents = icoSizes.map((s) => {
  const e = Buffer.alloc(16); e[0] = s === 256 ? 0 : s; e[1] = e[0]; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6)
  e.writeUInt32LE(img[s].length, 8); e.writeUInt32LE(off, 12); off += img[s].length
  return e
})
writeFileSync(join(dir, 'icon.ico'), Buffer.concat([head, ...dirents, ...icoSizes.map((s) => img[s])]))

// PNG-based .icns (macOS 10.7+): type, pixel size
const icns = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024],
  ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]]
const parts = icns.map(([t, s]) => { const h = Buffer.alloc(8); h.write(t, 0, 'ascii'); h.writeUInt32BE(8 + img[s].length, 4); return Buffer.concat([h, img[s]]) })
const ih = Buffer.alloc(8); ih.write('icns', 0, 'ascii'); ih.writeUInt32BE(8 + parts.reduce((n, p) => n + p.length, 0), 4)
writeFileSync(join(dir, 'icon.icns'), Buffer.concat([ih, ...parts]))
console.log('icons written')
