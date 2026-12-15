// "Clean paper" for photos of documents: the grey, shadowy, yellowish paper
// becomes white like a scan, text gets darker. Pictures and stamps keep their look.
import { makeCanvas, ctx2d, clamp, smoothstep, gaussBlur } from './imageOps'

/** Running max (sign 1) or min (sign -1) over a (2r+1) square. */
function extreme(src, w, h, r, sign) {
  const pass = (a, n, lines, step, lineStep) => {
    const out = new Float32Array(a.length)
    for (let l = 0; l < lines; l++) for (let i = 0; i < n; i++) {
      let m = -Infinity
      for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) m = Math.max(m, sign * a[l * lineStep + k * step])
      out[l * lineStep + i * step] = sign * m
    }
    return out
  }
  return pass(pass(src, w, h, 1, w), h, w, w, 1)
}

export function cleanDocument(canvas) {
  const w = canvas.width, h = canvas.height
  const out = makeCanvas(w, h)
  const g = ctx2d(out)
  g.drawImage(canvas, 0, 0)
  const img = g.getImageData(0, 0, w, h)
  const d = img.data
  const lum = (j) => 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]

  // 1. brightest colour in every small block = paper colour there
  const S = Math.max(4, Math.round(Math.max(w, h) / 200))
  const bw = Math.ceil(w / S), bh = Math.ceil(h / S), BN = bw * bh
  const C = [new Float32Array(BN), new Float32Array(BN), new Float32Array(BN)]
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const x1 = Math.min(w, (bx + 1) * S), y1 = Math.min(h, (by + 1) * S)
    let mx = 0
    for (let y = by * S; y < y1; y++) for (let x = bx * S; x < x1; x++) mx = Math.max(mx, lum((y * w + x) * 4))
    let n = 0, r = 0, gg = 0, b = 0
    for (let y = by * S; y < y1; y++) for (let x = bx * S; x < x1; x++) {
      const j = (y * w + x) * 4
      if (lum(j) >= mx * 0.9) { n++; r += d[j]; gg += d[j + 1]; b += d[j + 2] }
    }
    const k = by * bw + bx
    C[0][k] = r / n; C[1][k] = gg / n; C[2][k] = b / n
  }
  // close over text strokes
  const P = C.map((c) => extreme(extreme(c, bw, bh, 3, 1), bw, bh, 3, -1))

  // 2. blocks much darker or more colourful than the paper around them are
  //    pictures / stamps / coloured print: take the paper colour from outside them
  const wide = P.map((c) => gaussBlur(extreme(c, bw, bh, 18, 1), bw, bh, 14))
  const ok = new Float32Array(BN)
  for (let k = 0; k < BN; k++) {
    const q = [0, 1, 2].map((c) => P[c][k] / Math.max(1, wide[c][k]))
    ok[k] = Math.min(...q) > 0.5 && Math.max(...q) / Math.min(...q) < 1.22 ? 1 : 0
  }
  const solid = extreme(ok, bw, bh, 1, -1)
  const near = gaussBlur(solid, bw, bh, 3), far = gaussBlur(solid, bw, bh, 16)
  const paper = P.map((c, ci) => {
    const m = new Float32Array(BN)
    for (let k = 0; k < BN; k++) m[k] = c[k] * solid[k]
    const a = gaussBlur(m, bw, bh, 3), b = gaussBlur(m, bw, bh, 16)
    for (let k = 0; k < BN; k++) {
      const t = clamp(near[k] * 2, 0, 1)
      const fb = far[k] > 0.02 ? b[k] / far[k] : wide[ci][k]
      m[k] = Math.max(40, (near[k] > 0.01 ? a[k] / near[k] : fb) * t + fb * (1 - t))
    }
    return m
  })
  const picture = gaussBlur(ok.map((v) => 1 - v), bw, bh, 2)

  // 3. divide the paper out, whiten what is left of it, deepen the text
  for (let y = 0; y < h; y++) {
    const fy = clamp((y + 0.5) / S - 0.5, 0, bh - 1), y0 = Math.min(fy | 0, Math.max(0, bh - 2)), ty = fy - y0
    const dn = bh > 1 ? bw : 0
    for (let x = 0; x < w; x++) {
      const fx = clamp((x + 0.5) / S - 0.5, 0, bw - 1), x0 = Math.min(fx | 0, Math.max(0, bw - 2)), tx = fx - x0
      const k = y0 * bw + x0, rt = bw > 1 ? 1 : 0, j = (y * w + x) * 4
      const at = (M) => (M[k] * (1 - tx) + M[k + rt] * tx) * (1 - ty) + (M[k + dn] * (1 - tx) + M[k + dn + rt] * tx) * ty
      const r = d[j] / at(paper[0]), gg = d[j + 1] / at(paper[1]), b = d[j + 2] / at(paper[2])
      const Y = 0.299 * r + 0.587 * gg + 0.114 * b
      const grey = 1 - smoothstep(0.1, 0.24, Math.max(r, gg, b) - Math.min(r, gg, b))
      const pic = clamp(at(picture) * 1.5, 0, 1)
      let t = clamp((Y - 0.12) / 0.83, 0, 1) ** 1.15
      t += (1 - t) * smoothstep(0.68, 0.88, t)
      const a = grey * (1 - pic) // plain paper and black text only
      const keep = (v) => clamp((v - 0.04 * (1 - pic)) / (0.97 - 0.04 * (1 - pic)), 0, 1)
      d[j] = 255 * (keep(r) * (1 - a) + t * a)
      d[j + 1] = 255 * (keep(gg) * (1 - a) + t * a)
      d[j + 2] = 255 * (keep(b) * (1 - a) + t * a)
    }
  }
  g.putImageData(img, 0, 0)
  return out
}
