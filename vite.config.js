import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// Cross-origin isolation lets the AI models use several CPU threads (much faster).
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

const mediapipe = JSON.parse(readFileSync('node_modules/@mediapipe/tasks-vision/package.json', 'utf8')).version

// Files from public/ that are needed offline. Models are cached for good: if one
// is ever replaced, give the new file a new name.
const OFFLINE = [
  'models/face_landmarker.task',
  'models/modnet.onnx',
  `wasm/${mediapipe}/vision_wasm_internal.js`,
  `wasm/${mediapipe}/vision_wasm_internal.wasm`,
  'favicon.svg',
  'manifest.webmanifest',
  'icons/icon-192.png',
]

/** Writes sw.js with the list of files of this build. */
const serviceWorker = {
  name: 'service-worker',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const built = Object.keys(bundle).filter((f) => f.startsWith('assets/'))
    const files = ['/', ...[...built, ...OFFLINE].map((f) => '/' + f)]
    const hash = createHash('sha256').update(files.join())
    hash.update(readFileSync('index.html'))
    for (const f of OFFLINE) if (!f.startsWith('models/') && !f.startsWith('wasm/')) hash.update(readFileSync('public/' + f))
    const source = readFileSync('scripts/sw-template.js', 'utf8')
      .replace('__VERSION__\'', () => hash.digest('hex').slice(0, 12) + "'")
      .replace('= __FILES__', () => '= ' + JSON.stringify(files))
    this.emitFile({ type: 'asset', fileName: 'sw.js', source })
  },
}

export default defineConfig({
  plugins: [vue(), serviceWorker],
  define: { __MEDIAPIPE_VERSION__: JSON.stringify(mediapipe) },
  server: { headers: isolation },
  preview: { headers: isolation },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
})
