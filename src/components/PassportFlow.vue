<script setup>
import { ref, reactive, watch, markRaw, onBeforeUnmount } from 'vue'
import { fileToCanvas } from '../lib/imageOps'
import { analyzePassport, renderPassport, defaultAdjust, UserError } from '../lib/passport'
import { buildPassportSheet } from '../lib/sheet'
import SheetActions from './SheetActions.vue'

const props = defineProps({ initialCount: { type: Number, default: 8 } })

const count = ref(props.initialCount)
const phase = ref('pick') // pick | working | done | error
const step = ref(0)
const errorMsg = ref('')
const adj = reactive(defaultAdjust())
const photoUrl = ref('')
const sheetUrl = ref('')
const checks = ref([])
const showAdjust = ref(false)
let state = null
const sheetCanvas = ref(null)
const photoCanvas = ref(null)
const fileInput = ref(null)

const STEPS = [
  ['Crop face to 1.3 × 1.7 inch', 'ముఖం మధ్యలో కత్తిరించడం'],
  ['Make background plain', 'బ్యాక్‌గ్రౌండ్ శుభ్రం'],
  ['Smooth skin (face kept same)', 'చర్మం మృదువు'],
  ['Fix brightness & colour', 'కాంతి & రంగు సరిచేయడం'],
  ['Create 4 × 6 inch sheet', '4 × 6 షీట్'],
  ['Arrange photos', 'ఫోటోలు అమర్చడం'],
  ['Add thin border', 'సన్నని బార్డర్'],
  ['Final check', 'చివరి తనిఖీ'],
]

const paint = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 16)))

function pick() {
  fileInput.value?.click()
}

async function onFile(e) {
  const file = e.target.files && e.target.files[0]
  e.target.value = ''
  if (!file) return
  phase.value = 'working'
  step.value = 0
  errorMsg.value = ''
  resetAdjust()
  try {
    await paint()
    const canvas = await fileToCanvas(file)
    state = markRaw(
      await analyzePassport(canvas, async (n) => {
        step.value = n
        await paint()
      }),
    )
    for (const n of [5, 6, 7, 8]) {
      step.value = n
      await paint()
    }
    render()
    step.value = 9
    phase.value = 'done'
  } catch (err) {
    console.error(err)
    errorMsg.value =
      err instanceof UserError ? err.message : 'Something went wrong while processing this photo. Please try another photo.'
    phase.value = 'error'
  }
}

function render() {
  if (!state) return
  const out = renderPassport(state, adj)
  const sheet = buildPassportSheet(out.canvas, count.value)
  photoCanvas.value = markRaw(out.canvas)
  sheetCanvas.value = markRaw(sheet)
  checks.value = [
    ...out.checks,
    { ok: true, text: `Sheet 4 × 6 inch at 600 DPI with ${count.value} photos and thin borders` },
  ]
  photoUrl.value = out.canvas.toDataURL('image/jpeg', 0.92)
  sheetUrl.value = sheet.toDataURL('image/jpeg', 0.85)
}

let raf = 0
function scheduleRender() {
  if (phase.value !== 'done') return
  cancelAnimationFrame(raf)
  raf = requestAnimationFrame(render)
}
watch(adj, scheduleRender, { deep: true })
watch(count, scheduleRender)
onBeforeUnmount(() => cancelAnimationFrame(raf))

// Colour / black & white stays as chosen for the next photos too.
// Black & white photos get a white background by default.
function resetAdjust() {
  const bw = adj.bw
  Object.assign(adj, defaultAdjust(), { bw, bg: bw ? '#ffffff' : 'auto' })
}

function setBw(on) {
  if (adj.bw === on) return
  adj.bw = on
  if (on && adj.bg === 'auto') adj.bg = '#ffffff'
  else if (!on && adj.bg === '#ffffff') adj.bg = 'auto'
}

const BGS = [
  { v: 'auto', label: 'Curtain', style: 'background: linear-gradient(135deg,#6fcf9f,#4fa673)' },
  { v: '#ffffff', label: 'White', style: 'background:#fff' },
  { v: '#cfe6ff', label: 'Blue', style: 'background:#cfe6ff' },
]
</script>

<template>
  <section class="stack">
    <div class="row" style="justify-content: space-between">
      <h2 style="margin: 4px 0">Passport photos <span class="te" style="display: inline">పాస్‌పోర్ట్ ఫోటోలు</span></h2>
      <div class="seg" role="group" aria-label="Number of photos">
        <button :class="{ on: count === 4 }" @click="count = 4">4pp</button>
        <button :class="{ on: count === 8 }" @click="count = 8">8pp</button>
      </div>
    </div>
    <div class="row" style="justify-content: flex-end">
      <div class="seg" role="group" aria-label="Colour or black and white">
        <button :class="{ on: !adj.bw }" @click="setBw(false)">🎨 Colour <span class="te" style="display: inline">· రంగు</span></button>
        <button :class="{ on: adj.bw }" @click="setBw(true)">⚫ Black &amp; White <span class="te" style="display: inline">· నలుపు తెలుపు</span></button>
      </div>
    </div>

    <input ref="fileInput" class="hidden-input" type="file" accept="image/*" @change="onFile" />

    <!-- pick -->
    <div v-if="phase === 'pick' || phase === 'error'" class="card stack">
      <button class="btn primary big" @click="pick">
        📷 Choose photo
        <span class="te" style="color: #dfe9ff; display: inline">· ఫోటో ఎంచుకోండి</span>
      </button>
      <p class="muted" style="margin: 0; font-size: 14px">
        Use the photo taken in front of the green curtain. Everything else is automatic:
        face centred, background made plain, skin smoothed, colour fixed, {{ count }} photos placed on a 4 × 6 sheet.
      </p>
      <div v-if="phase === 'error'" class="error">{{ errorMsg }}</div>
    </div>

    <!-- working -->
    <div v-if="phase === 'working'" class="card">
      <ul class="steps">
        <li v-for="(s, i) in STEPS" :key="i" :class="{ done: step > i + 1, now: step === i + 1 }">
          <span class="dot">
            <template v-if="step > i + 1">✓</template>
            <span v-else-if="step === i + 1" class="spinner" style="width: 14px; height: 14px; border-width: 2px"></span>
            <template v-else>{{ i + 1 }}</template>
          </span>
          <span>{{ s[0] }} <span class="te" style="display: inline">· {{ s[1] }}</span></span>
        </li>
      </ul>
    </div>

    <!-- done -->
    <div v-if="phase === 'done'" class="result-grid">
      <div class="stack">
        <div class="sheet-preview"><img :src="sheetUrl" alt="4 x 6 sheet preview" /></div>
        <SheetActions :canvas="sheetCanvas" :name="`passport-${count}pp`" />
      </div>

      <div class="stack">
        <div class="card stack">
          <div class="row" style="align-items: flex-start">
            <img :src="photoUrl" alt="Passport photo" style="width: 130px; height: 170px; border: 1px solid #222" />
            <div class="stack" style="flex: 1; gap: 6px">
              <strong>Final check <span class="te" style="display: inline">· చివరి తనిఖీ</span></strong>
              <ul class="checks">
                <li v-for="(c, i) in checks" :key="i">
                  <span :class="c.ok ? 'ok' : 'bad'">{{ c.ok ? '✓' : '!' }}</span>
                  <span>{{ c.text }}</span>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div class="card stack">
          <button class="btn" @click="showAdjust = !showAdjust">
            {{ showAdjust ? 'Hide' : 'Adjust' }} (optional) <span class="te" style="display: inline">· సరిచేయండి</span>
          </button>
          <template v-if="showAdjust">
            <div class="field">
              <label>Zoom <span class="muted">{{ Math.round(adj.zoom * 100) }}%</span></label>
              <input v-model.number="adj.zoom" type="range" min="0.8" max="1.3" step="0.01" />
            </div>
            <div class="field">
              <label>Move up / down</label>
              <input v-model.number="adj.moveY" type="range" min="-0.15" max="0.15" step="0.005" />
            </div>
            <div class="field">
              <label>Move left / right</label>
              <input v-model.number="adj.moveX" type="range" min="-0.15" max="0.15" step="0.005" />
            </div>
            <div class="field">
              <label>Brightness <span class="muted">{{ adj.brightness > 0 ? '+' : '' }}{{ Math.round(adj.brightness * 100) }}</span></label>
              <input v-model.number="adj.brightness" type="range" min="-1" max="1" step="0.05" />
            </div>
            <label class="row" style="font-weight: 600">
              <input v-model="adj.smooth" type="checkbox" style="width: 22px; height: 22px" />
              Skin smoothing
            </label>
            <div class="field">
              <label>Background colour</label>
              <div class="swatches">
                <button
                  v-for="b in BGS"
                  :key="b.v"
                  class="swatch"
                  :class="{ on: adj.bg === b.v }"
                  :style="b.style"
                  @click="adj.bg = b.v"
                >
                  {{ b.label }}
                </button>
                <input :value="adj.bg.startsWith('#') ? adj.bg : '#ffffff'" @input="adj.bg = $event.target.value" type="color" class="swatch" title="Other colour" style="padding: 2px; width: 52px" />
              </div>
            </div>
            <button class="btn small" @click="resetAdjust">Reset</button>
          </template>
        </div>

        <button class="btn primary big" @click="pick">
          📷 Next photo <span class="te" style="color: #dfe9ff; display: inline">· తదుపరి ఫోటో</span>
        </button>
      </div>
    </div>
  </section>
</template>
