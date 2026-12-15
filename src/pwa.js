// Install button, offline copy and automatic updates.
import { ref } from 'vue'

export const installPrompt = ref(null) // set when the browser allows installing
export const updateReady = ref(false) // a newer version is live than the one on screen

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  installPrompt.value = e
})
window.addEventListener('appinstalled', () => (installPrompt.value = null))

export async function install() {
  const p = installPrompt.value
  installPrompt.value = null
  if (p) await p.prompt()
}

const scriptIn = (doc) => doc.querySelector('script[type=module][src]')?.getAttribute('src')

async function checkVersion() {
  try {
    const res = await fetch('/', { cache: 'no-store' })
    if (!res.ok) return
    const live = scriptIn(new DOMParser().parseFromString(await res.text(), 'text/html'))
    if (live && live !== scriptIn(document)) updateReady.value = true
  } catch {
    // offline: keep using the saved version
  }
}

let started = false
export async function startOffline() {
  if (started || !import.meta.env.PROD || !('serviceWorker' in navigator)) return
  started = true
  let last = Date.now()
  // an installed app can stay open for days: look again when it is used
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - last < 60000) return
    last = Date.now()
    navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {})
    checkVersion()
  })
  try {
    await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
  } catch (e) {
    console.warn('Offline use is not available', e)
  }
}
