import { fileURLToPath, URL } from 'node:url'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

// NORAD IDs that get a static /satellite/<id>/ page at build time. Must match
// loadSatellites() in scripts/lib/seo-data.js (both read public/amateur.txt).
function satellitePageIds(): string[] {
  const text = readFileSync(fileURLToPath(new URL('./public/amateur.txt', import.meta.url)), 'utf8')
  const ids = new Set<string>()
  for (const line of text.split('\n')) {
    const match = line.trim().match(/^1\s+(\d+)/)
    if (match) ids.add(match[1])
  }
  return [...ids]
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
    __SATELLITE_PAGE_IDS__: JSON.stringify(satellitePageIds())
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  }
})
