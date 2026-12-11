// Small, dependency-free image helpers working on canvas pixel data.

export const DPI = 600 // print resolution: crisp prints and sharp on-screen previews

export function makeCanvas(w, h) {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

export function ctx2d(canvas) {
  return canvas.getContext('2d', { willReadFrequently: true })
}

/** Load a File into a canvas (EXIF orientation applied), capping the longest side. */
export async function fileToCanvas(file, maxSide = 2600) {
  let bmp
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    bmp = await new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('Could not read this image'))
      img.src = URL.createObjectURL(file)
    })
  }
  const w = bmp.width
  const h = bmp.height
  const s = Math.min(1, maxSide / Math.max(w, h))
  const c = makeCanvas(w * s, h * s)
  const g = ctx2d(c)
  g.imageSmoothingQuality = 'high'
  g.drawImage(bmp, 0, 0, c.width, c.height)
  if (bmp.close) bmp.close()
  return c
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Separable box blur on a float map (in place result returned as new array). */
export function boxBlur(src, w, h, r) {
  if (r < 1) return Float32Array.from(src)
  const tmp = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  const win = 2 * r + 1
  for (let y = 0; y < h; y++) {
    const row = y * w
    let acc = 0
    for (let i = -r; i <= r; i++) acc += src[row + clamp(i, 0, w - 1)]
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / win
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)]
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0
    for (let i = -r; i <= r; i++) acc += tmp[clamp(i, 0, h - 1) * w + x]
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / win
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]
    }
  }
  return out
}

/** Approximate gaussian: three box blurs. */
export function gaussBlur(src, w, h, r) {
  const rr = Math.max(1, Math.round(r / 1.7))
  return boxBlur(boxBlur(boxBlur(src, w, h, rr), w, h, rr), w, h, rr)
}

/**
 * Fast colour guided filter (He et al.). Refines a rough mask `p` so its edges
 * follow the real edges of the photo (hair, ears, shoulders), giving a smooth,
 * natural cut-out instead of a blocky one. `rgba` is the guide image.
 * r = radius in full-resolution pixels, eps = edge sensitivity, s = subsampling.
 */
export function guidedFilter(rgba, w, h, p, r, eps, s = 2) {
  const sw = Math.ceil(w / s), sh = Math.ceil(h / s), n = sw * sh
  const Ir = new Float32Array(n), Ig = new Float32Array(n), Ib = new Float32Array(n)
  const Pp = new Float32Array(n), cnt = new Float32Array(n)
  for (let y = 0; y < h; y++) {
    const yy = ((y / s) | 0) * sw
    for (let x = 0; x < w; x++) {
      const k = yy + ((x / s) | 0)
      const i = y * w + x
      Ir[k] += rgba[i * 4] / 255
      Ig[k] += rgba[i * 4 + 1] / 255
      Ib[k] += rgba[i * 4 + 2] / 255
      Pp[k] += p[i]
      cnt[k]++
    }
  }
  for (let k = 0; k < n; k++) { const c = cnt[k]; Ir[k] /= c; Ig[k] /= c; Ib[k] /= c; Pp[k] /= c }
  const rr = Math.max(1, Math.round(r / s))
  const box = (a) => boxBlur(a, sw, sh, rr)
  const prod = (a, b) => { const o = new Float32Array(n); for (let k = 0; k < n; k++) o[k] = a[k] * b[k]; return o }
  const mR = box(Ir), mG = box(Ig), mB = box(Ib), mP = box(Pp)
  const mRR = box(prod(Ir, Ir)), mRG = box(prod(Ir, Ig)), mRB = box(prod(Ir, Ib))
  const mGG = box(prod(Ig, Ig)), mGB = box(prod(Ig, Ib)), mBB = box(prod(Ib, Ib))
  const mRP = box(prod(Ir, Pp)), mGP = box(prod(Ig, Pp)), mBP = box(prod(Ib, Pp))
  const aR = new Float32Array(n), aG = new Float32Array(n), aB = new Float32Array(n), bb = new Float32Array(n)
  for (let k = 0; k < n; k++) {
    const vrr = mRR[k] - mR[k] * mR[k] + eps, vrg = mRG[k] - mR[k] * mG[k], vrb = mRB[k] - mR[k] * mB[k]
    const vgg = mGG[k] - mG[k] * mG[k] + eps, vgb = mGB[k] - mG[k] * mB[k], vbb = mBB[k] - mB[k] * mB[k] + eps
    const cR = mRP[k] - mR[k] * mP[k], cG = mGP[k] - mG[k] * mP[k], cB = mBP[k] - mB[k] * mP[k]
    // inverse of the symmetric 3x3 matrix
    const i00 = vgg * vbb - vgb * vgb, i01 = vrb * vgb - vrg * vbb, i02 = vrg * vgb - vrb * vgg
    const i11 = vrr * vbb - vrb * vrb, i12 = vrb * vrg - vrr * vgb, i22 = vrr * vgg - vrg * vrg
    const det = vrr * i00 + vrg * i01 + vrb * i02
    const ar = (i00 * cR + i01 * cG + i02 * cB) / det
    const ag = (i01 * cR + i11 * cG + i12 * cB) / det
    const ab = (i02 * cR + i12 * cG + i22 * cB) / det
    aR[k] = ar; aG[k] = ag; aB[k] = ab
    bb[k] = mP[k] - ar * mR[k] - ag * mG[k] - ab * mB[k]
  }
  const maR = box(aR), maG = box(aG), maB = box(aB), mb = box(bb)
  // bilinear upsample of the coefficients, then q = a·I + b at full resolution
  const q = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / s - 0.5))
    const y0 = fy | 0, y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / s - 0.5))
      const x0 = fx | 0, x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0
      const k00 = y0 * sw + x0, k01 = y0 * sw + x1, k10 = y1 * sw + x0, k11 = y1 * sw + x1
      const w00 = (1 - tx) * (1 - ty), w01 = tx * (1 - ty), w10 = (1 - tx) * ty, w11 = tx * ty
      const lerp = (m) => m[k00] * w00 + m[k01] * w01 + m[k10] * w10 + m[k11] * w11
      const i = y * w + x
      q[i] = lerp(maR) * (rgba[i * 4] / 255) + lerp(maG) * (rgba[i * 4 + 1] / 255) + lerp(maB) * (rgba[i * 4 + 2] / 255) + lerp(mb)
    }
  }
  return q
}

/**
 * Foreground colour estimation ("blur fusion", Forte & Pitié 2021).
 * At semi-transparent edges (hair, shoulders) a pixel is a mix of the person and
 * the old background. This recovers the person's own colour there, so placing it
 * on the new background leaves no green/white fringe. Returns RGBA bytes.
 */
export function estimateForeground(rgba, alpha, w, h) {
  // Large images: work at half resolution (≈4x less memory, safe on phones);
  // edge colours vary smoothly, so upscaling them loses nothing visible.
  if (w * h > 900000) {
    const sw = Math.ceil(w / 2), sh = Math.ceil(h / 2), n = sw * sh
    const sr = new Uint8ClampedArray(n * 4), sa = new Float32Array(n), cnt = new Float32Array(n)
    const acc = new Float32Array(n * 3)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = (y >> 1) * sw + (x >> 1), i = y * w + x
      acc[k * 3] += rgba[i * 4]; acc[k * 3 + 1] += rgba[i * 4 + 1]; acc[k * 3 + 2] += rgba[i * 4 + 2]
      sa[k] += alpha[i]; cnt[k]++
    }
    for (let k = 0; k < n; k++) {
      const c = cnt[k]
      sr[k * 4] = acc[k * 3] / c; sr[k * 4 + 1] = acc[k * 3 + 1] / c; sr[k * 4 + 2] = acc[k * 3 + 2] / c; sr[k * 4 + 3] = 255
      sa[k] /= c
    }
    const fs = estimateForeground(sr, sa, sw, sh)
    const out = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) {
      const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / 2 - 0.5)), y0 = fy | 0, y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0
      for (let x = 0; x < w; x++) {
        const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / 2 - 0.5)), x0 = fx | 0, x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0
        const j = (y * w + x) * 4
        for (let c = 0; c < 3; c++) {
          const a = fs[(y0 * sw + x0) * 4 + c] * (1 - tx) + fs[(y0 * sw + x1) * 4 + c] * tx
          const b = fs[(y1 * sw + x0) * 4 + c] * (1 - tx) + fs[(y1 * sw + x1) * 4 + c] * tx
          out[j + c] = a * (1 - ty) + b * ty
        }
        out[j + 3] = 255
      }
    }
    return out
  }
  const N = w * h
  const I = [0, 1, 2].map((c) => {
    const a = new Float32Array(N)
    for (let i = 0; i < N; i++) a[i] = rgba[i * 4 + c] / 255
    return a
  })
  const oneMinus = new Float32Array(N)
  for (let i = 0; i < N; i++) oneMinus[i] = 1 - alpha[i]
  let F = I.map((a) => Float32Array.from(a))
  let B = I.map((a) => Float32Array.from(a))
  const big = Math.max(8, Math.round(Math.max(w, h) * 0.06))
  for (const r of [big, Math.max(3, Math.round(big / 15))]) {
    const bA = boxBlur(alpha, w, h, r)
    const b1A = boxBlur(oneMinus, w, h, r)
    const nF = [], nB = []
    for (let c = 0; c < 3; c++) {
      const fa = new Float32Array(N), ba = new Float32Array(N)
      for (let i = 0; i < N; i++) { fa[i] = F[c][i] * alpha[i]; ba[i] = B[c][i] * oneMinus[i] }
      const bFA = boxBlur(fa, w, h, r)
      const bBA = boxBlur(ba, w, h, r)
      const f = new Float32Array(N), b = new Float32Array(N)
      for (let i = 0; i < N; i++) {
        const fh = bFA[i] / (bA[i] + 1e-5)
        const bh = bBA[i] / (b1A[i] + 1e-5)
        const a = alpha[i]
        const v = fh + a * (I[c][i] - a * fh - (1 - a) * bh)
        f[i] = v < 0 ? 0 : v > 1 ? 1 : v
        b[i] = bh
      }
      nF.push(f)
      nB.push(b)
    }
    F = nF
    B = nB
  }
  const out = new Uint8ClampedArray(N * 4)
  for (let i = 0; i < N; i++) {
    out[i * 4] = F[0][i] * 255
    out[i * 4 + 1] = F[1][i] * 255
    out[i * 4 + 2] = F[2][i] * 255
    out[i * 4 + 3] = 255
  }
  return out
}

/** Draw polygons into a float mask (0..1) via an offscreen canvas. */
export function polygonMask(w, h, draw) {
  const c = makeCanvas(w, h)
  const g = ctx2d(c)
  g.fillStyle = '#fff'
  g.strokeStyle = '#fff'
  g.lineJoin = 'round'
  draw(g)
  const d = g.getImageData(0, 0, w, h).data
  const m = new Float32Array(w * h)
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] / 255
  return m
}

export function pathFrom(g, pts) {
  g.beginPath()
  pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)))
  g.closePath()
}

/**
 * Edge-preserving smoothing (bilateral filter) applied only where mask > 0.
 * Small skin variations (pimples, blotches) are averaged out while strong
 * edges (eyes, lips, moles, bindi, hairline) are preserved because their
 * colour difference is much larger than sigmaR.
 */
export function bilateralMasked(data, w, h, mask, radius, sigmaR, strength) {
  const out = new Uint8ClampedArray(data)
  const sigmaS = radius / 2
  const spatial = []
  for (let dy = -radius; dy <= radius; dy++)
    for (let dx = -radius; dx <= radius; dx++) {
      const d2 = dx * dx + dy * dy
      if (d2 <= radius * radius) spatial.push(dx, dy, Math.exp(-d2 / (2 * sigmaS * sigmaS)))
    }
  const rangeLut = new Float32Array(3 * 256 * 256 + 1)
  const inv = 1 / (2 * sigmaR * sigmaR)
  for (let i = 0; i < rangeLut.length; i++) rangeLut[i] = Math.exp(-(i / 3) * inv)

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const mi = y * w + x
      const m = mask[mi] * strength
      if (m < 0.01) continue
      const i = mi * 4
      const r0 = data[i], g0 = data[i + 1], b0 = data[i + 2]
      let sr = 0, sg = 0, sb = 0, sw = 0
      for (let k = 0; k < spatial.length; k += 3) {
        const xx = x + spatial[k]
        const yy = y + spatial[k + 1]
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const j = (yy * w + xx) * 4
        const r = data[j], g = data[j + 1], b = data[j + 2]
        const dr = r - r0, dg = g - g0, db = b - b0
        const wgt = spatial[k + 2] * rangeLut[dr * dr + dg * dg + db * db]
        sr += r * wgt
        sg += g * wgt
        sb += b * wgt
        sw += wgt
      }
      out[i] = r0 + (sr / sw - r0) * m
      out[i + 1] = g0 + (sg / sw - g0) * m
      out[i + 2] = b0 + (sb / sw - b0) * m
    }
  }
  return out
}

/** Mild unsharp mask on a canvas (in place). */
export function sharpen(canvas, amount = 0.35, radius = 1) {
  const g = ctx2d(canvas)
  const { width: w, height: h } = canvas
  const img = g.getImageData(0, 0, w, h)
  const d = img.data
  for (let c = 0; c < 3; c++) {
    const ch = new Float32Array(w * h)
    for (let i = 0; i < ch.length; i++) ch[i] = d[i * 4 + c]
    const bl = gaussBlur(ch, w, h, radius * 1.7)
    for (let i = 0; i < ch.length; i++) d[i * 4 + c] = ch[i] + (ch[i] - bl[i]) * amount
  }
  g.putImageData(img, 0, 0)
  return canvas
}

export const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b

/** Encode a canvas as JPEG and stamp the print resolution (DPI) in the header. */
export async function canvasToJpeg(canvas, quality = 0.95, dpi = DPI) {
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality))
  const buf = new Uint8Array(await blob.arrayBuffer())
  // JFIF APP0: FF D8 FF E0 len(2) 'JFIF\0' ver(2) units(1) Xdens(2) Ydens(2)
  if (buf[2] === 0xff && buf[3] === 0xe0 && buf[6] === 0x4a && buf[7] === 0x46 && buf[8] === 0x49 && buf[9] === 0x46) {
    buf[13] = 1
    buf[14] = dpi >> 8
    buf[15] = dpi & 255
    buf[16] = dpi >> 8
    buf[17] = dpi & 255
  }
  return new Blob([buf], { type: 'image/jpeg' })
}
