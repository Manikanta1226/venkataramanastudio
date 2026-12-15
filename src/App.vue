<script setup>
import { ref, onMounted, watchEffect } from 'vue'
import PassportFlow from './components/PassportFlow.vue'
import AadhaarFlow from './components/AadhaarFlow.vue'
import A4Flow from './components/A4Flow.vue'
import { preloadModels } from './lib/models'
import { installPrompt, install, updateReady, startOffline } from './pwa'

const mode = ref(null) // null | 'pp' | 'aadhaar' | 'a4'
const ppCount = ref(8)
const modelState = ref('loading') // loading | ready | error

function loadModels() {
  modelState.value = 'loading'
  preloadModels()
    .then(() => (modelState.value = 'ready'))
    .catch(() => (modelState.value = 'error'))
    .finally(startOffline) // after the models, so they are not downloaded twice
}
onMounted(loadModels)

// Switch to a newly deployed version only on the home screen, never in the middle of a job.
watchEffect(() => {
  if (updateReady.value && !mode.value) location.reload()
})

function openPP(n) {
  ppCount.value = n
  mode.value = 'pp'
}
</script>

<template>
  <header class="topbar">
    <button v-if="mode" class="btn small" @click="mode = null">← Home</button>
    <h1>Studio Photo Maker</h1>
    <span v-if="modelState === 'loading'" class="row muted" style="font-size: 13px">
      <span class="spinner" style="width: 16px; height: 16px; border-width: 2px"></span> Preparing…
    </span>
  </header>

  <main class="wrap">
    <section v-if="!mode" class="stack home">
      <p class="muted center" style="margin: 8px 0 4px">
        Choose what to make
        <span class="te">ఏమి తయారు చేయాలో ఎంచుకోండి</span>
      </p>
      <div class="tiles">
        <button class="tile" @click="openPP(4)">
          <span class="tile-art four"><i v-for="n in 4" :key="n"></i></span>
          <span class="tile-title">4 Passport Photos<span class="te">4 పాస్‌పోర్ట్ ఫోటోలు</span></span>
          <span class="tile-sub">4pp · 1.3 × 1.7 in · 4 × 6 sheet</span>
        </button>
        <button class="tile" @click="openPP(8)">
          <span class="tile-art eight"><i v-for="n in 8" :key="n"></i></span>
          <span class="tile-title">8 Passport Photos<span class="te">8 పాస్‌పోర్ట్ ఫోటోలు</span></span>
          <span class="tile-sub">8pp · 1.3 × 1.7 in · 4 × 6 sheet</span>
        </button>
        <button class="tile" @click="mode = 'aadhaar'">
          <span class="tile-art card"><i></i><i></i></span>
          <span class="tile-title">Aadhaar Card<span class="te">ఆధార్ కార్డ్</span></span>
          <span class="tile-sub">Front + back · card size · 4 × 6 sheet</span>
        </button>
        <button class="tile" @click="mode = 'a4'">
          <span class="tile-art a4"><i></i><i></i><i></i></span>
          <span class="tile-title">Photos on A4<span class="te">A4 పేజీలో ఫోటోలు</span></span>
          <span class="tile-sub">1 to 5 photos · colour or B&amp;W · PDF</span>
        </button>
      </div>
      <div v-if="modelState === 'error'" class="error">
        Could not load the photo tools. Check the internet connection.
        <button class="btn small" style="margin-left: 8px" @click="loadModels">Try again</button>
      </div>
      <button v-if="installPrompt" class="btn" style="align-self: center" @click="install">
        ⤓ Install app <span class="te" style="display: inline">· యాప్ ఇన్‌స్టాల్</span>
      </button>
      <p class="muted center" style="font-size: 13px">
        Photos are processed on this device only and are never uploaded.
      </p>
    </section>

    <PassportFlow v-else-if="mode === 'pp'" :initial-count="ppCount" />
    <AadhaarFlow v-else-if="mode === 'aadhaar'" />
    <A4Flow v-else-if="mode === 'a4'" />
  </main>
</template>

<style scoped>
.tiles { display: grid; grid-template-columns: 1fr; gap: 14px; }
@media (min-width: 720px) { .tiles { grid-template-columns: repeat(2, 1fr); } }
.tile {
  display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center;
  background: var(--card); border: 2px solid var(--line); border-radius: 18px; padding: 22px 16px;
  cursor: pointer; color: var(--ink);
}
.tile:hover, .tile:focus-visible { border-color: var(--accent); outline: none; }
.tile-title { font-size: 21px; font-weight: 700; }
.tile-sub { font-size: 13px; color: var(--muted); }
.tile-art {
  width: 96px; height: 144px; background: #fff; border: 1px solid #cfd6de; border-radius: 4px;
  display: grid; padding: 8px; gap: 5px; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
}
.tile-art i { background: #7fcfa8; border: 1px solid #333; border-radius: 1px; }
.tile-art.four, .tile-art.eight { grid-template-columns: 1fr 1fr; grid-template-rows: repeat(4, 1fr); }
.tile-art.card { grid-template-rows: 1fr 1fr; padding: 26px 8px; gap: 8px; }
.tile-art.a4 { width: 102px; grid-template-columns: 1fr 1fr; grid-template-rows: 1.2fr 1fr; }
.tile-art.a4 i { background: #cfe0f7; border-color: #7b93b5; }
.tile-art.a4 i:first-child { grid-column: 1 / 3; }
.tile-art.card i { background: #eef1f4; border-color: #9aa5b1; }
</style>
