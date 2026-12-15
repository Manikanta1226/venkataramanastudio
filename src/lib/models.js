// Lazy loaders for the on-device AI models (MediaPipe). Everything runs in the
// browser: photos never leave the phone/computer.
import { FilesetResolver, FaceLandmarker, ImageSegmenter } from '@mediapipe/tasks-vision'

const BASE = import.meta.env.BASE_URL

// MediaPipe / TensorFlow Lite print routine status lines through console.error
// and console.warn, so they look like errors. Hide only those known harmless
// lines; every real error still shows.
const NOISE = [
  /XNNPACK delegate/,
  /Graph successfully started running/,
  /gl_context\.cc/,
  /OpenGL error checking is disabled/,
  /inference_feedback_manager/,
  /Feedback manager requires a model/,
]
for (const level of ['log', 'info', 'warn', 'error']) {
  const orig = console[level].bind(console)
  console[level] = (...args) => {
    if (typeof args[0] === 'string' && NOISE.some((re) => re.test(args[0]))) return
    orig(...args)
  }
}

let visionP = null
let faceP = null
let segP = null

function vision() {
  if (!visionP) {
    visionP = FilesetResolver.forVisionTasks(`${BASE}wasm/${__MEDIAPIPE_VERSION__}`).catch((e) => {
      visionP = null
      throw e
    })
  }
  return visionP
}

export function getFaceLandmarker() {
  if (!faceP) {
    faceP = vision()
      .then((v) =>
        FaceLandmarker.createFromOptions(v, {
          baseOptions: { modelAssetPath: BASE + 'models/face_landmarker.task', delegate: 'CPU' },
          runningMode: 'IMAGE',
          numFaces: 3,
        }),
      )
      .catch((e) => {
        faceP = null
        throw e
      })
  }
  return faceP
}

export function getSegmenter() {
  if (!segP) {
    segP = vision()
      .then((v) =>
        ImageSegmenter.createFromOptions(v, {
          baseOptions: { modelAssetPath: BASE + 'models/selfie_multiclass.tflite', delegate: 'CPU' },
          runningMode: 'IMAGE',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        }),
      )
      .catch((e) => {
        segP = null
        throw e
      })
  }
  return segP
}


/**
 * Runs the selfie multiclass segmenter and returns a Float32Array (canvas size)
 * with the probability that each pixel is the PERSON (1 - background).
 * Also returns the hair probability (class 1) for finding the top of the head.
 */
export async function segmentPerson(canvas) {
  const seg = await getSegmenter()
  return new Promise((resolve, reject) => {
    try {
      seg.segment(canvas, (result) => {
        const masks = result.confidenceMasks
        if (!masks || !masks.length) {
          reject(new Error('Segmentation failed'))
          return
        }
        const mw = masks[0].width
        const mh = masks[0].height
        const bg = masks[0].getAsFloat32Array()
        const hair = masks.length > 1 ? masks[1].getAsFloat32Array() : null
        const person = new Float32Array(mw * mh)
        for (let i = 0; i < person.length; i++) person[i] = 1 - bg[i]
        const hairCopy = hair ? Float32Array.from(hair) : null
        resolve({
          person: resample(person, mw, mh, canvas.width, canvas.height),
          hair: hairCopy ? resample(hairCopy, mw, mh, canvas.width, canvas.height) : null,
        })
      })
    } catch (e) {
      reject(e)
    }
  })
}

// Bilinear resample of a single-channel float map.
function resample(src, sw, sh, dw, dh) {
  if (sw === dw && sh === dh) return src
  const out = new Float32Array(dw * dh)
  const sx = sw / dw
  const sy = sh / dh
  for (let y = 0; y < dh; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * sy - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(sh - 1, y0 + 1)
    const ty = fy - y0
    for (let x = 0; x < dw; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * sx - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(sw - 1, x0 + 1)
      const tx = fx - x0
      const a = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx
      const b = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx
      out[y * dw + x] = a * (1 - ty) + b * ty
    }
  }
  return out
}

/** Face finder + portrait matting. The MediaPipe segmenter is only a fallback (loaded on demand). */
export async function preloadModels() {
  const { getMatting } = await import('./matting')
  return Promise.all([getFaceLandmarker(), getMatting()])
}
