// Finds the 4 corners of an ID card in a photo.
// Straight edges are detected first (Hough transform); every sensible
// combination of 4 edges is then scored by how much it looks like a card:
// brighter inside than outside, and the known ID card shape (3.375 x 2.125 in).
// Pure number crunching on RGBA pixels, no DOM.

const ASPECT = 3.375 / 2.125
const DEG = Math.PI / 180

function blur3(src, w, h, times) {
  let a = src
  for (let t = 0; t < times; t++) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      tmp[i] = (a[x ? i - 1 : i] + 2 * a[i] + a[x < w - 1 ? i + 1 : i]) / 4
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      out[i] = (tmp[y ? i - w : i] + 2 * tmp[i] + tmp[y < h - 1 ? i + w : i]) / 4
    }
    a = out
  }
  return a
}

/** "Paper-ness" (bright and colourless) and edge strength/direction of a picture. */
function features(d, w, h, blurs) {
  const N = w * h
  const ch = [new Float32Array(N), new Float32Array(N), new Float32Array(N)]
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) ch[c][i] = d[i * 4 + c]
  const B = ch.map((c) => blur3(c, w, h, blurs))
  const paper = new Float32Array(N), mag = new Float32Array(N), ang = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const r = B[0][i], g = B[1][i], b = B[2][i]
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
    paper[i] = Math.max(0, mx - (mx - mn) * 1.2)
  }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x
    for (const P of [B[0], B[1], B[2], paper]) {
      const gx = P[i + 1] - P[i - 1], gy = P[i + w] - P[i - w]
      const m = Math.hypot(gx, gy)
      if (m > mag[i]) { mag[i] = m; ang[i] = Math.atan2(gy, gx) }
    }
  }
  return { w, h, paper, mag, ang }
}

/** Strongest straight lines: x*cos(t) + y*sin(t) = rho, t in [0, pi). */
function houghLines(f, max) {
  const { w, h, mag, ang } = f
  const R = Math.ceil(Math.hypot(w, h)), NR = 2 * R + 1
  const acc = new Float32Array(180 * NR)
  const cos = [], sin = []
  for (let t = 0; t < 180; t++) { cos.push(Math.cos(t * DEG)); sin.push(Math.sin(t * DEG)) }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x
    if (mag[i] < 5) continue
    const v = Math.min(mag[i], 30)
    const t0 = Math.round(ang[i] / DEG)
    for (let k = -4; k <= 4; k++) {
      const t = (((t0 + k) % 180) + 180) % 180
      acc[t * NR + Math.round(x * cos[t] + y * sin[t]) + R] += v
    }
  }
  const lines = []
  const peaks = []
  for (let t = 0; t < 180; t++) for (let r = 1; r < NR - 1; r++) {
    const v = acc[t * NR + r]
    if (v > 300 && v >= acc[t * NR + r - 1] && v >= acc[t * NR + r + 1]) peaks.push([v, t, r - R])
  }
  peaks.sort((a, b) => b[0] - a[0])
  // keep clearly different lines only (compared where they cross the picture centre)
  const cx = w / 2, cy = h / 2
  for (const [v, t, rho] of peaks) {
    const dist = rho - cx * cos[t] - cy * sin[t]
    let dup = false
    for (const l of lines) {
      let dt = Math.abs(l.t - t), s = 1
      if (dt > 90) { dt = 180 - dt; s = -1 }
      if (dt <= 5 && Math.abs(l.dist - s * dist) < 5) { dup = true; break }
    }
    if (!dup) lines.push({ v, t, rho, dist, c: cos[t], s: sin[t] })
    if (lines.length >= max) break
  }
  return lines
}

const cross = (a, b) => {
  const det = a.c * b.s - a.s * b.c
  if (Math.abs(det) < 0.2) return null
  return { x: (a.rho * b.s - b.rho * a.s) / det, y: (b.rho * a.c - a.rho * b.c) / det }
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

/** How well one side of a quad (a->b, card on the side of `mid`) matches the picture: 0..1 */
function sideScore(f, a, b, mid) {
  const { w, h, paper, mag } = f
  const len = dist(a, b)
  let nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len
  if ((mid.x - a.x) * nx + (mid.y - a.y) * ny < 0) { nx = -nx; ny = -ny }
  const at = (P, x, y) => {
    const xi = Math.round(x), yi = Math.round(y)
    return xi < 0 || yi < 0 || xi >= w || yi >= h ? -1 : P[yi * w + xi]
  }
  let step = 0, edge = 0, n = 0, same = 0, ink = 0, beyond = 0
  const K = 36
  for (let k = 0; k < K; k++) {
    const t = (k + 1.5) / (K + 2), x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t
    const inn = at(paper, x + nx * 4, y + ny * 4), out = at(paper, x - nx * 4, y - ny * 4)
    if (inn < 0 || out < 0) continue
    n++
    step += Math.max(-0.5, Math.min(1, (inn - out) / 22))
    let m = 0
    for (let q = -2; q <= 2; q++) m = Math.max(m, at(mag, x + nx * q, y + ny * q))
    edge += Math.min(1, m / 14)
    // what is further outside: the same paper with more print on it?
    for (let o = 8; o <= 26; o += 2) {
      const p = at(paper, x - nx * o, y - ny * o)
      if (p < 0) break
      beyond++
      if (Math.abs(p - inn) < 25) same++
      if (at(mag, x - nx * o, y - ny * o) > 16) ink++
    }
  }
  if (!n) return 0.1
  const seen = n / K
  // a line inside the card (red line, photo edge) is not the card's edge
  const inside = beyond ? Math.min(1, (same / beyond) * 1.5) * Math.min(1, ink / beyond / 0.12) : 0
  return (Math.max(0, step / n) * 0.65 + (edge / n) * 0.35) * (1 - 0.6 * inside) * seen + 0.1 * (1 - seen)
}

/** How much a quad looks like a card: 0 (no) .. 1 */
function quadScore(f, q) {
  const { w, h } = f
  if (q.some((p) => p.x < -0.04 * w || p.y < -0.04 * h || p.x > 1.04 * w || p.y > 1.04 * h)) return 0
  const s = [dist(q[0], q[1]), dist(q[1], q[2]), dist(q[2], q[3]), dist(q[3], q[0])]
  const u = (s[0] + s[2]) / 2, v = (s[1] + s[3]) / 2
  if (Math.min(...s) < 0.1 * Math.min(w, h)) return 0
  if (Math.abs(s[0] - s[2]) > 0.4 * u || Math.abs(s[1] - s[3]) > 0.4 * v) return 0
  const area = (u * v) / (w * h)
  if (area < 0.06) return 0
  const shape = Math.exp(-((Math.log(Math.max(u, v) / Math.min(u, v) / ASPECT) / 0.13) ** 2))
  if (shape < 0.05) return 0
  const mid = { x: (q[0].x + q[2].x) / 2, y: (q[0].y + q[2].y) / 2 }
  const e = q.map((p, i) => sideScore(f, p, q[(i + 1) % 4], mid))
  const mean = (e[0] + e[1] + e[2] + e[3]) / 4
  return (mean * 0.75 + Math.min(...e) * 0.25) * (0.35 + 0.65 * shape) * (0.8 + 0.2 * Math.min(1, area / 0.35))
}

/** Try moving and slightly tilting each side; finds faint edges the line search missed. */
function nudge(f, cand) {
  let { quad, score } = cand
  for (const step of [5, 1.5]) for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4, a = quad[i], b = quad[j]
    // corners slide along the neighbouring sides
    const pa = quad[(i + 3) % 4], pb = quad[(i + 2) % 4]
    const la = dist(a, pa), lb = dist(b, pb)
    for (let k = -4; k <= 4; k++) for (let m = -1; m <= 1; m++) {
      if (!k && !m) continue
      const oa = (k + m * 0.5) * step, ob = (k - m * 0.5) * step
      const q = [...quad]
      q[i] = { x: a.x + ((a.x - pa.x) / la) * oa, y: a.y + ((a.y - pa.y) / la) * oa }
      q[j] = { x: b.x + ((b.x - pb.x) / lb) * ob, y: b.y + ((b.y - pb.y) / lb) * ob }
      const s = quadScore(f, q)
      if (s > score) { score = s; quad = q }
    }
  }
  return { quad, score }
}

/** Corners in reading order for a landscape card: TL, TR, BR, BL. */
function orderCorners(q) {
  const c = { x: (q[0].x + q[1].x + q[2].x + q[3].x) / 4, y: (q[0].y + q[1].y + q[2].y + q[3].y) / 4 }
  const s = [...q].sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x))
  let k = 0
  for (let i = 1; i < 4; i++) if (s[i].x + s[i].y < s[k].x + s[k].y) k = i
  let o = [0, 1, 2, 3].map((i) => s[(k + i) % 4])
  // card photographed sideways: make the long side the top
  if (dist(o[0], o[1]) + dist(o[2], o[3]) < dist(o[1], o[2]) + dist(o[3], o[0])) o = [o[3], o[0], o[1], o[2]]
  return o
}

/**
 * @param small RGBA picture, longest side about 480 px
 * @returns {quad, score} in that picture's pixels, or null
 */
export function findCard(d, w, h) {
  const f = features(d, w, h, 2)
  const lines = houghLines(f, 90)
  if (lines.length < 3) return null
  const cands = []
  // try the main directions in the picture as the card's direction
  const dirs = []
  for (const l of lines) {
    const t = l.t % 90
    if (!dirs.some((x) => Math.min(Math.abs(x - t), 90 - Math.abs(x - t)) < 12)) dirs.push(t)
    if (dirs.length >= 4) break
  }
  const angDiff = (a, b) => { const x = Math.abs(a - b) % 180; return Math.min(x, 180 - x) }
  for (const dir of dirs) {
    const A = lines.filter((l) => angDiff(l.t, dir) < 18).slice(0, 20)
    const B = lines.filter((l) => angDiff(l.t, dir + 90) < 18).slice(0, 20)
    const pairs = (g) => {
      const out = []
      for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) out.push([g[i], g[j]])
      return out
    }
    const tryQuad = (a1, a2, b1, b2) => {
      const q = [cross(a1, b1), cross(a1, b2), cross(a2, b2), cross(a2, b1)]
      const score = q.every(Boolean) ? quadScore(f, q) : 0
      if (score > 0.15) cands.push({ score, quad: q })
    }
    const pa = pairs(A), pb = pairs(B)
    for (const [a1, a2] of pa) for (const [b1, b2] of pb) tryQuad(a1, a2, b1, b2)
  }
  // fine-tune the best few different candidates and keep the winner
  cands.sort((a, b) => b.score - a.score)
  const top = []
  for (const c of cands) {
    if (top.length >= 14) break
    if (!top.some((t) => c.quad.every((p) => t.quad.some((o) => dist(o, p) < 8)))) top.push(c)
  }
  let best = null
  for (const c of top) {
    const t = nudge(f, c)
    if (!best || t.score > best.score) best = t
  }
  return best && { score: best.score, quad: orderCorners(best.quad) }
}

/** Move each side onto the exact edge in a larger picture; returns sharper corners. */
export function refineCard(d, w, h, quad, reach) {
  const f = features(d, w, h, 1)
  const mid = { x: (quad[0].x + quad[2].x) / 2, y: (quad[0].y + quad[2].y) / 2 }
  const lines = quad.map((a, i) => {
    const b = quad[(i + 1) % 4]
    const len = dist(a, b)
    let nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len
    if ((mid.x - a.x) * nx + (mid.y - a.y) * ny < 0) { nx = -nx; ny = -ny }
    const pts = []
    for (let k = 0; k < 80; k++) {
      const t = 0.05 + (0.9 * k) / 79, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t
      let bm = 6, bo = null
      for (let o = -reach; o <= reach; o++) {
        const xi = Math.round(x + nx * o), yi = Math.round(y + ny * o)
        if (xi < 1 || yi < 1 || xi >= w - 1 || yi >= h - 1) continue
        const i2 = yi * w + xi
        // only edges that run along this side and get brighter towards the card
        const along = Math.cos(f.ang[i2]) * nx + Math.sin(f.ang[i2]) * ny
        const m = f.mag[i2] * Math.max(0, along - 0.5) * 2 * (1 - (0.4 * Math.abs(o)) / reach)
        if (m > bm) { bm = m; bo = o }
      }
      if (bo !== null) pts.push([t * len, bo])
    }
    // robust straight-line fit: offset = p + q * s
    let fit = [0, 0], bestIn = 0
    for (let i2 = 0; i2 < pts.length; i2 += 2) for (let j = i2 + 10; j < pts.length; j += 3) {
      const q = (pts[j][1] - pts[i2][1]) / (pts[j][0] - pts[i2][0]), p = pts[i2][1] - q * pts[i2][0]
      let n = 0
      for (const [s, o] of pts) if (Math.abs(p + q * s - o) < 1.5) n++
      if (n > bestIn) { bestIn = n; fit = [p, q] }
    }
    if (bestIn < 24) fit = [0, 0] // edge not clear enough: keep the first estimate
    const p0 = { x: a.x + nx * fit[0], y: a.y + ny * fit[0] }
    const o1 = fit[0] + fit[1] * len
    const p1 = { x: b.x + nx * o1, y: b.y + ny * o1 }
    const L = dist(p0, p1), c = -(p1.y - p0.y) / L, s = (p1.x - p0.x) / L
    return { c, s, rho: p0.x * c + p0.y * s }
  })
  const out = quad.map((p, i) => cross(lines[(i + 3) % 4], lines[i]) || p)
  return out.map((p, i) => (dist(p, quad[i]) < reach * 3 ? p : quad[i]))
}
