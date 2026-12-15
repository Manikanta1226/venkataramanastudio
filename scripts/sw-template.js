// Service worker: lets the app open without internet, and keeps it up to date.
// Generated at build time (see vite.config.js): __VERSION__ and __FILES__ change
// with every deploy, so browsers notice a new version by themselves.
const VERSION = '__VERSION__'
const FILES = __FILES__
const CACHE = 'studio'
// These never change under the same name: download once, keep until unused.
const permanent = (url) => /^\/(assets|models|wasm)\//.test(url)

async function save(cache, url, options) {
  const res = await fetch(url, options)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  await cache.put(url, res)
}

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      for (const url of FILES.filter(permanent)) if (!(await cache.match(url))) await save(cache, url)
      // the page itself last, so the saved page always has its files
      for (const url of FILES.filter((u) => !permanent(u))) await save(cache, url, { cache: 'reload' })
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      for (const req of await cache.keys()) if (!FILES.includes(new URL(req.url).pathname)) await cache.delete(req)
      await self.clients.claim()
    })(),
  )
})

/** The page: newest from the internet; the saved copy when offline or very slow. */
async function page(request) {
  const saved = await (await caches.open(CACHE)).match('/')
  const online = fetch(request)
  if (!saved) return online
  const slow = new Promise((r) => setTimeout(r, 6000, saved))
  return Promise.race([online.then((r) => (r.ok ? r : saved)).catch(() => saved), slow])
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return
  if (e.request.mode === 'navigate') e.respondWith(page(e.request))
  else if (url.pathname !== '/' && FILES.includes(url.pathname)) { // '/' is the version check: always live
    e.respondWith(
      caches
        .open(CACHE)
        .then((c) => c.match(url.pathname))
        .then((r) => r || fetch(e.request)),
    )
  }
})
