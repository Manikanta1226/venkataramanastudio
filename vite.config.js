import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// Cross-origin isolation lets the AI models use several CPU threads (much faster).
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig({
  plugins: [vue()],
  server: { headers: isolation },
  preview: { headers: isolation },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
})
