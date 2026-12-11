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
  // bicubic (Catmull-Rom) sampling: sharper text than bilinear when enlarging
  const wx = new Float32Array(4), wy = new Float32Array(4)
  const cr = (t, wt) => {
    const t2 = t * t, t3 = t2 * t
    wt[0] = -0.5 * t3 + t2 - 0.5 * t
    wt[1] = 1.5 * t3 - 2.5 * t2 + 1
    wt[2] = -1.5 * t3 + 2 * t2 + 0.5 * t
    wt[3] = 0.5 * t3 - 0.5 * t2
  }
  const xs = new Int32Array(4), ys = new Int32Array(4)
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W
      const z = M.g * u + M.h * v + 1
      const fx = clamp((M.a * u + M.b * v + M.c) / z - 0.5, 0, sw - 1.001)
      const fy = clamp((M.d * u + M.e * v + M.f) / z - 0.5, 0, sh - 1.001)
      const x0 = fx | 0, y0 = fy | 0
      cr(fx - x0, wx)
      cr(fy - y0, wy)
      for (let k = 0; k < 4; k++) {
        xs[k] = clamp(x0 - 1 + k, 0, sw - 1) * 4
        ys[k] = clamp(y0 - 1 + k, 0, sh - 1) * sw * 4
      }
      const j = (y * W + x) * 4
      for (let c = 0; c < 3; c++) {
        let acc = 0
        for (let m = 0; m < 4; m++) {
          const row = ys[m] + c
          acc += wy[m] * (wx[0] * sd[row + xs[0]] + wx[1] * sd[row + xs[1]] + wx[2] * sd[row + xs[2]] + wx[3] * sd[row + xs[3]])
        }
        o[j + c] = acc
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

/**
 * Clean a card photo so it prints like a fresh card:
 *  1. Paper flattening: the clean paper colour is estimated everywhere and
 *     divided out. Removes shadows, yellowing, uneven light and colour cast.
 *  2. Mark removal: light grey/dirty marks on plain paper become white. The
 *     card photo and QR code are detected and protected; dark text and coloured
 *     print are never removed.
 *  3. Dust removal: tiny isolated specks far away from any print are erased.
 *  4. Print look: pure black text, vivid colours, light sharpening.
 * Nothing is redrawn: text, numbers, photo and QR stay exactly where they are.
 */
export function enhanceCard(canvas, strength = 1) {
  const g = ctx2d(canvas)
  const { width: w, height: h } = canvas
  const img = g.getImageData(0, 0, w, h)
  const d = img.data
  const src = Uint8ClampedArray.from(d)
  const N = w * h
  const L = (r, gg, b) => 0.299 * r + 0.587 * gg + 0.114 * b

  // --- 1. paper colour estimate (normalized convolution over paper-like pixels)
  const hist = new Uint32Array(256)
  for (let i = 0; i < N; i++) {
    const j = i * 4
    const mx = Math.max(d[j], d[j + 1], d[j + 2]), mn = Math.min(d[j], d[j + 1], d[j + 2])
    if (mx - mn < 40) hist[L(d[j], d[j + 1], d[j + 2]) | 0]++
  }
  let tot = 0
  for (let i = 0; i < 256; i++) tot += hist[i]
  let acc = 0, paperL = 220
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= tot * 0.85) { paperL = i; break } }

  const S = 4 // work on 1/4 resolution blocks for the smooth paper map
  const lw = Math.ceil(w / S), lh = Math.ceil(h / S), LN = lw * lh
  const mS = new Float32Array(LN), rS = new Float32Array(LN), gS = new Float32Array(LN), bS = new Float32Array(LN)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4
      const r = d[j], gg = d[j + 1], b = d[j + 2]
      const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b)
      if (mx - mn > 45 || L(r, gg, b) < paperL * 0.72) continue
      const k = ((y / S) | 0) * lw + ((x / S) | 0)
      mS[k]++; rS[k] += r; gS[k] += gg; bS[k] += b
    }
  }
  const paperMap = (rad) => {
    const m = gaussBlur(mS, lw, lh, rad)
    return [m, gaussBlur(rS, lw, lh, rad), gaussBlur(gS, lw, lh, rad), gaussBlur(bS, lw, lh, rad)]
  }
  const near = paperMap(Math.max(4, (0.12 * DPI) / S))
  const far = paperMap(Math.max(8, (0.4 * DPI) / S)) // fills in under the photo / QR
  const fallback = [paperL, paperL, paperL]
  const BL = [new Float32Array(LN), new Float32Array(LN), new Float32Array(LN)]
  for (let k = 0; k < LN; k++) {
    const wn = clamp(near[0][k] / 2, 0, 1) // enough paper nearby?
    for (let c = 0; c < 3; c++) {
      const fv = far[0][k] > 0.05 ? far[c + 1][k] / far[0][k] : fallback[c]
      const nv = near[0][k] > 0.01 ? near[c + 1][k] / near[0][k] : fv
      BL[c][k] = Math.max(60, nv * wn + fv * (1 - wn))
    }
  }
  // bilinear upsample of the paper map
  const paperAt = (x, y, c) => {
    const fx = clamp((x + 0.5) / S - 0.5, 0, lw - 1.001), fy = clamp((y + 0.5) / S - 0.5, 0, lh - 1.001)
    const x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, k = y0 * lw + x0, P = BL[c]
    return (P[k] * (1 - tx) + P[k + 1] * tx) * (1 - ty) + (P[k + lw] * (1 - tx) + P[k + lw + 1] * tx) * ty
  }

  // flattened image (paper = 1.0)
  const F = new Float32Array(N * 3)
  const nonPaper = new Float32Array(N)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, j = i * 4
      const r = d[j] / paperAt(x, y, 0), gg = d[j + 1] / paperAt(x, y, 1), b = d[j + 2] / paperAt(x, y, 2)
      F[i * 3] = r; F[i * 3 + 1] = gg; F[i * 3 + 2] = b
      const yy = L(r, gg, b), ch = Math.max(r, gg, b) - Math.min(r, gg, b)
      nonPaper[i] = yy < 0.78 || ch > 0.2 ? 1 : 0
    }
  }

  // --- 2. protect pictures (card photo, QR, emblem): areas densely covered with print
  const dens = boxBlur(nonPaper, w, h, Math.round(0.05 * DPI))
  const core = new Float32Array(N)
  for (let i = 0; i < N; i++) core[i] = dens[i] > 0.58 ? 1 : 0
  const grow = boxBlur(core, w, h, Math.round(0.03 * DPI))
  for (let i = 0; i < N; i++) core[i] = grow[i] > 0.02 ? 1 : 0
  fillLargeBoxes(core, w, h, (0.22 * DPI) ** 2) // photo / QR are rectangles: protect them whole
  const protect = gaussBlur(core, w, h, Math.round(0.012 * DPI))

  // black point from the darkest print
  const yh = new Uint32Array(256)
  for (let i = 0; i < N; i++) yh[clamp(L(F[i * 3], F[i * 3 + 1], F[i * 3 + 2]) * 255, 0, 255) | 0]++
  acc = 0
  let bp = 0.1
  for (let i = 0; i < 256; i++) { acc += yh[i]; if (acc >= N * 0.004) { bp = i / 255; break } }
  bp = clamp(bp, 0.02, 0.35)
  const lev = (v) => clamp((v - bp) / (0.97 - bp), 0, 1.2)

  // --- tone: whiten marks, deepen text, vivid colours
  const out = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) {
    const r0 = lev(F[i * 3]), g0 = lev(F[i * 3 + 1]), b0 = lev(F[i * 3 + 2])
    const y0 = L(r0, g0, b0)
    const ch = Math.max(r0, g0, b0) - Math.min(r0, g0, b0)
    // coloured print: keep hue, a little more saturation
    const sat = 1.18
    const cr = y0 + (r0 - y0) * sat, cg = y0 + (g0 - y0) * sat, cb = y0 + (b0 - y0) * sat
    // neutral print / paper: deepen text, turn light marks white
    let yn = Math.pow(clamp(y0, 0, 1), 1.18)
    yn = yn + (1 - yn) * smooth(0.64, 0.9, yn)
    const nw = 1 - smooth(0.09, 0.2, ch) // how neutral (grey) the pixel is
    let R = nw * yn + (1 - nw) * cr, G = nw * yn + (1 - nw) * cg, B = nw * yn + (1 - nw) * cb
    // pictures: only flattened + levels, nothing whitened or neutralised
    const p = protect[i]
    R = R * (1 - p) + r0 * p
    G = G * (1 - p) + g0 * p
    B = B * (1 - p) + b0 * p
    out[i * 3] = R; out[i * 3 + 1] = G; out[i * 3 + 2] = B
  }

  // --- 3. dust: small isolated dark specks far from any print
  removeSpecks(out, w, h, protect)

  // --- 4. light sharpening (text crisper), less on the photo
  const Y = new Float32Array(N)
  for (let i = 0; i < N; i++) Y[i] = L(out[i * 3], out[i * 3 + 1], out[i * 3 + 2])
  const Yb = gaussBlur(Y, w, h, 1.4)
  for (let i = 0; i < N; i++) {
    const amt = 0.6 - 0.35 * protect[i]
    const dY = (Y[i] - Yb[i]) * amt
    const j = i * 4
    for (let c = 0; c < 3; c++) {
      const v = clamp(out[i * 3 + c] + dY, 0, 1) * 255
      d[j + c] = src[j + c] + (v - src[j + c]) * strength
    }
  }
  g.putImageData(img, 0, 0)
  return canvas
}

const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Fill the bounding box of every connected region larger than minArea. In place. */
function fillLargeBoxes(mask, w, h, minArea) {
  const N = w * h
  const seen = new Uint8Array(N)
  const stack = new Int32Array(N)
  const boxes = []
  for (let i = 0; i < N; i++) {
    if (!mask[i] || seen[i]) continue
    let sp = 0, size = 0, x0 = w, y0 = h, x1 = 0, y1 = 0
    stack[sp++] = i
    seen[i] = 1
    while (sp) {
      const k = stack[--sp]
      size++
      const x = k % w, y = (k / w) | 0
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      if (x > 0 && mask[k - 1] && !seen[k - 1]) { seen[k - 1] = 1; stack[sp++] = k - 1 }
      if (x < w - 1 && mask[k + 1] && !seen[k + 1]) { seen[k + 1] = 1; stack[sp++] = k + 1 }
      if (k >= w && mask[k - w] && !seen[k - w]) { seen[k - w] = 1; stack[sp++] = k - w }
      if (k + w < N && mask[k + w] && !seen[k + w]) { seen[k + w] = 1; stack[sp++] = k + w }
    }
    // only compact blobs (pictures), not long text lines or the coloured bands
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1
    if (size >= minArea && Math.max(bw, bh) < 3 * Math.min(bw, bh)) boxes.push([x0, y0, x1, y1])
  }
  for (const [x0, y0, x1, y1] of boxes) {
    for (let y = y0; y <= y1; y++) mask.fill(1, y * w + x0, y * w + x1 + 1)
  }
}

/** Erase dust: dark blobs smaller than ~0.3 mm with no other print within ~1 mm. In place. */
function removeSpecks(out, w, h, protect) {
  const N = w * h
  const ink = new Uint8Array(N)
  for (let i = 0; i < N; i++) {
    const y = 0.299 * out[i * 3] + 0.587 * out[i * 3 + 1] + 0.114 * out[i * 3 + 2]
    ink[i] = y < 0.72 && protect[i] < 0.05 ? 1 : 0
  }
  const maxArea = Math.round((0.013 * DPI) ** 2)
  const label = new Int32Array(N).fill(-1)
  const stack = new Int32Array(N)
  const sizes = []
  for (let i = 0; i < N; i++) {
    if (!ink[i] || label[i] >= 0) continue
    const lab = sizes.length
    let sp = 0, size = 0
    stack[sp++] = i
    label[i] = lab
    while (sp) {
      const k = stack[--sp]
      size++
      const x = k % w
      if (x > 0 && ink[k - 1] && label[k - 1] < 0) { label[k - 1] = lab; stack[sp++] = k - 1 }
      if (x < w - 1 && ink[k + 1] && label[k + 1] < 0) { label[k + 1] = lab; stack[sp++] = k + 1 }
      if (k >= w && ink[k - w] && label[k - w] < 0) { label[k - w] = lab; stack[sp++] = k - w }
      if (k + w < N && ink[k + w] && label[k + w] < 0) { label[k + w] = lab; stack[sp++] = k + w }
    }
    sizes.push(size)
  }
  // "print nearby" map: every non-tiny ink blob (and pictures), spread by ~1 mm
  const big = new Float32Array(N)
  for (let i = 0; i < N; i++) big[i] = (label[i] >= 0 && sizes[label[i]] > maxArea) || protect[i] > 0.05 ? 1 : 0
  const nearPrint = boxBlur(big, w, h, Math.round(0.045 * DPI))
  const keep = new Uint8Array(sizes.length)
  for (let i = 0; i < N; i++) if (label[i] >= 0 && nearPrint[i] > 0) keep[label[i]] = 1
  const erase = new Float32Array(N)
  let any = false
  for (let i = 0; i < N; i++) {
    const l = label[i]
    if (l >= 0 && sizes[l] <= maxArea && !keep[l]) { erase[i] = 1; any = true }
  }
  if (!any) return
  const halo = boxBlur(erase, w, h, 2) // include the speck's soft edge
  for (let i = 0; i < N; i++) {
    if (halo[i] <= 0) continue
    const y = 0.299 * out[i * 3] + 0.587 * out[i * 3 + 1] + 0.114 * out[i * 3 + 2]
    if (erase[i] || y > 0.6) out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = 1
  }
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
