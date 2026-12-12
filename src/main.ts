import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { hasSatellitePage, preservePrerenderedContent, satellitePagePath } from './components/map/utils/seo'

import './assets/main.css'

// Legacy links (/?id=<NORAD_ID>) redirect to the satellite's own static page
// (/satellite/<id>/<slug>.html).
const legacyId = new URLSearchParams(window.location.search).get('id');

if (window.location.pathname === '/' && legacyId && hasSatellitePage(legacyId)) {
  window.location.replace(satellitePagePath(legacyId) + window.location.hash);
} else {
  preservePrerenderedContent(document.getElementById('app'))

  const app = createApp(App)

  app.use(router)

  app.mount('#app')
}
