// Shared helpers for the build-time SEO scripts (sitemap + per-satellite pages).
const fs = require('fs');
const path = require('path');

const SITE_URL = 'https://www.hamsats.com';
const PUBLIC_DIR = path.join(__dirname, '../../public');

/** Parse public/amateur.txt into [{ name, catalogNumber }]. */
function loadSatellites() {
  const lines = fs.readFileSync(path.join(PUBLIC_DIR, 'amateur.txt'), 'utf8').split('\n');
  const satellites = [];
  const seen = new Set();

  for (let i = 0; i + 1 < lines.length; i++) {
    const name = lines[i].trim();
    const line1 = lines[i + 1].trim();
    if (!name || !line1.startsWith('1 ')) continue;

    // Same rule as extractCatalogNumber() in src/components/map/utils/satellite.ts
    const match = line1.match(/^\d\s+(\d+)/);
    if (match && !seen.has(match[1])) {
      seen.add(match[1]);
      satellites.push({ name, catalogNumber: match[1] });
    }
    i += 2;
  }

  return satellites;
}

/** Transmitters from public/transponders/<id>.json, or [] if missing. */
function loadTransmitters(catalogNumber) {
  const file = path.join(PUBLIC_DIR, 'transponders', `${catalogNumber}.json`);
  if (!fs.existsSync(file)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function loadFmLookup() {
  const file = path.join(PUBLIC_DIR, 'fm-satellites.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

function satellitePagePath(catalogNumber) {
  return `/satellite/${catalogNumber}/`;
}

function satellitePageUrl(catalogNumber) {
  return `${SITE_URL}${satellitePagePath(catalogNumber)}`;
}

/** Most recent `updated` date (YYYY-MM-DD) among a satellite's transmitters. */
function lastUpdated(transmitters) {
  const dates = transmitters
    .map((tx) => tx.updated)
    .filter(Boolean)
    .sort();
  return dates.length ? dates[dates.length - 1].slice(0, 10) : null;
}

module.exports = {
  SITE_URL,
  loadSatellites,
  loadTransmitters,
  loadFmLookup,
  satellitePagePath,
  satellitePageUrl,
  lastUpdated,
};
