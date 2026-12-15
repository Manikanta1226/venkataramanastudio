import { createApp } from 'vue'
import './style.css'
import App from './App.vue'

createApp(App).mount('#app')

if (import.meta.env.DEV) {
  // test hooks for automated checks during development
  window.__studio = {
    imageOps: () => import('./lib/imageOps.js'),
    passport: () => import('./lib/passport.js'),
    sheet: () => import('./lib/sheet.js'),
    cardfind: () => import('./lib/cardfind.js'),
    a4: () => import('./lib/a4.js'),
    aadhaar: () => import('./lib/aadhaar.js'),
  }
}
