<script setup>
import { ref, computed, watch, markRaw, onBeforeUnmount } from 'vue'
import { fileToCanvas } from '../lib/imageOps'
import { analyzePassport, renderPassport, defaultAdjust, UserError } from '../lib/passport'
import { buildPassportSheet } from '../lib/sheet'
import SheetActions from './SheetActions.vue'

const props = defineProps({ initialCount: { type: Number, default: 8 } })

const MAX_PEOPLE = 4

const count = ref(props.initialCount) // places used on the sheet: 4 or 8
const phase = ref('pick') // pick | working | done | error
const step = ref(0)
const errorMsg = ref('')
const showAdjust = ref(false)
const bw = ref(false) // for new photos; each customer can then be changed separately
const sheetUrl = ref('')
const sheetCanvas = ref(null)
const fileInput = ref(null)

// One entry per customer on this sheet: { id, state, adj, copies, canvas, url, checks }
const people = ref([])
const current = ref(0)
const person = computed(() => people.value[current.value])
const used = computed(() => people.value.reduce((n, p) => n + p.copies, 0))
let nextId = 1
let adding = false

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

function pick(add) {
  adding = add
  fileInput.value?.click()
}

const newAdjust = (on) => ({ ...defaultAdjust(), bw: on, bg: on ? '#ffffff' : 'auto' })

async function onFile(e) {
  const file = e.target.files && e.target.files[0]
  e.target.value = ''
  if (!file) return
  const keep = adding && people.value.length > 0
  phase.value = 'working'
  step.value = 0
  errorMsg.value = ''
  try {
    await paint()
    const canvas = await fileToCanvas(file)
    const state = markRaw(
      await analyzePassport(canvas, async (n) => {
        step.value = n
        await paint()
      }),
    )
    for (const n of [5, 6, 7, 8]) {
      step.value = n
      await paint()
    }
    const p = { id: nextId++, state, adj: newAdjust(bw.value), copies: 1, canvas: null, url: '', checks: [] }
    renderPhoto(p)
    people.value = keep ? [...people.value, p] : [p]
    current.value = people.value.length - 1
    sharePlaces()
    phase.value = 'done'
  } catch (err) {
    console.error(err)
    errorMsg.value =
      err instanceof UserError ? err.message : 'Something went wrong while processing this photo. Please try another photo.'
    // a bad extra photo must not lose the customers already on the sheet
    phase.value = keep ? 'done' : 'error'
  }
}

function renderPhoto(p) {
  const out = renderPassport(p.state, p.adj)
  p.canvas = markRaw(out.canvas)
  p.checks = out.checks
  p.url = out.canvas.toDataURL('image/jpeg', 0.92)
}

function renderSheet() {
  const sheet = buildPassportSheet(people.value.flatMap((p) => Array(p.copies).fill(p.canvas)))
  sheetCanvas.value = markRaw(sheet)
  sheetUrl.value = sheet.toDataURL('image/jpeg', 0.85)
}

/** Share the places on the sheet equally, e.g. 8 places, 3 customers: 3 + 3 + 2. */
function sharePlaces() {
  const n = people.value.length
  people.value.forEach((p, i) => (p.copies = Math.floor(count.value / n) + (i < count.value % n ? 1 : 0)))
  renderSheet()
}

function setCopies(p, n) {
  p.copies = n
  renderSheet()
}

function removePerson(i) {
  people.value = people.value.filter((_, k) => k !== i)
  current.value = Math.min(current.value, people.value.length - 1)
  errorMsg.value = ''
  sharePlaces()
}

// Redraw when a setting of the selected customer changes (not when another one is selected).
const pending = new Set()
let raf = 0
watch(
  () => person.value && { p: person.value, adj: JSON.stringify(person.value.adj) },
  (now, before) => {
    if (!now || !before || now.p !== before.p || now.adj === before.adj) return
    pending.add(now.p)
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
      pending.forEach(renderPhoto)
      pending.clear()
      renderSheet()
    })
  },
)
watch(count, () => people.value.length && sharePlaces())
onBeforeUnmount(() => cancelAnimationFrame(raf))

function resetAdjust() {
  Object.assign(person.value.adj, newAdjust(person.value.adj.bw))
}

// Black & white photos get a white background by default.
function setBw(on) {
  bw.value = on
  const adj = person.value?.adj
  if (!adj || adj.bw === on) return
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
        <button :class="{ on: !(person ? person.adj.bw : bw) }" @click="setBw(false)">🎨 Colour <span class="te" style="display: inline">· రంగు</span></button>
        <button :class="{ on: person ? person.adj.bw : bw }" @click="setBw(true)">⚫ Black &amp; White <span class="te" style="display: inline">· నలుపు తెలుపు</span></button>
      </div>
    </div>

    <input ref="fileInput" class="hidden-input" type="file" accept="image/*" @change="onFile" />

    <!-- pick -->
    <div v-if="phase === 'pick' || phase === 'error'" class="card stack">
      <button class="btn primary big" @click="pick(false)">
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
    <div v-if="phase === 'done' && errorMsg" class="error">This photo was not added. {{ errorMsg }}</div>
    <div v-if="phase === 'done'" class="result-grid">
      <div class="stack">
        <div class="sheet-preview"><img :src="sheetUrl" alt="4 x 6 sheet preview" /></div>
        <SheetActions :canvas="sheetCanvas" :name="`passport-${count}pp`" />
      </div>

      <div class="stack">
        <div class="card stack">
          <strong>
            Customers on this sheet <span class="te" style="display: inline">· ఈ షీట్‌లో కస్టమర్లు</span>
          </strong>
          <template v-if="people.length > 1">
            <div v-for="(p, i) in people" :key="p.id" class="row person" :class="{ on: i === current }">
              <button class="face" :aria-pressed="i === current" @click="current = i">
                <img :src="p.url" :alt="`Customer ${i + 1}`" /> {{ i + 1 }}
              </button>
              <span class="copies">
                <button class="btn small" :disabled="p.copies <= 1" :aria-label="`Fewer photos of customer ${i + 1}`" @click="setCopies(p, p.copies - 1)">−</button>
                <b>{{ p.copies }}</b>
                <button class="btn small" :disabled="used >= count" :aria-label="`More photos of customer ${i + 1}`" @click="setCopies(p, p.copies + 1)">+</button>
              </span>
              <button class="btn small" :aria-label="`Remove customer ${i + 1}`" @click="removePerson(i)">✕</button>
            </div>
            <p class="muted" style="margin: 0; font-size: 13px">
              {{ used }} of {{ count }} places used. Tap a photo to select that customer; Adjust and Colour / Black &amp; White
              change only the selected one.
            </p>
          </template>
          <button v-if="people.length < MAX_PEOPLE" class="btn" @click="pick(true)">
            ＋ Add another customer <span class="te" style="display: inline">· మరో కస్టమర్</span>
          </button>
        </div>

        <div class="card stack">
          <div class="row" style="align-items: flex-start">
            <img :src="person.url" alt="Passport photo" style="width: 130px; height: 170px; border: 1px solid #222" />
            <div class="stack" style="flex: 1; gap: 6px">
              <strong>Final check <span class="te" style="display: inline">· చివరి తనిఖీ</span></strong>
              <ul class="checks">
                <li v-for="(c, i) in person.checks" :key="i">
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
              <label>Zoom <span class="muted">{{ Math.round(person.adj.zoom * 100) }}%</span></label>
              <input v-model.number="person.adj.zoom" type="range" min="0.8" max="1.3" step="0.01" />
            </div>
            <div class="field">
              <label>Move up / down</label>
              <input v-model.number="person.adj.moveY" type="range" min="-0.15" max="0.15" step="0.005" />
            </div>
            <div class="field">
              <label>Move left / right</label>
              <input v-model.number="person.adj.moveX" type="range" min="-0.15" max="0.15" step="0.005" />
            </div>
            <div class="field">
              <label>Brightness <span class="muted">{{ person.adj.brightness > 0 ? '+' : '' }}{{ Math.round(person.adj.brightness * 100) }}</span></label>
              <input v-model.number="person.adj.brightness" type="range" min="-1" max="1" step="0.05" />
            </div>
            <label class="row" style="font-weight: 600">
              <input v-model="person.adj.smooth" type="checkbox" style="width: 22px; height: 22px" />
              Skin smoothing
            </label>
            <div class="field">
              <label>Background colour</label>
              <div class="swatches">
                <button
                  v-for="b in BGS"
                  :key="b.v"
                  class="swatch"
                  :class="{ on: person.adj.bg === b.v }"
                  :style="b.style"
                  @click="person.adj.bg = b.v"
                >
                  {{ b.label }}
                </button>
                <input :value="person.adj.bg.startsWith('#') ? person.adj.bg : '#ffffff'" @input="person.adj.bg = $event.target.value" type="color" class="swatch" title="Other colour" style="padding: 2px; width: 52px" />
              </div>
            </div>
            <button class="btn small" @click="resetAdjust">Reset</button>
          </template>
        </div>

        <button class="btn primary big" @click="pick(false)">
          📷 New sheet (next customer) <span class="te" style="color: #dfe9ff; display: inline">· కొత్త షీట్</span>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.person { padding: 6px; border: 2px solid var(--line); border-radius: 12px; }
.person.on { border-color: var(--accent); }
.face { border: 0; background: none; padding: 0; cursor: pointer; display: flex; align-items: center; gap: 10px; flex: 1; color: var(--ink); font-weight: 600; }
.face img { width: 42px; height: 55px; border: 1px solid #222; }
.copies { display: inline-flex; align-items: center; gap: 8px; }
.copies b { min-width: 16px; text-align: center; }
</style>
