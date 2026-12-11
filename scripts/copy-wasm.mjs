// Copies the MediaPipe WASM runtime into public/wasm so the site serves it itself.
import { cpSync, mkdirSync } from 'node:fs'
mkdirSync('public/wasm', { recursive: true })
cpSync('node_modules/@mediapipe/tasks-vision/wasm', 'public/wasm', { recursive: true })
console.log('Copied MediaPipe wasm to public/wasm')
