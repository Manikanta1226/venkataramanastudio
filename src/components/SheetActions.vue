<script setup>
import { ref } from 'vue'
import { downloadCanvas, printCanvas, shareCanvas, canShareFiles, stampName } from '../lib/output'

const props = defineProps({
  canvas: { type: Object, default: null },
  name: { type: String, required: true },
})
const busy = ref(false)
const shareable = canShareFiles()

async function run(fn) {
  if (!props.canvas || busy.value) return
  busy.value = true
  try {
    await fn(props.canvas, stampName(props.name))
  } catch (e) {
    if (e && e.name !== 'AbortError') console.error(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <button class="btn primary big" :disabled="!canvas || busy" @click="run(downloadCanvas)">
    ⬇ Download sheet <span class="te" style="color: #dfe9ff; display: inline">· డౌన్‌లోడ్</span>
  </button>
  <div class="row">
    <button class="btn" style="flex: 1" :disabled="!canvas || busy" @click="run((c) => printCanvas(c))">
      🖨 Print <span class="te" style="display: inline">· ప్రింట్</span>
    </button>
    <button v-if="shareable" class="btn" style="flex: 1" :disabled="!canvas || busy" @click="run(shareCanvas)">
      ↗ Share <span class="te" style="display: inline">· షేర్</span>
    </button>
  </div>
  <p class="muted" style="margin: 0; font-size: 13px">
    JPEG, 4 × 6 inch at 600 DPI (2400 × 3600 px). Print at 100% / "actual size" on 4 × 6 photo paper.
  </p>
</template>
