// Shared helpers for the build-time SEO scripts (sitemap + per-satellite pages).
const fs = require('fs');
const path = require('path');

const SITE_URL = 'https://www.hamsats.com';
const PUBLIC_DIR = path.join(__dirname, '../../public');

/** Parse public/amateur.txt into [{ name, catalogNumber, tle: [line1, line2] }]. */
function loadSatellites() {
  const lines = fs.readFileSync(path.join(PUBLIC_DIR, 'amateur.txt'), 'utf8').split('\n');
  const satellites = [];
  const seen = new Set();

  for (let i = 0; i < lines.length; i++) {
    const name = (lines[i] || '').trim();
    const line1 = (lines[i + 1] || '').trim();
    const line2 = (lines[i + 2] || '').trim();
    if (!name || !line1.startsWith('1 ')) continue;

    // Same rule as extractCatalogNumber() in src/components/map/utils/satellite.ts
    const match = line1.match(/^\d\s+(\d+)/);
    if (match && !seen.has(match[1])) {
      seen.add(match[1]);
      satellites.push({ name, catalogNumber: match[1], tle: [line1, line2] });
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

// --- Names -----------------------------------------------------------------

/**
 * Hams search by OSCAR number ("SO-50", "AO-7"), so put it first:
 * "SAUDISAT 1C (SO-50)" → "SO-50 (SAUDISAT 1C)". Other names are unchanged.
 * Keep in sync with displayName() in src/components/map/utils/seo.ts.
 */
// OSCAR numbers CelesTrak's names don't carry, keyed by NORAD ID.
const OSCAR_ALIASES = { '43700': 'QO-100' };

function displayName(name, catalogNumber) {
  const alias = OSCAR_ALIASES[catalogNumber];
  if (alias) return `${alias} (${name})`;
  const match = name.match(/^(.+?)\s*\(([A-Z]{1,3}-\d{1,3})\)$/);
  return match ? `${match[2]} (${match[1]})` : name;
}

/**
 * Longest title variant that fits in ~60 characters (Google's display limit).
 * Keep in sync with satelliteTitle() in src/components/map/utils/seo.ts.
 */
const TITLE_LIMIT = 60;
function satelliteTitle(name, catalogNumber) {
  const n = displayName(name, catalogNumber);
  const variants = [
    `${n} Tracker – Live Position, Passes & Frequencies | HamSats`,
    `${n} Tracker – Live Passes & Frequencies | HamSats`,
    `${n} Satellite Tracker – Passes & Frequencies`,
    `${n} Tracker – Passes & Frequencies`,
    `${n} Tracker | HamSats`,
  ];
  return variants.find((t) => t.length <= TITLE_LIMIT) || variants[variants.length - 1];
}

// --- Orbit -----------------------------------------------------------------

const EARTH_RADIUS_KM = 6378.137;
const MU_KM3_S2 = 398600.4418;

/** Approximate orbit facts from a TLE (fixed-column format). */
function orbitFromTle([line1, line2]) {
  const inclination = parseFloat(line2.slice(8, 16));
  const eccentricity = parseFloat(`0.${line2.slice(26, 33).trim()}`);
  const meanMotion = parseFloat(line2.slice(52, 63)); // revolutions per day
  if (!isFinite(inclination) || !isFinite(eccentricity) || !(meanMotion > 0)) return null;

  const n = (meanMotion * 2 * Math.PI) / 86400; // rad/s
  const semiMajorAxis = Math.cbrt(MU_KM3_S2 / (n * n));
  const perigee = semiMajorAxis * (1 - eccentricity) - EARTH_RADIUS_KM;
  const apogee = semiMajorAxis * (1 + eccentricity) - EARTH_RADIUS_KM;
  const period = 1440 / meanMotion;

  // International designator "74089B" → launch year 1974, launch 089, piece B.
  const designator = line1.slice(9, 17).trim();
  const yy = parseInt(designator.slice(0, 2), 10);
  const launchYear = isFinite(yy) ? (yy < 57 ? 2000 + yy : 1900 + yy) : null;
  const intlDesignator = launchYear ? `${launchYear}-${designator.slice(2)}` : null;

  // TLE epoch "26336.78064391" → year 2026, day-of-year 336.78
  const epochYy = parseInt(line1.slice(18, 20), 10);
  const epochDay = parseFloat(line1.slice(20, 32));
  let epoch = null;
  if (isFinite(epochYy) && isFinite(epochDay)) {
    const year = epochYy < 57 ? 2000 + epochYy : 1900 + epochYy;
    epoch = new Date(Date.UTC(year, 0, 1) + (epochDay - 1) * 86400000).toISOString().slice(0, 10);
  }

  let orbitType;
  if (Math.abs(period - 1436) < 30 && eccentricity < 0.05) orbitType = 'geostationary orbit (GEO)';
  else if (eccentricity > 0.25) orbitType = 'highly elliptical orbit (HEO)';
  else if (apogee < 2000) orbitType = 'low Earth orbit (LEO)';
  else orbitType = 'medium Earth orbit (MEO)';

  return {
    inclination,
    eccentricity,
    period,
    revsPerDay: meanMotion,
    perigee,
    apogee,
    launchYear,
    intlDesignator,
    epoch,
    orbitType,
    isLeo: apogee < 2000,
  };
}

module.exports = {
  SITE_URL,
  loadSatellites,
  loadTransmitters,
  loadFmLookup,
  satellitePagePath,
  satellitePageUrl,
  lastUpdated,
  displayName,
  satelliteTitle,
  orbitFromTle,
};
