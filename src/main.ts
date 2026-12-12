import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { hasSatellitePage, satellitePagePath } from './components/map/utils/seo'

import './assets/main.css'

// Legacy links (/?id=<NORAD_ID>) redirect to the satellite's own static page.
const legacyId = new URLSearchParams(window.location.search).get('id');

if (window.location.pathname === '/' && legacyId && hasSatellitePage(legacyId)) {
  window.location.replace(satellitePagePath(legacyId) + window.location.hash);
} else {
  const app = createApp(App)

  app.use(router)

  app.mount('#app')
}
