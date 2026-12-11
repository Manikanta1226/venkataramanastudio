// Aadhaar card setup: straighten the front & back card photos and place them
// one above the other on a 4 x 6 inch sheet at real card size.
import { makeCanvas, ctx2d, clamp, gaussBlur, boxBlur, DPI } from './imageOps'
import { SHEET_W, SHEET_H } from './sheet'

// Standard ID card size (ID-1): 3.375 x 2.125 inch
export const CARD_W = Math.round(3.375 * DPI) // 1013
export const CARD_H = Math.round(2.125 * DPI) // 638

/** Guess the 4 corners of a light card lying on a darker background. Returns [TL, TR, BR, BL]. */
export function detectCardQuad(canvas) {
  const s = Math.min(1, 480 / Math.max(canvas.width, canvas.height))
  const w = Math.max(1, Math.round(canvas.width * s))
  const h = Math.max(1, Math.round(canvas.height * s))
  const small = makeCanvas(w, h)
  const g = ctx2d(small)
  g.drawImage(canvas, 0, 0, w, h)
  const d = g.getImageData(0, 0, w, h).data
  const N = w * h
  // "paper-ness": bright and low saturation
  const v = new Float32Array(N)
  const histo = new Uint32Array(256)
  for (let i = 0; i < N; i++) {
    const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2]
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b)
    const val = clamp(mn - (mx - mn) * 0.5, 0, 255)
    v[i] = val
    histo[val | 0]++
  }
  const vs = gaussBlur(v, w, h, 2)
  const t = otsu(histo, N)
  // stricter than Otsu (card paper is the whitest thing), then an opening to
  // cut thin bright bridges such as plastic-cover edges or reflections
  const th = t + (255 - t) * 0.2
  const raw = new Float32Array(N)
  for (let i = 0; i < N; i++) raw[i] = vs[i] > th ? 1 : 0
  const er = Math.max(2, Math.round(Math.max(w, h) / 80))
  const eroded = boxBlur(raw, w, h, er)
  for (let i = 0; i < N; i++) raw[i] = eroded[i] > 0.97 ? 1 : 0
  const dil = boxBlur(raw, w, h, er)
  const bin = new Uint8Array(N)
  for (let i = 0; i < N; i++) bin[i] = dil[i] > 0.03 && vs[i] > t ? 1 : 0

  // largest connected component
  const label = new Int32Array(N).fill(-1)
  const stack = new Int32Array(N)
  let bestSize = 0, bestLabel = -1, lab = 0
  for (let i = 0; i < N; i++) {
    if (!bin[i] || label[i] >= 0) continue
    let sp = 0, size = 0
    stack[sp++] = i
    label[i] = lab
    while (sp) {
      const k = stack[--sp]
      size++
      const x = k % w
      const nb = [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w]
      for (const j of nb) if (j >= 0 && j < N && bin[j] && label[j] < 0) { label[j] = lab; stack[sp++] = j }
    }
    if (size > bestSize) { bestSize = size; bestLabel = lab }
    lab++
  }
  if (bestSize < N * 0.08) return defaultQuad(canvas)

  let tl = null, tr = null, br = null, bl = null
  let vtl = Infinity, vtr = -Infinity, vbr = -Infinity, vbl = Infinity
  for (let i = 0; i < N; i++) {
    if (label[i] !== bestLabel) continue
    const x = i % w, y = (i / w) | 0
    if (x + y < vtl) { vtl = x + y; tl = { x, y } }
    if (x + y > vbr) { vbr = x + y; br = { x, y } }
    if (x - y > vtr) { vtr = x - y; tr = { x, y } }
    if (x - y < vbl) { vbl = x - y; bl = { x, y } }
  }
  return [tl, tr, br, bl].map((p) => ({ x: (p.x + 0.5) / s, y: (p.y + 0.5) / s }))
}

export function defaultQuad(canvas) {
  const mx = canvas.width * 0.1, my = canvas.height * 0.1
  return [
    { x: mx, y: my },
    { x: canvas.width - mx, y: my },
    { x: canvas.width - mx, y: canvas.height - my },
    { x: mx, y: canvas.height - my },
  ]
}

function otsu(histo, total) {
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * histo[i]
  let sumB = 0, wB = 0, best = 0, th = 128
  for (let i = 0; i < 256; i++) {
    wB += histo[i]
    if (!wB) continue
    const wF = total - wB
    if (!wF) break
    sumB += i * histo[i]
    const mB = sumB / wB, mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > best) { best = between; th = i }
  }
  return th
}

// Homography mapping unit-square corners (0,0),(1,0),(1,1),(0,1) to quad.
function squareToQuad(q) {
  const [p0, p1, p2, p3] = q
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y
  const den = dx1 * dy2 - dx2 * dy1
  const g = (dx3 * dy2 - dx2 * dy3) / den
  const h = (dx1 * dy3 - dx3 * dy1) / den
  return {
    a: p1.x - p0.x + g * p1.x, b: p3.x - p0.x + h * p3.x, c: p0.x,
    d: p1.y - p0.y + g * p1.y, e: p3.y - p0.y + h * p3.y, f: p0.y,
    g, h,
  }
}

/** Perspective-correct the card inside `quad` to a flat CARD_W x CARD_H image. */
export function warpCard(src, quad, outW = CARD_W, outH = CARD_H) {
  const ss = DPI >= 600 ? 1 : 2 // supersample for clean text (not needed at 600 DPI)
  const W = outW * ss, H = outH * ss
  const sd = ctx2d(src).getImageData(0, 0, src.width, src.height).data
  const sw = src.width, sh = src.height
  const M = squareToQuad(quad)
  const big = new ImageData(W, H)
  const o = big.data
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W
      const z = M.g * u + M.h * v + 1
      const fx = clamp((M.a * u + M.b * v + M.c) / z - 0.5, 0, sw - 1.001)
      const fy = clamp((M.d * u + M.e * v + M.f) / z - 0.5, 0, sh - 1.001)
      const x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4
      const j = (y * W + x) * 4
      for (let c = 0; c < 3; c++) {
        const a = sd[i00 + c] * (1 - tx) + sd[i10 + c] * tx
        const b = sd[i01 + c] * (1 - tx) + sd[i11 + c] * tx
        o[j + c] = a * (1 - ty) + b * ty
      }
      o[j + 3] = 255
    }
  }
  const bigC = makeCanvas(W, H)
  ctx2d(bigC).putImageData(big, 0, 0)
  const out = makeCanvas(outW, outH)
  const g = ctx2d(out)
  g.imageSmoothingQuality = 'high'
  g.drawImage(bigC, 0, 0, outW, outH)
  return out
}

/** Clean up a card scan: white paper, crisp dark text, natural colours. */
export function enhanceCard(canvas, strength = 1) {
  const g = ctx2d(canvas)
  const { width: w, height: h } = canvas
  const img = g.getImageData(0, 0, w, h)
  const d = img.data
  const N = w * h
  const lum = new Uint8Array(N)
  const hist = new Uint32Array(256)
  for (let i = 0; i < N; i++) {
    const l = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) | 0
    lum[i] = l
    hist[l]++
  }
  const pct = (p) => {
    let acc = 0
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= N * p) return i }
    return 255
  }
  const lo = pct(0.01)
  const hiL = pct(0.75) // the card is mostly paper: 75th percentile is paper
  // white balance from paper pixels
  let pr = 0, pg = 0, pb = 0, pn = 0
  for (let i = 0; i < N; i++) {
    if (lum[i] >= hiL) { pr += d[i * 4]; pg += d[i * 4 + 1]; pb += d[i * 4 + 2]; pn++ }
  }
  const white = pn ? [pr / pn, pg / pn, pb / pn] : [255, 255, 255]
  for (let i = 0; i < N; i++) {
    const j = i * 4
    for (let c = 0; c < 3; c++) {
      const hi = Math.max(lo + 30, white[c] * 0.97)
      let t = clamp((d[j + c] - lo * 0.8) / (hi - lo * 0.8), 0, 1)
      t = Math.pow(t, 1.1)
      d[j + c] = d[j + c] + (t * 255 - d[j + c]) * strength
    }
  }
  g.putImageData(img, 0, 0)
  return canvas
}

/** Front card on top, back card below, centred on a 4 x 6 inch sheet. */
export function buildAadhaarSheet(front, back) {
  const sheet = makeCanvas(SHEET_W, SHEET_H)
  const g = ctx2d(sheet)
  g.fillStyle = '#fff'
  g.fillRect(0, 0, SHEET_W, SHEET_H)
  const gap = Math.round(0.2 * DPI)
  const x = Math.round((SHEET_W - CARD_W) / 2)
  const y0 = Math.round((SHEET_H - (2 * CARD_H + gap)) / 2)
  const cards = [front, back]
  cards.forEach((c, i) => {
    if (!c) return
    const y = y0 + i * (CARD_H + gap)
    g.drawImage(c, x, y, CARD_W, CARD_H)
    g.strokeStyle = '#bbb'
    g.lineWidth = 2
    g.strokeRect(x - 1, y - 1, CARD_W + 2, CARD_H + 2)
  })
  return sheet
}
