// Photos on A4: arrange 1-5 pictures on one A4 page and save it as a PDF.
import { makeCanvas, ctx2d, canvasToJpeg } from './imageOps'

export const MAX_PHOTOS = 5
export const A4_W_IN = 210 / 25.4
export const A4_H_IN = 297 / 25.4
const A4_DPI = 300
const PAGE_W = Math.round(A4_W_IN * A4_DPI)
const PAGE_H = Math.round(A4_H_IN * A4_DPI)
const MARGIN = Math.round((10 / 25.4) * A4_DPI) // 10 mm
const GAP = Math.round((5 / 25.4) * A4_DPI) // 5 mm

/** Every way to split n photos (in order) into groups, e.g. 3 -> [3] [1,2] [2,1] [1,1,1]. */
function splits(n) {
  if (n === 0) return [[]]
  const out = []
  for (let k = 1; k <= n; k++) for (const rest of splits(n - k)) out.push([k, ...rest])
  return out
}

/** Boxes for photos grouped in rows; every photo in a row has the same height. */
function rowLayout(aspects, groups, W, H) {
  let i = 0
  const rows = groups.map((k) => {
    const a = aspects.slice(i, (i += k))
    const sum = a.reduce((s, v) => s + v, 0)
    return { a, h: (W - GAP * (k - 1)) / sum }
  })
  const free = H - GAP * (rows.length - 1)
  const s = Math.min(1, free / rows.reduce((t, r) => t + r.h, 0))
  const usedH = rows.reduce((t, r) => t + r.h * s, 0) + GAP * (rows.length - 1)
  const boxes = []
  let y = (H - usedH) / 2
  for (const r of rows) {
    const h = r.h * s
    let x = (W - (r.a.reduce((t, v) => t + v * h, 0) + GAP * (r.a.length - 1))) / 2
    for (const v of r.a) {
      boxes.push({ x, y, w: v * h, h })
      x += v * h + GAP
    }
    y += h + GAP
  }
  return boxes
}

/** Pick the arrangement with the largest, most equally sized photos. Nothing is cropped. */
export function layoutPhotos(aspects, W = PAGE_W - 2 * MARGIN, H = PAGE_H - 2 * MARGIN) {
  let best = null
  let bestScore = -1
  for (const groups of splits(aspects.length)) {
    const rows = rowLayout(aspects, groups, W, H)
    // columns are the same problem with x and y exchanged
    const cols = rowLayout(aspects.map((a) => 1 / a), groups, H, W).map((b) => ({ x: b.y, y: b.x, w: b.h, h: b.w }))
    for (const boxes of [rows, cols]) {
      const score = boxes.reduce((t, b) => t + Math.sqrt(b.w * b.h), 0)
      if (score > bestScore) {
        bestScore = score
        best = boxes
      }
    }
  }
  return best
}

export function buildA4Page(photos, bw = false) {
  const page = makeCanvas(PAGE_W, PAGE_H)
  const g = ctx2d(page)
  g.fillStyle = '#fff'
  g.fillRect(0, 0, PAGE_W, PAGE_H)
  g.imageSmoothingQuality = 'high'
  layoutPhotos(photos.map((p) => p.width / p.height)).forEach((b, i) => {
    g.drawImage(photos[i], MARGIN + b.x, MARGIN + b.y, b.w, b.h)
  })
  if (bw) {
    const img = g.getImageData(0, 0, PAGE_W, PAGE_H)
    const d = img.data
    for (let j = 0; j < d.length; j += 4) d[j] = d[j + 1] = d[j + 2] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]
    g.putImageData(img, 0, 0)
  }
  return page
}

export function rotate90(canvas) {
  const out = makeCanvas(canvas.height, canvas.width)
  const g = ctx2d(out)
  g.translate(out.width, 0)
  g.rotate(Math.PI / 2)
  g.drawImage(canvas, 0, 0)
  return out
}

/** One-page A4 PDF holding the page picture. */
export async function canvasToPdf(canvas) {
  const jpeg = new Uint8Array(await (await canvasToJpeg(canvas, 0.93, A4_DPI)).arrayBuffer())
  const w = (A4_W_IN * 72).toFixed(2)
  const h = (A4_H_IN * 72).toFixed(2)
  const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`
  const enc = new TextEncoder()
  const parts = []
  const offsets = []
  let size = 0
  const add = (p) => {
    const bytes = typeof p === 'string' ? enc.encode(p) : p
    parts.push(bytes)
    size += bytes.length
  }
  const obj = (...body) => {
    offsets.push(size)
    add(`${offsets.length} 0 obj\n`)
    body.forEach(add)
    add('\nendobj\n')
  }
  add('%PDF-1.4\n')
  obj('<< /Type /Catalog /Pages 2 0 R >>')
  obj('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  obj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`)
  obj(
    `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
    jpeg,
    '\nendstream',
  )
  obj(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`)
  const xref = size
  add(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`)
  for (const o of offsets) add(`${String(o).padStart(10, '0')} 00000 n \n`)
  add(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts, { type: 'application/pdf' })
}
