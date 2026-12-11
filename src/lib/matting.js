// Portrait matting with MODNet (Apache-2.0): a model made specifically for
// cutting out people, including soft hair edges. Runs in the browser (WASM).
import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
// NOTE: keep this file free of imports from the rest of the app: the runtime's
// worker threads re-load this module, and must not start the app itself.
const makeCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h })
const ctx2d = (c) => c.getContext('2d', { willReadFrequently: true })

const BASE = import.meta.env.BASE_URL
let sessP = null

export function getMatting() {
  if (!sessP) {
    ort.env.wasm.wasmPaths = { wasm: wasmUrl }
    // multi-threading needs a cross-origin isolated page (headers set in vercel.json / vite.config.js)
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
    sessP = ort.InferenceSession.create(BASE + 'models/modnet.onnx', {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    }).catch((e) => {
      sessP = null
      throw e
    })
  }
  return sessP
}

/**
 * Alpha matte (0..1, one value per pixel of `canvas`) for the person in the picture.
 * `ref` = size of the short side the model sees (MODNet is trained at 512).
 */
export async function matte(canvas, ref = 512) {
  const sess = await getMatting()
  const { width: w, height: h } = canvas
  const s = ref / Math.min(w, h)
  const rw = Math.max(32, Math.round((w * s) / 32) * 32)
  const rh = Math.max(32, Math.round((h * s) / 32) * 32)
  const small = makeCanvas(rw, rh)
  const g = ctx2d(small)
  g.imageSmoothingQuality = 'high'
  g.drawImage(canvas, 0, 0, rw, rh)
  const d = g.getImageData(0, 0, rw, rh).data
  const n = rw * rh
  const input = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    input[i] = d[i * 4] / 127.5 - 1
    input[n + i] = d[i * 4 + 1] / 127.5 - 1
    input[2 * n + i] = d[i * 4 + 2] / 127.5 - 1
  }
  const feeds = { [sess.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, rh, rw]) }
  const out = await sess.run(feeds)
  const t = out[sess.outputNames[0]]
  const m = t.data
  const ow = t.dims[t.dims.length - 1]
  const oh = t.dims[t.dims.length - 2]
  return resampleSmooth(m, ow, oh, w, h)
}

// Bicubic (Catmull-Rom) upsampling: smoother hair edges than bilinear.
function resampleSmooth(src, sw, sh, dw, dh) {
  const out = new Float32Array(dw * dh)
  const sx = sw / dw
  const sy = sh / dh
  const at = (x, y) => src[Math.min(sh - 1, Math.max(0, y)) * sw + Math.min(sw - 1, Math.max(0, x))]
  const cr = (p0, p1, p2, p3, t) =>
    p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))
  for (let y = 0; y < dh; y++) {
    const fy = (y + 0.5) * sy - 0.5
    const y1 = Math.floor(fy)
    const ty = fy - y1
    for (let x = 0; x < dw; x++) {
      const fx = (x + 0.5) * sx - 0.5
      const x1 = Math.floor(fx)
      const tx = fx - x1
      const r0 = cr(at(x1 - 1, y1 - 1), at(x1, y1 - 1), at(x1 + 1, y1 - 1), at(x1 + 2, y1 - 1), tx)
      const r1 = cr(at(x1 - 1, y1), at(x1, y1), at(x1 + 1, y1), at(x1 + 2, y1), tx)
      const r2 = cr(at(x1 - 1, y1 + 1), at(x1, y1 + 1), at(x1 + 1, y1 + 1), at(x1 + 2, y1 + 1), tx)
      const r3 = cr(at(x1 - 1, y1 + 2), at(x1, y1 + 2), at(x1 + 1, y1 + 2), at(x1 + 2, y1 + 2), tx)
      const v = cr(r0, r1, r2, r3, ty)
      out[y * dw + x] = v < 0 ? 0 : v > 1 ? 1 : v
    }
  }
  return out
}
