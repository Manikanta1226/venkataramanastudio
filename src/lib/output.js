// Download / print / share helpers for finished sheets.
import { canvasToJpeg } from './imageOps'

export function stampName(prefix, ext = 'jpg') {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${prefix}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`
}

export async function downloadCanvas(canvas, filename) {
  downloadBlob(await canvasToJpeg(canvas), filename)
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function canShareFiles(type = 'image/jpeg') {
  try {
    return !!(navigator.canShare && navigator.canShare({ files: [new File([new Blob(['x'])], type === 'image/jpeg' ? 'x.jpg' : 'x.pdf', { type })] }))
  } catch {
    return false
  }
}

export async function shareCanvas(canvas, filename) {
  await shareBlob(await canvasToJpeg(canvas), filename)
}

export async function shareBlob(blob, filename) {
  const file = new File([blob], filename, { type: blob.type })
  await navigator.share({ files: [file], title: filename })
}

/** Print at exact physical size (4 x 6 inch unless given), no margins. */
export async function printCanvas(canvas, widthIn = 4, heightIn = 6) {
  const blob = await canvasToJpeg(canvas)
  const url = URL.createObjectURL(blob)
  const w = window.open('', '_blank')
  if (!w) {
    alert('Please allow pop-ups to print, or use Download and print the file.')
    return
  }
  w.document.write(`<!doctype html><html><head><title>Print</title>
<style>@page{size:${widthIn}in ${heightIn}in;margin:0}html,body{margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
img{display:block;width:${widthIn}in;height:${heightIn}in}</style></head>
<body><img id="p" src="${url}"></body></html>`)
  w.document.close()
  const img = w.document.getElementById('p')
  const go = () => {
    w.focus()
    w.print()
  }
  if (img.complete) setTimeout(go, 200)
  else img.onload = () => setTimeout(go, 200)
}
