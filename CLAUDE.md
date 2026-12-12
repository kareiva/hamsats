# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev          # Start Vite dev server
npm run build        # Refresh TLEs (keeps local public/amateur.txt if the fetch fails), type-check + build for production (also regenerates sitemap/robots.txt and the static SEO pages)
npm run build-only   # Build without type-check
npm run type-check   # Run vue-tsc type checking only
npm run lint         # ESLint with auto-fix

# Data management (run manually when satellite/transponder data needs refreshing)
npm run fetch-satellites            # Fetch TLE data from Celestrak → public/amateur.txt (--fallback-to-local: keep the local copy on failure)
npm run fetch-transponders          # Fetch transmitter data from SatNOGS API → public/transponders/
npm run generate-transponder-lookup # Rebuild FM satellite lookup (public/fm-satellites.json)
npm run generate-seo                # Regenerate sitemap.xml and robots.txt
```

There are no tests in this project.

## Verification

After making changes, only run `npm run lint` and `npm run type-check` (simple syntax/type checking). Do not spin up the dev server, Playwright, or other browser-based verification unless explicitly asked.

## Architecture

Single-page Vue 3 + TypeScript app. The entire UI is one route (`HomeView.vue` → `MapComponent.vue`). No Pinia/Vuex — state lives in `MapComponent.vue` as `ref`s and is passed down via props/emits.

### Map rendering

OpenLayers (`ol`) renders the map with four stacked layers (lowest to highest z-index):

1. **Basemap tile layer** — CARTO Positron (light, borders/labels only, no roads/POI clutter); zoom control is disabled since the app drives zoom programmatically
2. **horizonLayer** (`horizonSource`) — observer's radio horizon circle
3. **lineLayer** (`lineSource`) — line-of-sight arc and orbital path segments
4. **vectorLayer** (`vectorSource`) — satellite icons, horizon footprint polygons, home marker

All map initialization is in `src/components/map/utils/mapSetup.ts`. The `MapLayers` interface (three `VectorSource`s) is passed to every feature class.

### Feature classes (non-Vue)

Plain TypeScript classes that own OpenLayers `Feature` objects and manage their lifecycle:

- **`SatelliteFeature`** — tracks one selected satellite. Manages the satellite icon, its horizon footprint polygon, the curved line-of-sight arc, and the optional 100-minute future path. Updates position every 1 s and path every 10 s via `setInterval`.
- **`SkySatellitesFeature`** — shows up to 10 satellites in the sky when none is selected: currently-visible satellites ranked by longest remaining time above the horizon, padded with the soonest-upcoming satellites down to a minimum of 5. Clickable icons that fire an `onSatelliteClick` callback back into `MapComponent.vue`.
- **`HomeLocationFeature`** — home location pin (draggable via OL `Translate` interaction) and the observer's radio horizon `Circle`.

### Page layout

`App.vue` renders `HeaderBar` (fixed 32px height) followed by `RouterView`. Inside `MapComponent.vue`, `.container` is `height: calc(100vh - 32px)` and uses flex-column: the map (`flex: 1`) fills the space above `StatusBar` at the bottom. `body` has `overflow: hidden`.

The version string in `HeaderBar.vue` is a date (e.g. `v2026-06-15`) bumped automatically to the current date by `scripts/bump-version.js`, which runs as part of `npm run build` (or manually via `npm run bump-version`).

### UI controls (Vue components)

Four overlay panels are mounted inside `MapComponent.vue`. They are pure UI — they emit events up to `MapComponent.vue` rather than touching the map directly:

- **`HomeLocationControl`** — always visible; set/clear home location (geolocation, map click, manual AGL height).
- **`SatelliteSelector`** — always visible; searchable dropdown to pick a satellite; also shows Baofeng/FM filter toggle.
- **`TransmitterInfoControl`** — mounted only when `selectedSatellite && selectedSatelliteCatalogNumber`; shows transmitter data fetched from `/public/transponders/<NORAD_ID>.json`.
- **`UpcomingSatellitesControl`** — mounted only when `!selectedSatellite && homeCoordinates && upcomingVisibleSatellites.length > 0`; shows pass predictions; clicking an entry selects that satellite.

### Coordinate conventions

- TLE propagation uses `tle.js` (`getLatLngObj`, `getSatelliteInfo`) returning `{ lat, lng, height }`.
- OpenLayers uses EPSG:3857; always convert with `fromLonLat([lon, lat])` before adding features.
- Observer coordinates are stored as `{ lat, lon }` (note: `lon` not `lng`).

### Satellite data flow

1. TLE data: fetched from Celestrak (`gp.php?GROUP=amateur&FORMAT=tle`), cached in `localStorage` for 24 hours (`satgazer_amateur_txt`), falling back to `/public/amateur.txt`. The `fetch-satellites` script regenerates that fallback file.
   - CelesTrak blocks or throttles repeated downloads of the same data from one IP (timeouts, HTTP errors, or a 200 response with a plain-text notice instead of TLEs). A failed or rejected fetch during `npm run build` is expected, not a bug: the build falls back to the committed `public/amateur.txt`. To get fresh data anyway, the developer sometimes downloads it through a proxy or VPN, so a changed `amateur.txt` that didn't come from your own fetch is normal. Don't retry the fetch in a loop.
2. Transmitter data: served from pre-fetched `/public/transponders/<NORAD_ID>.json` files (built by `fetch-transponders.js`); falls back to the SatNOGS API at runtime.
3. FM satellite lookup: `/public/fm-satellites.json` — a `Record<catalogNumber, boolean>` mapping. When Baofeng/FM mode is active (`baofengMode` ref), `loadSatellites()` filters the list to only satellites present in this map. Generated by `generate-transponder-lookup.js`.

### Pass prediction

`predictUpcomingVisibleSatellites()` in `MapComponent.vue` iterates over all satellites, simulating positions at 30-second intervals over a 24-hour window, and collects passes where elevation angle > 0°. It runs whenever `homeCoordinates` or the selected satellite changes and its results populate `UpcomingSatellitesControl`.

### Satellite utility (`src/components/map/utils/satellite.ts`)

Re-exports `getLatLngObj` and `getSatelliteInfo` from `tle.js`, plus `extractCatalogNumber(tle1: string)` which parses the NORAD catalog number from TLE line 1 via regex. All feature classes use this instead of importing `tle.js` directly.

### Math utilities (`src/components/map/utils/calculations.ts`)

Five standalone functions used by feature classes — do not reimplement them:

- `isSatelliteVisible` — line-of-sight check from observer to satellite
- `calculateSatelliteInfo` — returns `{ distance, elevationAngle, azimuth }`
- `calculateSatelliteHorizonPoints` — footprint polygon points for a satellite at altitude
- `createCurvedLine` — great-circle quadratic Bézier for the line-of-sight arc
- `calculateHorizonDistance` — radio horizon distance from observer height (km)

### Persistence

All user settings (home location, selected satellite, show-path toggle, Baofeng mode, cached elevation) are stored in `localStorage` via `src/components/map/utils/settings.ts` (`saveSetting` / `loadSetting` / `removeSetting`). The prefix is `satgazer_`.

### Satellite URLs and SEO pages

- `/satellite/<NORAD_ID>/<slug>.html` — canonical URL for a satellite, e.g. `/satellite/27607/saudisat-1c-so-50.html` (slug from `satelliteSlug()` in `scripts/lib/seo-data.js`). `vite build` runs `scripts/generate-satellite-pages.js` (via a plugin in `vite.config.ts`) to write it for every satellite in `public/amateur.txt`, plus an identical `/satellite/<id>/index.html` for older links (canonical points to the `.html`), with its own title, description, canonical, OG/Twitter tags, JSON-LD and crawlable transmitter table inside `#app` (between `<!--prerender:start/end-->` markers; Vue replaces it on mount).
- The app reads only the ID from the path and ignores the slug; `dist/404.html` (noindex, for hosts that serve it) loads the app so a wrong or outdated slug still opens the satellite and the address bar is corrected.
- `?id=<NORAD_ID>` — legacy form. `main.ts` redirects it to the `.html` page when that page exists; otherwise (satellite only in the live Celestrak feed) the app still selects it via the query string.
- `src/components/map/utils/seo.ts` — `satelliteUrl()` picks the URL for a selection (updated via `history.replaceState`), `updatePageMeta()` keeps title/description/canonical in sync. The ID → slug map comes from `__SATELLITE_PAGES__`, injected by `vite.config.ts` from the same `seo-data.js` code, so app and generated files always agree. `updatePageMeta()` keeps the static page's own text when the selection matches the loaded page's canonical link.
- Homepage meta lives in `index.html`; `HOME_TITLE`/`HOME_DESCRIPTION` in `seo.ts` must match it.
- Satellite page text is data-driven: `displayName()` puts the OSCAR number first ("SO-50 (SAUDISAT 1C)"), `satelliteTitle()` picks the longest variant ≤ 60 chars (both duplicated in `scripts/lib/seo-data.js` and `seo.ts` — keep in sync), orbit facts come from the TLE (`orbitFromTle()`), and the "How to work" paragraph from the headline SatNOGS transmitter. Transmitters with a ≥ 10 kHz passband are treated as linear transponders even when SatNOGS tags them FM (QO-100).
- `/fm-satellites/` — static FM list page from the same generator (`renderFmPage()`): satellites with an active single-channel FM uplink+downlink (`fmChannel()` in `seo-data.js`, stricter than `fm-satellites.json`), CTCSS, Doppler, a Baofeng how-to and receive-only FM downlinks. Landing there turns the map's FM filter on for that visit (not saved) and skips restoring the saved satellite selection.
- `preservePrerenderedContent()` (called in `main.ts` before mount) moves the static content out of `#app` and keeps it visually hidden, so screen readers and rendering crawlers still see it; it is hidden once the user selects a different satellite.

## UX / Style rules

Design tokens are defined as CSS custom properties on `:root` in `src/assets/base.css`. Always use these tokens instead of raw values.

**Blue palette** — use `var(--color-primary)` (`#003C88`) for all interactive buttons. `var(--color-primary-hover)` (`#002D66`) for hover. `var(--color-primary-dim)` for secondary/toggle buttons. Never use `#0078d4` or ad-hoc `rgba(0,60,136,…)` — those were the old values this token replaces.

**Spacing** — use the 4-point scale tokens (`--space-1` 4px … `--space-5` 24px) for all gaps, margins between controls, and paddings. Do not introduce new raw pixel values for spacing.

**Borders** — `var(--color-border)` (`#CCC`) for outer panel/input borders; `var(--color-divider)` (`#E8E8E8`) for internal list separators and track backgrounds. Never use raw `#ddd` or `#eee`.

**Danger/destructive** — `var(--color-danger)` (`#8B0000`) for destructive button backgrounds; `var(--color-danger-text)` for the X clear button and error text; `var(--color-danger-bg)` for error message backgrounds. Never use `#dc3545`, `#721c24`, or `#f8d7da`.

**Border-radius** — `var(--radius-md)` (6px) for panels, buttons, and inputs; `var(--radius-sm)` (3px) for inline tags and compact pills. Never use raw `3px` or `4px`.

**Typography** — use `var(--text-ui-size)` (14px) for all UI text; `var(--text-ui-sm-size)` (12px) for tags, secondary info, and mobile status; `var(--text-data-size)` (13px monospace) for StatusBar data readouts. Panel headings are always `font-weight: 600`; body text is `400`. Never use `font-weight: bold` or `font-weight: 500`.

**Panels** — all four overlay controls use `var(--color-panel-bg)` (rgba 255,255,255,0.92) and `var(--color-panel-shadow)` for their background and shadow. All panels share `z-index: 1000` — no panel is elevated above another.

**Responsive widths** — on mobile (≤640px) all panels in the top-right column are `width: 100%` relative to their container. Never set a panel to `50vw` or any fixed viewport width on mobile.

**Transmitter frequency colors** — uplink uses primary-blue tint (`rgba(0,60,136,0.08)` bg, `var(--color-primary)` text); downlink uses green tint (`rgba(0,100,0,0.08)` bg, `#004D00` text). The semantic distinction (TX vs RX) is blue vs green — no other color families.

**FM tag** — tinted inline tag: `rgba(0,60,136,0.15)` background, `var(--color-primary)` text, `--text-ui-sm-size`, `--radius-sm`, `padding: 2px 6px`. Never use a solid-filled badge or the old `#0078d4` color for this tag.

### External APIs used at runtime

- `https://celestrak.org/NORAD/elements/gp.php?GROUP=amateur&FORMAT=tle` — TLE data
- `https://api.open-elevation.com/api/v1/lookup` — elevation for observer location
- `https://db.satnogs.org/api/transmitters/` — fallback transmitter lookup
