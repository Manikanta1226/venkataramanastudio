// Copies the MediaPipe WASM runtime into public/wasm/<version> so the site serves it
// itself. The version in the path keeps browsers from mixing old and new files.
import { cpSync, readFileSync, rmSync } from 'node:fs'
const pkg = 'node_modules/@mediapipe/tasks-vision'
const { version } = JSON.parse(readFileSync(`${pkg}/package.json`, 'utf8'))
rmSync('public/wasm', { recursive: true, force: true })
cpSync(`${pkg}/wasm`, `public/wasm/${version}`, { recursive: true })
console.log(`Copied MediaPipe wasm ${version} to public/wasm`)
