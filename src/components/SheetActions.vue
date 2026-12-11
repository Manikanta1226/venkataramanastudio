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
    JPEG, 4 × 6 inch at 600 DPI (2400 × 3600 px). Only the sheet is printed, at exact 4 × 6 size.
  </p>
  <details class="print-help">
    <summary>🖨 Printer settings: Colour + Photo paper (one-time setup)</summary>
    <p><b>Set once on the computer</b> (then every print uses it automatically):</p>
    <ol>
      <li>Windows <b>Start → Settings → Bluetooth &amp; devices → Printers &amp; scanners</b> → click your printer.</li>
      <li>Open <b>Printing preferences</b>.</li>
      <li>Set <b>Paper / Media type = Photo paper</b> (e.g. "Glossy photo paper"),
        <b>Paper size = 4 × 6 in (10 × 15 cm)</b>, <b>Colour = Colour</b>, <b>Quality = Best / High</b>.</li>
      <li>Click <b>Apply → OK</b>.</li>
    </ol>
    <p><b>In the print window</b> check: Colour = <b>Colour</b>, Paper size = <b>4 × 6</b>, Margins = <b>None</b>,
      Scale = <b>100 / Actual size</b>. To change paper type for one print only, click
      <b>"Print using system dialog"</b> (or press Ctrl + Shift + P) → Preferences.</p>
    <p class="muted">A website is not allowed to choose the paper type or colour mode by itself. Only the printer settings above can, which is why they are set once on the computer.</p>
  </details>
</template>
