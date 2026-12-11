// Studio-style retouching. Every step only changes light, colour noise or
// sharpness: face shape and features are never moved or redrawn.
import { gaussBlur, smoothstep, clamp } from './imageOps'

const lum = (d, i) => (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255

/**
 * Colour-noise clean-up: smooths only the colour (chroma) channels, never the
 * brightness channel that carries the detail. Removes coloured speckles and
 * JPEG/WhatsApp colour blocks.
 */
export function chromaDenoise(rgba, w, h, r) {
  const N = w * h
  const Y = new Float32Array(N), Cb = new Float32Array(N), Cr = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const R = rgba[i * 4], G = rgba[i * 4 + 1], B = rgba[i * 4 + 2]
    const y = 0.299 * R + 0.587 * G + 0.114 * B
    Y[i] = y
    Cb[i] = B - y
    Cr[i] = R - y
  }
  const cb = gaussBlur(Cb, w, h, r)
  const cr = gaussBlur(Cr, w, h, r)
  const out = new Uint8ClampedArray(rgba.length)
  for (let i = 0; i < N; i++) {
    const y = Y[i]
    const R = y + cr[i]
    const B = y + cb[i]
    const G = (y - 0.299 * R - 0.114 * B) / 0.587
    out[i * 4] = R
    out[i * 4 + 1] = G
    out[i * 4 + 2] = B
    out[i * 4 + 3] = rgba[i * 4 + 3]
  }
  return out
}

/**
 * Even out the light on the face, like a fill light / reflector: the large-scale
 * shading (one side of the face darker) is pulled towards the face average.
 * Small details (pores, eyes, moles) are untouched because only a heavily
 * blurred brightness map is used. In place.
 */
export function evenLighting(rgba, w, h, skinHard, faceWeight, faceW, strength = 0.35) {
  const N = w * h
  const Ym = new Float32Array(N)
  let sum = 0, n = 0
  for (let i = 0; i < N; i++) {
    if (skinHard[i] > 0.5) {
      const y = lum(rgba, i * 4)
      Ym[i] = y
      sum += y
      n++
    }
  }
  if (n < 100) return
  const target = sum / n
  const r = Math.max(4, faceW * 0.12)
  const num = gaussBlur(Ym, w, h, r)
  const den = gaussBlur(skinHard, w, h, r)
  for (let i = 0; i < N; i++) {
    const wgt = faceWeight[i]
    if (wgt < 0.01 || den[i] < 0.02) continue
    const base = num[i] / den[i]
    const gain = clamp(Math.pow(target / Math.max(0.02, base), strength), 0.88, 1.3)
    const k = 1 + (gain - 1) * wgt
    rgba[i * 4] = rgba[i * 4] * k
    rgba[i * 4 + 1] = rgba[i * 4 + 1] * k
    rgba[i * 4 + 2] = rgba[i * 4 + 2] * k
  }
}

/**
 * Reduce oily shine on skin (forehead, nose, cheeks): very bright skin patches
 * are blended towards the surrounding skin tone. Eyes/teeth are not in the skin
 * mask so they keep their highlights. In place.
 */
export function reduceShine(rgba, w, h, skinHard, skinSoft, faceW, amount = 0.4) {
  const N = w * h
  const ys = []
  for (let i = 0; i < N; i += 2) if (skinHard[i] > 0.5) ys.push(lum(rgba, i * 4))
  if (ys.length < 100) return
  ys.sort((a, b) => a - b)
  const p80 = ys[Math.floor(ys.length * 0.8)]
  const p995 = ys[Math.floor(ys.length * 0.995)]
  if (p995 - p80 < 0.04) return // no real shine
  // surrounding non-shiny skin colour
  const m = new Float32Array(N)
  const cR = new Float32Array(N), cG = new Float32Array(N), cB = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    if (skinHard[i] > 0.5 && lum(rgba, i * 4) <= p80) {
      m[i] = 1
      cR[i] = rgba[i * 4]
      cG[i] = rgba[i * 4 + 1]
      cB[i] = rgba[i * 4 + 2]
    }
  }
  const r = Math.max(3, faceW * 0.06)
  const bm = gaussBlur(m, w, h, r)
  const bR = gaussBlur(cR, w, h, r), bG = gaussBlur(cG, w, h, r), bB = gaussBlur(cB, w, h, r)
  for (let i = 0; i < N; i++) {
    const sk = skinSoft[i]
    if (sk < 0.01 || bm[i] < 0.05) continue
    const s = smoothstep(p80, p995, lum(rgba, i * 4)) * sk * amount
    if (s <= 0) continue
    const j = i * 4
    // keep a little of the original brightness so the face does not look flat
    rgba[j] = rgba[j] * (1 - s) + (bR[i] / bm[i]) * 1.07 * s
    rgba[j + 1] = rgba[j + 1] * (1 - s) + (bG[i] / bm[i]) * 1.07 * s
    rgba[j + 2] = rgba[j + 2] * (1 - s) + (bB[i] / bm[i]) * 1.07 * s
  }
}

/**
 * After smoothing, add back the finest skin texture (pores) so skin looks real,
 * not plastic. Blemishes (larger scale) stay softened. In place on `smoothed`.
 */
export function restoreTexture(smoothed, base, w, h, skinSoft, amount = 0.55) {
  const N = w * h
  for (let c = 0; c < 3; c++) {
    const ch = new Float32Array(N)
    for (let i = 0; i < N; i++) ch[i] = base[i * 4 + c]
    const bl = gaussBlur(ch, w, h, 1.7)
    for (let i = 0; i < N; i++) {
      const s = skinSoft[i]
      if (s < 0.01) continue
      smoothed[i * 4 + c] = smoothed[i * 4 + c] + (ch[i] - bl[i]) * amount * s
    }
  }
}

/**
 * "Clarity": a gentle large-radius local-contrast boost on brightness only.
 * Gives the face depth and shape (like good studio light) without changing
 * colours or any feature. In place.
 */
export function clarity(rgba, w, h, weight, faceW, amount = 0.22) {
  const N = w * h
  const Y = new Float32Array(N)
  for (let i = 0; i < N; i++) Y[i] = lum(rgba, i * 4) * 255
  const bl = gaussBlur(Y, w, h, Math.max(4, faceW * 0.06))
  for (let i = 0; i < N; i++) {
    const a = weight[i] * amount
    if (a < 0.002) continue
    const y = Y[i]
    // protect deep shadows and highlights from clipping
    const d = (y - bl[i]) * a * (1 - Math.abs(y / 127.5 - 1) * 0.6)
    const j = i * 4
    rgba[j] += d
    rgba[j + 1] += d
    rgba[j + 2] += d
  }
}

/** Unsharp mask with a per-pixel amount (crisp eyes/hair/clothes, gentle skin). In place. */
export function selectiveSharpen(data, w, h, amountMap, radius = 1.7) {
  const N = w * h
  for (let c = 0; c < 3; c++) {
    const ch = new Float32Array(N)
    for (let i = 0; i < N; i++) ch[i] = data[i * 4 + c]
    const bl = gaussBlur(ch, w, h, radius)
    for (let i = 0; i < N; i++) {
      const a = amountMap[i]
      if (a > 0.001) data[i * 4 + c] = ch[i] + (ch[i] - bl[i]) * a
    }
  }
}
