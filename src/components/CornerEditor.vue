<script setup>
// Shows a photo with 4 draggable corner handles (works with finger or mouse).
// A magnifier appears while dragging so the corner can be placed precisely.
import { ref, computed } from 'vue'

const props = defineProps({
  src: { type: String, required: true },
  width: { type: Number, required: true },
  height: { type: Number, required: true },
  modelValue: { type: Array, required: true }, // [TL, TR, BR, BL] in image pixels
})
const emit = defineEmits(['update:modelValue', 'change'])

const svg = ref(null)
const dragging = ref(-1)
const pts = computed(() => props.modelValue)
const r = computed(() => Math.max(props.width, props.height) / 32)
const poly = computed(() => pts.value.map((p) => `${p.x},${p.y}`).join(' '))
const LABELS = ['1', '2', '3', '4']

function toImg(e) {
  const m = svg.value.getScreenCTM().inverse()
  const p = svg.value.createSVGPoint()
  p.x = e.clientX
  p.y = e.clientY
  const q = p.matrixTransform(m)
  return { x: Math.min(props.width, Math.max(0, q.x)), y: Math.min(props.height, Math.max(0, q.y)) }
}

function down(i, e) {
  dragging.value = i
  svg.value.setPointerCapture(e.pointerId)
  e.preventDefault()
}
function move(e) {
  if (dragging.value < 0) return
  const next = pts.value.slice()
  next[dragging.value] = toImg(e)
  emit('update:modelValue', next)
}
function up() {
  if (dragging.value < 0) return
  dragging.value = -1
  emit('change')
}

const loupe = computed(() => {
  if (dragging.value < 0) return null
  const p = pts.value[dragging.value]
  const s = Math.max(props.width, props.height) / 7
  return { vb: `${p.x - s / 2} ${p.y - s / 2} ${s} ${s}`, p, s }
})
</script>

<template>
  <div class="ce">
    <svg
      ref="svg"
      :viewBox="`0 0 ${width} ${height}`"
      class="ce-svg"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="up"
    >
      <image :href="src" :width="width" :height="height" />
      <polygon :points="poly" fill="rgba(31,111,235,0.12)" stroke="#1f6feb" :stroke-width="r / 4" />
      <g v-for="(p, i) in pts" :key="i" @pointerdown="down(i, $event)" style="cursor: grab">
        <circle :cx="p.x" :cy="p.y" :r="r * 1.6" fill="transparent" />
        <circle :cx="p.x" :cy="p.y" :r="r" fill="rgba(255,255,255,0.85)" stroke="#1f6feb" :stroke-width="r / 4" />
        <text :x="p.x" :y="p.y + r * 0.38" text-anchor="middle" :font-size="r * 1.1" font-weight="700" fill="#1f6feb">
          {{ LABELS[i] }}
        </text>
      </g>
    </svg>
    <svg v-if="loupe" class="loupe" :viewBox="loupe.vb">
      <image :href="src" :width="width" :height="height" />
      <polygon :points="poly" fill="none" stroke="#1f6feb" :stroke-width="loupe.s / 150" />
      <line :x1="loupe.p.x - loupe.s / 10" :y1="loupe.p.y" :x2="loupe.p.x + loupe.s / 10" :y2="loupe.p.y" stroke="red" :stroke-width="loupe.s / 200" />
      <line :x1="loupe.p.x" :y1="loupe.p.y - loupe.s / 10" :x2="loupe.p.x" :y2="loupe.p.y + loupe.s / 10" stroke="red" :stroke-width="loupe.s / 200" />
    </svg>
  </div>
</template>

<style scoped>
.ce { position: relative; }
.ce-svg { width: 100%; height: auto; max-height: 60vh; display: block; touch-action: none; user-select: none; background: #222; border-radius: 10px; }
.loupe {
  position: absolute; top: 8px; left: 8px; width: 130px; height: 130px; border-radius: 50%;
  border: 3px solid #fff; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4); background: #222; pointer-events: none;
}
</style>
