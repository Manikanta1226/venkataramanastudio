<script setup>
import { ref, reactive, markRaw, computed } from 'vue'
import { fileToCanvas } from '../lib/imageOps'
import { detectCardQuad, warpCard, enhanceCard, buildAadhaarSheet } from '../lib/aadhaar'
import CornerEditor from './CornerEditor.vue'
import SheetActions from './SheetActions.vue'

const sides = reactive({
  front: { label: 'Front side', te: 'ముందు వైపు', canvas: null, url: '', quad: null, card: null, cardUrl: '', busy: false },
  back: { label: 'Back side', te: 'వెనుక వైపు', canvas: null, url: '', quad: null, card: null, cardUrl: '', busy: false },
})
const enhance = ref(true)
const sheetCanvas = ref(null)
const sheetUrl = ref('')
const inputEls = {}

function pick(key) {
  inputEls[key]?.click()
}

async function onFile(key, e) {
  const file = e.target.files && e.target.files[0]
  e.target.value = ''
  if (!file) return
  const s = sides[key]
  s.busy = true
  try {
    const c = await fileToCanvas(file, 2400)
    s.canvas = markRaw(c)
    s.url = c.toDataURL('image/jpeg', 0.85)
    s.quad = detectCardQuad(c)
    updateCard(key)
  } finally {
    s.busy = false
  }
}

function updateCard(key) {
  const s = sides[key]
  if (!s.canvas || !s.quad) return
  let card = warpCard(s.canvas, s.quad)
  if (enhance.value) card = enhanceCard(card)
  s.card = markRaw(card)
  s.cardUrl = card.toDataURL('image/jpeg', 0.85)
  updateSheet()
}

function rotate(key) {
  const s = sides[key]
  // turn the card 90° clockwise by moving the corner roles
  s.quad = [s.quad[3], s.quad[0], s.quad[1], s.quad[2]]
  updateCard(key)
}

function swap() {
  for (const k of ['canvas', 'url', 'quad', 'card', 'cardUrl']) {
    const t = sides.front[k]
    sides.front[k] = sides.back[k]
    sides.back[k] = t
  }
  updateSheet()
}

function updateSheet() {
  if (!sides.front.card && !sides.back.card) {
    sheetCanvas.value = null
    sheetUrl.value = ''
    return
  }
  const sheet = buildAadhaarSheet(sides.front.card, sides.back.card)
  sheetCanvas.value = markRaw(sheet)
  sheetUrl.value = sheet.toDataURL('image/jpeg', 0.85)
}

function toggleEnhance() {
  enhance.value = !enhance.value
  updateCard('front')
  updateCard('back')
}

const ready = computed(() => sides.front.card && sides.back.card)
</script>

<template>
  <section class="stack">
    <h2 style="margin: 4px 0">Aadhaar card <span class="te" style="display: inline">ఆధార్ కార్డ్</span></h2>
    <p class="muted" style="margin: 0">
      Take a photo of the front and the back of the card. The card is found automatically; if a blue corner is not exactly on the card corner, drag it
      (1 = top-left of the card). The card is straightened and printed at real card size.
    </p>

    <div class="result-grid">
      <div class="stack">
        <div v-for="key in ['front', 'back']" :key="key" class="card stack">
          <div class="row" style="justify-content: space-between">
            <strong>{{ sides[key].label }} <span class="te" style="display: inline">· {{ sides[key].te }}</span></strong>
            <span v-if="sides[key].busy" class="spinner"></span>
          </div>
          <input :ref="(el) => (inputEls[key] = el)" class="hidden-input" type="file" accept="image/*" @change="onFile(key, $event)" />
          <button v-if="!sides[key].canvas" class="btn primary big" @click="pick(key)">
            📷 Choose {{ key }} photo
          </button>
          <template v-else>
            <CornerEditor
              v-model="sides[key].quad"
              :src="sides[key].url"
              :width="sides[key].canvas.width"
              :height="sides[key].canvas.height"
              @change="updateCard(key)"
            />
            <div class="row">
              <button class="btn small" @click="rotate(key)">⟳ Rotate</button>
              <button class="btn small" @click="pick(key)">Change photo</button>
            </div>
            <img v-if="sides[key].cardUrl" :src="sides[key].cardUrl" alt="Straightened card" style="border: 1px solid #ccc; border-radius: 6px" />
          </template>
        </div>
      </div>

      <div class="stack">
        <div class="sheet-preview">
          <img v-if="sheetUrl" :src="sheetUrl" alt="4 x 6 sheet preview" />
          <p v-else class="muted center" style="padding: 40px 10px">The 4 × 6 sheet appears here</p>
        </div>
        <SheetActions :canvas="sheetCanvas" name="aadhaar" />
        <div class="row">
          <button class="btn small" :disabled="!ready" @click="swap">⇅ Swap front / back</button>
          <label class="row" style="font-weight: 600; font-size: 14px">
            <input type="checkbox" :checked="enhance" style="width: 20px; height: 20px" @change="toggleEnhance" />
            Clean card (remove marks &amp; dust, white paper, dark text)
          </label>
        </div>
      </div>
    </div>
  </section>
</template>
