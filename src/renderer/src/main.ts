import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { vTooltip } from './lib/tooltip'
import './assets/main.css'

declare module 'vue' {
  interface GlobalDirectives {
    /** The app's tooltip instead of `title` (see lib/tooltip.ts). */
    vTooltip: typeof vTooltip
  }
}

document.documentElement.dataset.platform = window.api.platform

// The app's font, asked for ahead: found only with the first layout, that one ran with the fallback fonts
// (Windows' take ~10 ms each to load) and everything once more when it came. A page's `preload` link
// doesn't help, `file:` pages load it twice.
void document.fonts.load('1em "Geist Variable"').catch(() => undefined)

createApp(App).use(createPinia()).directive('tooltip', vTooltip).mount('#app')
