<script setup>
import { ref, shallowRef, watch } from 'vue'
import { fileToCanvas } from '../lib/imageOps'
import { buildA4Page, canvasToPdf, rotate90, MAX_PHOTOS, A4_W_IN, A4_H_IN } from '../lib/a4'
import { cleanDocument } from '../lib/document'
import { canShareFiles, downloadBlob, printCanvas, shareBlob, stampName } from '../lib/output'

const photos = shallowRef([]) // [{ id, original, clean, canvas, url }]
const bw = ref(false)
const busy = ref(false)
const errorMsg = ref('')
const pageUrl = ref('')
const fileInput = ref(null)
const shareable = canShareFiles('application/pdf')
let page = null
let nextId = 1

// Ctrl+P on this screen prints the A4 page (the other screens print 4 x 6).
const PRINT_CSS = `@media print {
  @page { size: A4; margin: 0; }
  html, body, #app { height: 296mm !important; }
  .sheet-preview img { width: 210mm !important; height: 296mm !important; }
}`

/** `clean`: paper whitened, for photos of documents. */
function toItem(original, clean = false) {
  const canvas = clean ? cleanDocument(original) : original
  const s = Math.min(1, 240 / Math.max(canvas.width, canvas.height))
  const t = document.createElement('canvas')
  t.width = Math.max(1, Math.round(canvas.width * s))
  t.height = Math.max(1, Math.round(canvas.height * s))
  t.getContext('2d').drawImage(canvas, 0, 0, t.width, t.height)
  return { id: nextId++, original, clean, canvas, url: t.toDataURL() }
}

async function onFiles(e) {
  const files = [...(e.target.files || [])]
  e.target.value = ''
  if (!files.length) return
  errorMsg.value = ''
  const room = MAX_PHOTOS - photos.value.length
  const notes = []
  if (files.length > room) notes.push(`Only ${MAX_PHOTOS} photos fit on one page. The extra photos were not added.`)
  busy.value = true
  const added = []
  for (const f of files.slice(0, room)) {
    try {
      added.push(toItem(await fileToCanvas(f)))
    } catch (err) {
      console.error(err)
      notes.push(`Could not open "${f.name}". Please use a JPG or PNG photo.`)
    }
  }
  busy.value = false
  errorMsg.value = notes.join(' ')
  if (added.length) photos.value = [...photos.value, ...added]
}

function remove(i) {
  photos.value = photos.value.filter((_, k) => k !== i)
  errorMsg.value = ''
}
function rotate(i) {
  photos.value = photos.value.map((p, k) => (k === i ? toItem(rotate90(p.original), p.clean) : p))
}
async function toggleClean(i) {
  busy.value = true
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 16))) // show the spinner first
  try {
    photos.value = photos.value.map((p, k) => (k === i ? toItem(p.original, !p.clean) : p))
  } finally {
    busy.value = false
  }
}
function moveEarlier(i) {
  const list = [...photos.value]
  ;[list[i - 1], list[i]] = [list[i], list[i - 1]]
  photos.value = list
}

watch([photos, bw], () => {
  page = photos.value.length ? buildA4Page(photos.value.map((p) => p.canvas), bw.value) : null
  pageUrl.value = page ? page.toDataURL('image/jpeg', 0.92) : ''
})

async function run(fn) {
  if (!page || busy.value) return
  busy.value = true
  try {
    await fn()
  } catch (err) {
    if (err && err.name === 'AbortError') return // share window closed
    console.error(err)
    errorMsg.value = 'Something went wrong. Please try again.'
  } finally {
    busy.value = false
  }
}
const download = () => run(async () => downloadBlob(await canvasToPdf(page), stampName('a4-photos', 'pdf')))
const share = () => run(async () => shareBlob(await canvasToPdf(page), stampName('a4-photos', 'pdf')))
const print = () => run(() => printCanvas(page, A4_W_IN, A4_H_IN))
</script>

<template>
  <section class="stack">
    <component :is="'style'">{{ PRINT_CSS }}</component>
    <div class="row" style="justify-content: space-between">
      <h2 style="margin: 4px 0">Photos on A4 <span class="te" style="display: inline">A4 పేజీలో ఫోటోలు</span></h2>
      <div class="seg" role="group" aria-label="Colour or black and white">
        <button :class="{ on: !bw }" @click="bw = false">🎨 Colour <span class="te" style="display: inline">· రంగు</span></button>
        <button :class="{ on: bw }" @click="bw = true">⚫ Black &amp; White <span class="te" style="display: inline">· నలుపు తెలుపు</span></button>
      </div>
    </div>

    <input ref="fileInput" class="hidden-input" type="file" accept="image/*" multiple @change="onFiles" />
    <div v-if="errorMsg" class="error">{{ errorMsg }}</div>

    <div v-if="!photos.length" class="card stack">
      <button class="btn primary big" :disabled="busy" @click="fileInput.click()">
        📷 Choose photos (1 to {{ MAX_PHOTOS }})
        <span class="te" style="color: #dfe9ff; display: inline">· ఫోటోలు ఎంచుకోండి</span>
      </button>
      <p class="muted" style="margin: 0; font-size: 14px">
        The photos are arranged on one A4 page automatically, as large as possible. Nothing is cut off.
      </p>
    </div>

    <div v-else class="result-grid">
      <div class="stack">
        <div class="sheet-preview"><img :src="pageUrl" alt="A4 page preview" /></div>
        <button class="btn primary big" :disabled="busy" @click="download">
          ⬇ Download PDF <span class="te" style="color: #dfe9ff; display: inline">· డౌన్‌లోడ్</span>
        </button>
        <div class="row">
          <button class="btn" style="flex: 1" :disabled="busy" @click="print">
            🖨 Print <span class="te" style="display: inline">· ప్రింట్</span>
          </button>
          <button v-if="shareable" class="btn" style="flex: 1" :disabled="busy" @click="share">
            ↗ Share PDF <span class="te" style="display: inline">· షేర్</span>
          </button>
        </div>
        <p class="muted" style="margin: 0; font-size: 13px">
          In the print window choose paper size A4. For a black &amp; white page, choose Black &amp; White above.
        </p>
      </div>

      <div class="card stack" style="align-self: start">
        <div class="row">
          <strong>Photos {{ photos.length }} / {{ MAX_PHOTOS }}</strong>
          <span v-if="busy" class="spinner"></span>
        </div>
        <p class="muted" style="margin: 0; font-size: 13px">
          <b>Clean paper</b>: for photos of certificates, letters and bills. Makes grey or shadowy paper white.
        </p>
        <div v-for="(p, i) in photos" :key="p.id" class="row photo">
          <img :src="p.url" :alt="`Photo ${i + 1}`" />
          <button class="btn small" :class="{ primary: p.clean }" :aria-pressed="p.clean" :disabled="busy" @click="toggleClean(i)">
            {{ p.clean ? '✓' : '✨' }} Clean paper
          </button>
          <button class="btn small" :disabled="busy" @click="rotate(i)">⟳ Rotate</button>
          <button v-if="i > 0" class="btn small" :aria-label="`Move photo ${i + 1} up`" @click="moveEarlier(i)">↑ Up</button>
          <button class="btn small" :aria-label="`Remove photo ${i + 1}`" @click="remove(i)">✕ Remove</button>
        </div>
        <button v-if="photos.length < MAX_PHOTOS" class="btn" :disabled="busy" @click="fileInput.click()">
          ＋ Add photos <span class="te" style="display: inline">· ఫోటోలు జోడించండి</span>
        </button>
        <button class="btn small" @click="photos = []">Start again</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.photo img { width: 64px; height: 64px; object-fit: contain; background: #e9edf2; border-radius: 8px; }
</style>
