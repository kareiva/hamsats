import { fileURLToPath, URL } from 'node:url'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

// NORAD ID → URL slug for every satellite that gets a static
// /satellite/<id>/<slug>.html page, from the same code that generates the pages.
function satellitePageSlugs(): Record<string, string> {
  const require = createRequire(import.meta.url)
  const { loadSatellites, satelliteSlug } = require('./scripts/lib/seo-data.js')
  const slugs: Record<string, string> = {}
  for (const sat of loadSatellites() as { name: string; catalogNumber: string }[]) {
    slugs[sat.catalogNumber] = satelliteSlug(sat.name, sat.catalogNumber)
  }
  return slugs
}

// After the bundle is written, generate the per-satellite static pages.
function satellitePages(): Plugin {
  return {
    name: 'satellite-pages',
    apply: 'build',
    closeBundle() {
      execFileSync(process.execPath, [fileURLToPath(new URL('./scripts/generate-satellite-pages.js', import.meta.url))], {
        stdio: 'inherit'
      })
    }
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    satellitePages(),
  ],
  define: {
    __SATELLITE_PAGES__: JSON.stringify(satellitePageSlugs())
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  }
})
