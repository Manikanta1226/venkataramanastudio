// Passport photo pipeline (steps 1-4 + final checks).
//
//  1. Find the face and crop 1.3in x 1.7in with the face centred.
//  2. Replace the green-screen background (with its shadows) by ONE plain colour
//     taken from the curtain itself.
//  3. Gently smooth skin blemishes (edge-preserving, face area only; eyes,
//     eyebrows, lips and anything with strong contrast are left untouched).
//  4. Correct brightness: dark photos are lifted, over-bright ones toned down.
import { getFaceLandmarker, segmentPerson } from './models'
import { chromaDenoise, evenLighting, reduceShine, restoreTexture, selectiveSharpen, clarity } from './retouch'
import {
  makeCanvas, ctx2d, clamp, smoothstep, boxBlur, gaussBlur, polygonMask, pathFrom,
  bilateralMasked, sharpen, luma, guidedFilter, estimateForeground, DPI,
} from './imageOps'

export const PHOTO_W_IN = 1.3
export const PHOTO_H_IN = 1.7
export const PHOTO_W = Math.round(PHOTO_W_IN * DPI) // 780 px at 600 DPI
export const PHOTO_H = Math.round(PHOTO_H_IN * DPI) // 1020 px at 600 DPI

// Framing measured from the studio's own finished photos:
// top of hair -> chin is ~47% of the photo height, with ~11% space above the hair.
const HEAD_RATIO = 0.47
const TOP_MARGIN = 0.11
// Target average brightness of the face skin (0..1) after correction.
const TARGET_FACE_LUMA = 0.6
const MAX_FACE_LUMA = 0.72 // only darken faces brighter than this

export class UserError extends Error {}

// MediaPipe face mesh landmark indices
const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
const EYE_A = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246]
const EYE_B = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466]
const BROW_A = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46]
const BROW_B = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276]
const LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146]
const NOSTRILS = [98, 97, 2, 326, 327, 294, 455, 19, 235, 64]

const avgPts = (pts, idx) => {
  let x = 0, y = 0
  idx.forEach((i) => { x += pts[i].x; y += pts[i].y })
  return { x: x / idx.length, y: y / idx.length }
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

export async function analyzePassport(src, onStep = () => {}) {
  const warnings = []

  // ---------- Step 1: find the face (and straighten a tilted head) ----------
  await onStep(1)
  const fl = await getFaceLandmarker()
  const det = fl.detect(src)
  if (!det.faceLandmarks || !det.faceLandmarks.length) {
    throw new UserError('No face found in this photo. Please use a clear, front-facing photo.')
  }
  let best = null
  let bestArea = -1
  for (const lm of det.faceLandmarks) {
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0
    lm.forEach((p) => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) })
    const area = (x1 - x0) * (y1 - y0)
    if (area > bestArea) { bestArea = area; best = lm }
  }
  if (det.faceLandmarks.length > 1) warnings.push('More than one face was found; the biggest face was used.')

  let pts = best.map((p) => ({ x: p.x * src.width, y: p.y * src.height }))
  let img = src
  const eA = avgPts(pts, [33, 133])
  const eB = avgPts(pts, [362, 263])
  const tilt = Math.atan2(eB.y - eA.y, eB.x - eA.x)
  const tiltDeg = (tilt * 180) / Math.PI
  if (Math.abs(tiltDeg) > 0.5 && Math.abs(tiltDeg) < 15) {
    const c = { x: (eA.x + eB.x) / 2, y: (eA.y + eB.y) / 2 }
    const th = -tilt
    const rc = makeCanvas(src.width, src.height)
    const g = ctx2d(rc)
    g.imageSmoothingQuality = 'high'
    g.translate(c.x, c.y)
    g.rotate(th)
    g.translate(-c.x, -c.y)
    g.drawImage(src, 0, 0)
    const cs = Math.cos(th), sn = Math.sin(th)
    pts = pts.map((p) => {
      const dx = p.x - c.x, dy = p.y - c.y
      return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs }
    })
    img = rc
  }

  const eyeMid = { x: (avgPts(pts, [33, 133]).x + avgPts(pts, [362, 263]).x) / 2, y: (avgPts(pts, [33, 133]).y + avgPts(pts, [362, 263]).y) / 2 }
  const chin = pts[152]
  const brow = pts[10]
  const faceH = chin.y - brow.y
  const faceW = dist(pts[234], pts[454])

  // Work region: generously around the expected passport crop.
  const estHair = brow.y - 0.35 * faceH
  const estH = (chin.y - estHair) / HEAD_RATIO
  const estW = (estH * PHOTO_W_IN) / PHOTO_H_IN
  const rx0 = Math.max(0, Math.floor(eyeMid.x - estW * 0.95))
  const rx1 = Math.min(img.width, Math.ceil(eyeMid.x + estW * 0.95))
  const ry0 = Math.max(0, Math.floor(estHair - estH * 0.4))
  const ry1 = Math.min(img.height, Math.ceil(estHair + estH * 1.45))
  const W = rx1 - rx0
  const H = ry1 - ry0
  const region = makeCanvas(W, H)
  ctx2d(region).drawImage(img, rx0, ry0, W, H, 0, 0, W, H)
  const orig = ctx2d(region).getImageData(0, 0, W, H).data
  const P = pts.map((p) => ({ x: p.x - rx0, y: p.y - ry0 })) // landmarks in region coords
  const eyeR = { x: eyeMid.x - rx0, y: eyeMid.y - ry0 }

  // ---------- Step 2: background -> plain colour ----------
  await onStep(2)
  // Person cut-out: MODNet portrait matting (soft, hair-level edges). If it cannot
  // load, fall back to the MediaPipe segmenter.
  const { getMatting, matte } = await import('./matting') // separate chunk (see matting.js)
  let personMap
  try {
    await getMatting()
    personMap = (c) => matte(c, 512)
  } catch (e) {
    console.warn('MODNet unavailable, using MediaPipe segmentation', e)
    personMap = async (c) => (await segmentPerson(c)).person
  }
  const person = await personMap(region)
  const N = W * H

  // Second, close-up pass on the head: the model sees the head at a much higher
  // resolution, giving a more detailed outline of hair and ears.
  {
    const hx0 = Math.max(0, Math.round(eyeR.x - 1.4 * faceW))
    const hx1 = Math.min(W, Math.round(eyeR.x + 1.4 * faceW))
    const hy0 = Math.max(0, Math.round(P[10].y - 1.1 * faceH))
    const hy1 = Math.min(H, Math.round(P[152].y + 0.5 * faceH))
    const hw = hx1 - hx0, hh = hy1 - hy0
    if (hw > 32 && hh > 32) {
      const hc = makeCanvas(hw, hh)
      ctx2d(hc).drawImage(region, hx0, hy0, hw, hh, 0, 0, hw, hh)
      const hsPerson = await personMap(hc)
      const fx = Math.max(1, hw * 0.08), fy = Math.max(1, hh * 0.08)
      for (let y = 0; y < hh; y++) {
        // fade towards the crop edges, except where the crop touches the picture edge
        const wy = Math.min(hy0 === 0 ? 1 : y / fy, hy1 === H ? 1 : (hh - 1 - y) / fy, 1)
        for (let x = 0; x < hw; x++) {
          const wx = Math.min(hx0 === 0 ? 1 : x / fx, hx1 === W ? 1 : (hw - 1 - x) / fx, 1)
          const wgt = clamp(Math.min(wx, wy), 0, 1)
          const i = (hy0 + y) * W + hx0 + x
          person[i] = person[i] * (1 - wgt) + hsPerson[y * hw + x] * wgt
        }
      }
    }
  }
  for (let i = 0; i < N; i++) if (orig[i * 4 + 3] < 250) person[i] = 0 // empty corners after straightening

  // Keep only the person connected to the face (drops anything else in the frame).
  const bin = new Uint8Array(N)
  for (let i = 0; i < N; i++) bin[i] = person[i] > 0.5 ? 1 : 0
  keepComponent(bin, W, H, Math.round(eyeR.x), Math.round(eyeR.y))

  const bandR = Math.max(2, Math.round((W / 256) * 2))
  const binF = new Float32Array(N)
  for (let i = 0; i < N; i++) binF[i] = bin[i]
  const near = boxBlur(binF, W, H, bandR)
  // Background zone: clearly outside the person (beyond the edge band).
  const far = boxBlur(binF, W, H, bandR * 3)
  const isBg = new Uint8Array(N)
  for (let i = 0; i < N; i++) isBg[i] = !bin[i] && far[i] < 0.001 && orig[i * 4 + 3] === 255 ? 1 : 0

  // Curtain colour statistics (chromaticity is shadow-independent).
  const cr = new Float32Array(N)
  const cg = new Float32Array(N)
  const sum = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const r = orig[i * 4], g = orig[i * 4 + 1], b = orig[i * 4 + 2]
    const s = r + g + b + 1
    sum[i] = s
    cr[i] = r / s
    cg[i] = g / s
  }
  const hist = new Uint32Array(40 * 40)
  for (let i = 0; i < N; i++) {
    if (isBg[i] && sum[i] > 120) {
      hist[Math.min(39, (cr[i] * 40) | 0) * 40 + Math.min(39, (cg[i] * 40) | 0)]++
    }
  }
  let peak = 0
  for (let i = 1; i < hist.length; i++) if (hist[i] > hist[peak]) peak = i
  const pr = (Math.floor(peak / 40) + 0.5) / 40
  const pg = ((peak % 40) + 0.5) / 40
  let mr = 0, mg = 0, mc = 0
  for (let i = 0; i < N; i++) {
    if (isBg[i] && sum[i] > 120 && Math.abs(cr[i] - pr) < 0.05 && Math.abs(cg[i] - pg) < 0.05) {
      mr += cr[i]; mg += cg[i]; mc++
    }
  }
  const bgCr = mc ? mr / mc : pr
  const bgCg = mc ? mg / mc : pg
  const bgDists = []
  for (let i = 0; i < N; i += 3) {
    if (isBg[i] && sum[i] > 120) {
      const d = Math.hypot(cr[i] - bgCr, cg[i] - bgCg)
      if (d < 0.12) bgDists.push(d)
    }
  }
  bgDists.sort((a, b) => a - b)
  const d0 = clamp(bgDists.length ? bgDists[Math.floor(bgDists.length * 0.95)] : 0.04, 0.025, 0.08)
  const d1 = d0 + 0.035

  // ----- Alpha matte -----
  // a) Start from the AI person mask (only the person connected to the face).
  // b) Where the mask is not fully sure, remove pixels that are clearly curtain or
  //    curtain shadow (green tint, darker than the curtain). Never inside the body.
  // c) Guided filter: snap the mask edges to the real edges of the photo.
  // d) Keep the inside of the person 100% solid, so face/body are never touched.
  const bgCb = 1 - bgCr - bgCg
  const bgGreen = Math.max(0, (bgCg - Math.max(bgCr, bgCb)) / bgCg) // ~0 for white/grey backgrounds
  const coloured = Math.hypot(bgCr - 1 / 3, bgCg - 1 / 3) > 0.08 // a coloured screen (not white/grey)
  let bgSum = 0, bgSumN = 0
  for (let i = 0; i < N; i += 3) if (isBg[i] && sum[i] > 120) { bgSum += sum[i]; bgSumN++ }
  bgSum = bgSumN ? bgSum / bgSumN : 400

  // How much each pixel looks like curtain or curtain shadow (coloured screens only).
  const keyA = new Float32Array(N)
  const bgLike = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const k = smoothstep(d0, d1, Math.hypot(cr[i] - bgCr, cg[i] - bgCg))
    keyA[i] = k
    if (!coloured) continue
    const j = i * 4
    const r = orig[j], g = orig[j + 1], b = orig[j + 2]
    const curtain = sum[i] > 90 ? 1 - k : 0
    let shadow = 0
    if (bgGreen > 0.15) {
      const excess = g - Math.max(r, b)
      const gr = excess / (g + 6)
      // a shadow on the curtain is clearly green (ratio AND absolute amount);
      // dark hair with a little green reflection is not
      shadow =
        smoothstep(0.5 * bgGreen, 0.8 * bgGreen, gr) *
        smoothstep(14, 30, excess) *
        (1 - smoothstep(0.9 * bgSum, 1.1 * bgSum, sum[i]))
    }
    bgLike[i] = Math.max(curtain, shadow)
  }

  // On a coloured screen, things the AI model misses (braids, loose hair) are
  // still clearly "not curtain": add them when they are attached to the person.
  const zone = boxBlur(binF, W, H, bandR * 2) // person plus a small margin
  const attached = new Uint8Array(N)
  if (coloured) {
    const reach = boxBlur(binF, W, H, Math.round(faceW * 0.35))
    for (let i = 0; i < N; i++) {
      attached[i] = bin[i] || (reach[i] > 0.001 && bgLike[i] < 0.3 && orig[i * 4 + 3] >= 250) ? 1 : 0
    }
    // drop thin bits (curtain glare, fabric creases); braids and hair are thick
    const extra = new Float32Array(N)
    for (let i = 0; i < N; i++) extra[i] = attached[i] && !bin[i] ? 1 : 0
    const rOpen = Math.max(2, Math.round(faceW * 0.025))
    const er = boxBlur(extra, W, H, rOpen)
    for (let i = 0; i < N; i++) extra[i] = er[i] > 0.97 ? 1 : 0
    const op = boxBlur(extra, W, H, rOpen + 1)
    for (let i = 0; i < N; i++) attached[i] = bin[i] || (attached[i] && op[i] > 0.01) ? 1 : 0
    keepComponent(attached, W, H, Math.round(eyeR.x), Math.round(eyeR.y))
  }

  const pIn = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    let p = zone[i] > 0.001 || attached[i] ? person[i] : 0
    if (coloured) {
      if (attached[i] && !bin[i]) p = Math.max(p, 1 - bgLike[i])
      if (p < 0.95) p *= 1 - bgLike[i]
    }
    if (orig[i * 4 + 3] < 250) p = 0
    pIn[i] = p
  }
  const gfR = Math.max(4, Math.round(faceW * 0.02))
  const q = guidedFilter(orig, W, H, pIn, gfR, 4e-4, 2)
  // solid core: confidently-person pixels well inside the outline
  const coreSrc = new Float32Array(N)
  for (let i = 0; i < N; i++) coreSrc[i] = bin[i] && person[i] > 0.9 && pIn[i] > 0.9 ? 1 : 0
  const core = boxBlur(coreSrc, W, H, Math.max(2, Math.round(gfR * 0.6)))
  const attF = new Float32Array(N)
  for (let i = 0; i < N; i++) attF[i] = attached[i]
  const allowed = boxBlur(attF, W, H, bandR) // attached hair plus a small margin
  const alphaS = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    let a = smoothstep(0.02, 0.98, q[i]) // gentle: keeps soft hair edges soft
    if (core[i] > 0.999) a = 1
    else if (core[i] > 0.9) a = Math.max(a, (core[i] - 0.9) / 0.099)
    if ((zone[i] < 0.001 && allowed[i] < 0.001) || orig[i * 4 + 3] < 250) a = 0
    alphaS[i] = a
  }
  // The AI mask fades out in the last rows of the picture; when the body runs off
  // the bottom edge, carry the cut-out straight down so no background strip appears.
  if (ry1 >= img.height) {
    const yr = Math.max(0, H - 1 - bandR * 4)
    for (let x = 0; x < W; x++) {
      const a0 = alphaS[yr * W + x]
      for (let y = yr + 1; y < H; y++) {
        const i = y * W + x
        if (orig[i * 4 + 3] >= 250 && a0 > alphaS[i]) alphaS[i] = a0
      }
    }
  }


  // Hair top: highest point of the person above the forehead, near the face centre.
  const tops = []
  const cx0 = Math.round(eyeR.x - faceW * 0.25)
  const cx1 = Math.round(eyeR.x + faceW * 0.25)
  for (let x = Math.max(0, cx0); x <= Math.min(W - 1, cx1); x++) {
    for (let y = 0; y < P[152].y; y++) {
      if (alphaS[y * W + x] > 0.5 && alphaS[Math.min(H - 1, y + 2) * W + x] > 0.5 && alphaS[Math.min(H - 1, y + 4) * W + x] > 0.5) {
        tops.push(y)
        break
      }
    }
  }
  tops.sort((a, b) => a - b)
  let hairTop = tops.length ? tops[Math.floor(tops.length * 0.15)] : NaN
  if (!(hairTop < P[10].y - 0.03 * faceH && hairTop > P[10].y - 1.0 * faceH)) {
    hairTop = P[10].y - 0.3 * faceH
  }

  // Plain background colour = the clean (unshadowed) curtain colour.
  const bgPix = []
  for (let i = 0; i < N; i += 2) {
    if (isBg[i] && keyA[i] < 0.02 && sum[i] > 150) bgPix.push(i)
  }
  let bgRGB = [80, 190, 130]
  if (bgPix.length > 50) {
    bgPix.sort((a, b) => sum[a] - sum[b])
    const from = Math.floor(bgPix.length * 0.5)
    const to = Math.floor(bgPix.length * 0.92)
    let r = 0, g = 0, b = 0
    for (let k = from; k < to; k++) {
      const i = bgPix[k] * 4
      r += orig[i]; g += orig[i + 1]; b += orig[i + 2]
    }
    const n = to - from
    bgRGB = [r / n, g / n, b / n]
  } else {
    warnings.push('Could not find a clean background area; a default green was used.')
  }

  // ---------- Step 3: skin smoothing (face only, structure preserved) ----------
  await onStep(3)
  const skinMask = polygonMask(W, H, (g) => {
    pathFrom(g, FACE_OVAL.map((i) => P[i]))
    g.fill()
    g.globalCompositeOperation = 'destination-out'
    g.lineWidth = faceW * 0.1
    g.stroke()
    for (const [poly, pad] of [[EYE_A, 0.07], [EYE_B, 0.07], [BROW_A, 0.04], [BROW_B, 0.04], [LIPS, 0.035], [NOSTRILS, 0.02]]) {
      pathFrom(g, poly.map((i) => P[i]))
      g.fill()
      g.lineWidth = faceW * pad
      g.stroke()
    }
  })
  const featherR = Math.max(2, faceW * 0.025)
  const skin = gaussBlur(skinMask, W, H, featherR)

  // Studio retouch base: colour-noise clean-up, even face lighting, less shine.
  const base = chromaDenoise(orig, W, H, Math.max(1.5, faceW * 0.006))
  const faceFull = polygonMask(W, H, (g) => {
    pathFrom(g, FACE_OVAL.map((i) => P[i]))
    g.fill()
  })
  const faceWeight = gaussBlur(faceFull, W, H, Math.max(3, faceW * 0.08))
  for (let i = 0; i < N; i++) faceWeight[i] = Math.min(1, faceWeight[i] * 1.3) * alphaS[i]
  evenLighting(base, W, H, skinMask, faceWeight, faceW)
  reduceShine(base, W, H, skinMask, skin, faceW)
  clarity(base, W, H, alphaS, faceW)

  // Skin smoothing (blemishes) with the fine pore texture added back: real skin, not plastic.
  const smoothRadius = clamp(Math.round(faceW * 0.02), 2, 8)
  const smoothed = bilateralMasked(base, W, H, skin, smoothRadius, 16, 0.75)
  restoreTexture(smoothed, base, W, H, skin, 0.5)

  // Edge colours: recover the person's own colour in semi-transparent edge pixels.
  const fgEdge = estimateForeground(base, alphaS, W, H)

  // Sharpening strength per pixel: crisp eyes, brows, hair and clothes; gentle on skin.
  const sharpAmt = new Float32Array(N)
  for (let i = 0; i < N; i++) sharpAmt[i] = alphaS[i] * (0.6 - 0.42 * skin[i])

  // ---------- Step 4: brightness / colour correction ----------
  await onStep(4)
  let fl0 = 0, fn = 0
  for (let i = 0; i < N; i++) {
    if (skinMask[i] > 0.9) { fl0 += luma(base[i * 4], base[i * 4 + 1], base[i * 4 + 2]); fn++ }
  }
  const faceLuma = fn ? fl0 / fn / 255 : 0.5
  const fy = clamp(faceLuma, 0.05, 0.95)
  const gamma =
    fy < TARGET_FACE_LUMA ? clamp(Math.log(TARGET_FACE_LUMA) / Math.log(fy), 0.55, 1)
    : fy > MAX_FACE_LUMA ? clamp(Math.log(MAX_FACE_LUMA) / Math.log(fy), 1, 1.4) : 1

  // Crop geometry (in region coordinates), before user adjustments.
  const chinR = P[152].y
  const headH = chinR - hairTop
  let baseH = headH / HEAD_RATIO
  // If the picture ends (body cut off) above the bottom of the passport crop,
  // zoom in so the photo ends where the picture ends. No empty band at the bottom.
  // Limited so the head never takes more than 62% of the photo height.
  // (straightening a tilted head leaves empty corners at the bottom: stay above them)
  const pictureBottom = ry1 >= img.height ? H - 1 - (img !== src ? Math.abs(Math.tan(tilt)) * W * 0.4 : 0) : Infinity
  const maxH = (pictureBottom - hairTop) / (1 - TOP_MARGIN)
  let zoomedForBody = false
  if (baseH > maxH) {
    baseH = Math.max(maxH, headH / 0.62)
    zoomedForBody = true
  }
  const crop = { cx: eyeR.x, top: hairTop - TOP_MARGIN * baseH, h: baseH }
  // Still past the bottom (very close-up picture)? Move the frame up so it ends
  // where the picture ends; this leaves a bit more space above the head (max 20%).
  if (crop.top + crop.h > pictureBottom) {
    crop.top = Math.max(pictureBottom - crop.h, hairTop - 0.2 * crop.h)
  }
  // Shoulders must reach BOTH side edges at the bottom of the photo (no background
  // gap beside a shoulder). Keep the face centred and zoom in just enough.
  const placeTop = (h) => {
    let top = hairTop - TOP_MARGIN * h
    if (top + h > pictureBottom) top = Math.max(pictureBottom - h, hairTop - 0.2 * h)
    return top
  }
  const shouldersFill = (h, top) => {
    const w = (h * PHOTO_W_IN) / PHOTO_H_IN
    const yb = Math.min(H - 1, Math.round(top + h - 1))
    const ya = Math.round(top + h * 0.97)
    const xl = Math.floor(crop.cx - w / 2)
    const xr = Math.ceil(crop.cx + w / 2)
    if (ya < 0 || xl < 0 || xr >= W) return false
    for (let y = ya; y <= yb; y++) {
      for (let d = 0; d <= 2; d++) {
        if (alphaS[y * W + xl + d] < 0.9 || alphaS[y * W + xr - d] < 0.9) return false
      }
    }
    return true
  }
  let zoomedForShoulders = false
  if (!shouldersFill(crop.h, crop.top)) {
    for (let h = crop.h * 0.99; h >= headH / 0.62; h *= 0.99) {
      const top = placeTop(h)
      if (shouldersFill(h, top)) {
        crop.h = h
        crop.top = top
        zoomedForShoulders = true
        break
      }
    }
  }

  return {
    W, H, region, orig, base, smoothed, fgEdge, sharpAmt, alpha: alphaS, skinMask,
    bgAuto: bgRGB, gamma, faceLuma, crop, eye: eyeR, hairTop, chin: chinR,
    regionOrigin: { x: rx0, y: ry0 }, imgSize: { w: img.width, h: img.height },
    tiltDeg, warnings, zoomedForBody, zoomedForShoulders,
    _cache: null,
  }
}

export const defaultAdjust = () => ({
  zoom: 1, // >1 = closer
  moveX: 0, // fraction of photo width
  moveY: 0, // fraction of photo height
  brightness: 0, // -1..1
  smooth: true,
  bg: 'auto', // 'auto' or hex colour
  bw: false, // black & white photo
})

/**
 * Studio black & white: brightness from a skin-friendly channel mix (more red =
 * clean, even skin), with a gentle S-curve so it does not look flat/grey.
 */
const BW_CURVE = (() => {
  const c = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) {
    const x = v / 255
    const s = x * x * (3 - 2 * x) // smoothstep S-curve
    c[v] = Math.round((x * 0.75 + s * 0.25) * 255)
  }
  return c
})()
function toBlackWhite(d) {
  for (let j = 0; j < d.length; j += 4) {
    const y = BW_CURVE[Math.min(255, Math.round(0.4 * d[j] + 0.48 * d[j + 1] + 0.12 * d[j + 2]))]
    d[j] = d[j + 1] = d[j + 2] = y
  }
}

function makeLut(gamma) {
  const lut = new Uint8ClampedArray(256)
  for (let v = 0; v < 256; v++) {
    let y = Math.pow(v / 255, gamma)
    y = 0.5 + (y - 0.5) * 1.05 // a touch of contrast
    lut[v] = Math.round(clamp(y, 0, 1) * 255)
  }
  return lut
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function effectiveGamma(st, adj) {
  return clamp(st.gamma * Math.pow(0.8, adj.brightness * 2), 0.45, 1.7)
}

export function backgroundColor(st, adj) {
  if (adj.bg && adj.bg !== 'auto') return hexToRgb(adj.bg)
  // Same colour as the curtain, slightly softened (like the studio's finished photos).
  const lut = makeLut(effectiveGamma(st, adj))
  const [r, g, b] = st.bgAuto
  const y = luma(r, g, b)
  const soft = 0.35
  return [r, g, b].map((v) => lut[Math.round(clamp(v + (y - v) * soft, 0, 255))])
}

/** Composite the cut-out person over the plain background (cached). */
function compositeRegion(st, adj) {
  const gam = effectiveGamma(st, adj)
  const bg = backgroundColor(st, adj)
  const key = `${gam.toFixed(4)}|${bg.join(',')}|${adj.smooth}|${!!adj.bw}`
  if (st._cache && st._cache.key === key) return st._cache
  const { W, H, alpha } = st
  const src = adj.smooth ? st.smoothed : st.base
  const lut = makeLut(gam)
  const out = new ImageData(W, H)
  const d = out.data
  const sat = 1.1
  let faceSum = 0, faceN = 0
  for (let i = 0; i < W * H; i++) {
    const j = i * 4
    const a = alpha[i]
    // inside the person: the photo itself; at the edges: the recovered person colour
    const px = a >= 0.999 ? src : st.fgEdge
    let r = lut[px[j]], g = lut[px[j + 1]], b = lut[px[j + 2]]
    const y = luma(r, g, b)
    r = y + (r - y) * sat
    g = y + (g - y) * sat
    b = y + (b - y) * sat
    d[j] = a * r + (1 - a) * bg[0]
    d[j + 1] = a * g + (1 - a) * bg[1]
    d[j + 2] = a * b + (1 - a) * bg[2]
    d[j + 3] = 255
    if (st.skinMask[i] > 0.9) { faceSum += luma(d[j], d[j + 1], d[j + 2]); faceN++ }
  }
  selectiveSharpen(d, W, H, st.sharpAmt)
  if (adj.bw) toBlackWhite(d)
  const canvas = makeCanvas(W, H)
  ctx2d(canvas).putImageData(out, 0, 0)
  st._cache = { key, canvas, bg, faceLumaAfter: faceN ? faceSum / faceN / 255 : 0.5 }
  return st._cache
}

function cropRect(st, adj) {
  const { crop, eye } = st
  const h = crop.h / adj.zoom
  const w = (h * PHOTO_W_IN) / PHOTO_H_IN
  const relY = (eye.y - crop.top) / crop.h
  const top = eye.y - relY * h + adj.moveY * h
  const left = crop.cx - w / 2 + adj.moveX * w
  return { x: left, y: top, w, h }
}

/** Render the final 1.3 x 1.7 inch passport photo (780 x 1020 px at 600 DPI). */
export function renderPassport(st, adj) {
  const comp = compositeRegion(st, adj)
  const rc = cropRect(st, adj)
  const out = makeCanvas(PHOTO_W, PHOTO_H)
  const g = ctx2d(out)
  g.fillStyle = `rgb(${comp.bg.map(Math.round).join(',')})`
  g.fillRect(0, 0, PHOTO_W, PHOTO_H)
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  // clip the source rectangle to the region manually (consistent across browsers)
  const sx0 = Math.max(0, rc.x), sy0 = Math.max(0, rc.y)
  const sx1 = Math.min(st.W, rc.x + rc.w), sy1 = Math.min(st.H, rc.y + rc.h)
  const k = PHOTO_W / rc.w
  if (sx1 > sx0 && sy1 > sy0) {
    // downscale in two steps when shrinking a lot, for a sharper result
    let srcC = comp.canvas, ox = sx0, oy = sy0, ow = sx1 - sx0, oh = sy1 - sy0
    if (k < 0.5) {
      const mid = makeCanvas(ow * 0.5, oh * 0.5)
      const mg = ctx2d(mid)
      mg.imageSmoothingQuality = 'high'
      mg.drawImage(srcC, ox, oy, ow, oh, 0, 0, mid.width, mid.height)
      srcC = mid; ox = 0; oy = 0; ow = mid.width; oh = mid.height
    }
    g.drawImage(srcC, ox, oy, ow, oh, (sx0 - rc.x) * k, (sy0 - rc.y) * k, (sx1 - sx0) * k, (sy1 - sy0) * k)
  }
  sharpen(out, 0.12, 1) // light final touch (main sharpening is selective, see compositeRegion)

  // ---------- Step 8: final checks ----------
  const checks = []
  const headRatio = (st.chin - st.hairTop) / rc.h
  checks.push({ ok: true, text: 'Face found and centred' + (Math.abs(adj.moveX) > 0.02 ? ' (moved by hand)' : '') })
  checks.push({
    ok: headRatio > 0.36 && headRatio < 0.62,
    text: `Head size ${Math.round(headRatio * 100)}% of photo height` + (headRatio <= 0.36 ? ' (small: zoom in)' : headRatio >= 0.62 ? (st.zoomedForBody ? ' (photo was taken too close: next time stand a little farther back)' : ' (big: zoom out)') : ''),
  })
  const topGap = (st.hairTop - rc.y) / rc.h
  checks.push({ ok: topGap > 0.04 && topGap < 0.22, text: topGap <= 0.04 ? 'Very little space above head' : topGap >= 0.22 ? 'Too much space above head' : 'Space above head is good' })
  checks.push({ ok: true, text: Math.abs(st.tiltDeg) > 0.5 && Math.abs(st.tiltDeg) < 15 ? `Head straightened (${st.tiltDeg.toFixed(1)}°)` : 'Head is straight' })
  checks.push({ ok: true, text: 'Background made plain (single colour, shadows removed)' })
  if (st.zoomedForShoulders) checks.push({ ok: true, text: 'Zoomed in slightly so both shoulders reach the photo edges' })
  if (st.zoomedForBody) checks.push({ ok: true, text: 'Body was cut off in the picture: zoomed in so there is no empty space at the bottom' })
  const fla = comp.faceLumaAfter
  checks.push({ ok: fla > 0.36 && fla < 0.7, text: fla <= 0.36 ? 'Face looks dark: increase brightness' : fla >= 0.7 ? 'Face looks too bright: reduce brightness' : 'Face brightness is good' })
  const insideImg =
    rc.x + st.regionOrigin.x >= -2 && // (above the head is plain background, so the top edge does not matter)
    rc.x + rc.w + st.regionOrigin.x <= st.imgSize.w + 2 && rc.y + rc.h + st.regionOrigin.y <= st.imgSize.h + 2
  const cutBottom = rc.y + rc.h > st.H + 2
  checks.push({ ok: insideImg && !cutBottom, text: insideImg && !cutBottom ? 'Whole photo area was inside the original picture' : 'Part of the photo was outside the original picture (edges filled with background)' })
  for (const w of st.warnings) checks.push({ ok: false, text: w })
  return { canvas: out, checks }
}

// Flood fill: keep only the connected component of `bin` that contains (sx, sy).
function keepComponent(bin, w, h, sx, sy) {
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return
  let seed = sy * w + sx
  if (!bin[seed]) {
    // search a small neighbourhood for a person pixel
    let found = -1
    for (let r = 1; r < 30 && found < 0; r++)
      for (let dy = -r; dy <= r && found < 0; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const x = sx + dx, y = sy + dy
          if (x >= 0 && y >= 0 && x < w && y < h && bin[y * w + x]) { found = y * w + x; break }
        }
    if (found < 0) return
    seed = found
  }
  const mark = new Uint8Array(w * h)
  const stack = new Int32Array(w * h)
  let sp = 0
  stack[sp++] = seed
  mark[seed] = 1
  while (sp) {
    const i = stack[--sp]
    const x = i % w
    const nbs = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]
    for (const j of nbs) {
      if (j >= 0 && j < w * h && bin[j] && !mark[j]) { mark[j] = 1; stack[sp++] = j }
    }
  }
  for (let i = 0; i < w * h; i++) bin[i] = mark[i]
}
