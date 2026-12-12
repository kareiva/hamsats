// Post-build step: generate a static HTML page per satellite at
// dist/satellite/<NORAD_ID>/index.html from the built dist/index.html, each with
// its own title, description, canonical URL, social tags, structured data and
// crawlable content (how to work it, frequencies, orbit, related satellites).
// Also adds the satellite link list to the homepage.
// Runs automatically at the end of `vite build` (see vite.config.ts).
const fs = require('fs');
const path = require('path');
const {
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
} = require('./lib/seo-data');

const DIST_DIR = path.join(__dirname, '../dist');
const MAX_DESCRIPTION = 160;
const RELATED_COUNT = 8;
const SPEED_OF_LIGHT_KM_S = 299792.458;
const EARTH_RADIUS_KM = 6378.137;
const MU_KM3_S2 = 398600.4418;

// --- Formatting ------------------------------------------------------------

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function mhzValue(hz) {
  return (hz / 1e6).toFixed(3);
}

function mhz(hz) {
  return hz ? `${mhzValue(hz)} MHz` : '';
}

/** "145.850 MHz" or "145.850–145.950 MHz" for a passband. */
function mhzRange(low, high) {
  if (!low) return '';
  return high && high !== low ? `${mhzValue(low)}–${mhzValue(high)} MHz` : mhz(low);
}

function km(value) {
  return Math.round(value).toLocaleString('en-US');
}

// --- Transmitter classification -------------------------------------------

function isActive(tx) {
  return tx.alive && tx.status === 'active';
}

/** A passband of 10 kHz or more is a linear transponder, whatever SatNOGS lists as its mode. */
function hasPassband(tx) {
  const width = (low, high) => (low && high ? high - low : 0);
  return width(tx.uplink_low, tx.uplink_high) >= 10000 || width(tx.downlink_low, tx.downlink_high) >= 10000;
}

function isLinear(tx) {
  return hasPassband(tx);
}

/** Single-channel FM (repeaters, digipeaters); passbands tagged FM are linear. */
function isFm(tx) {
  return !hasPassband(tx) && (/FM/.test(tx.mode || '') || /FM/.test(tx.uplink_mode || ''));
}

function isTransceiver(tx) {
  return Boolean(tx.uplink_low && tx.downlink_low);
}

function ctcssTone(tx) {
  const match = (tx.description || '').match(/CTCSS\s*([\d.]+)\s*Hz/i) ||
    (tx.description || '').match(/\b(67(?:\.0)?|71\.9|74\.4|77\.0|88\.5|100\.0|141\.3|151\.4)\s*Hz/i);
  return match ? match[1] : null;
}

/** Order: active first, then transceivers (have an uplink), then by downlink frequency. */
function sortTransmitters(transmitters) {
  return [...transmitters].sort((a, b) =>
    Number(isActive(b)) - Number(isActive(a)) ||
    Number(isTransceiver(b)) - Number(isTransceiver(a)) ||
    (a.downlink_low || Infinity) - (b.downlink_low || Infinity)
  );
}

/** The transmitter most useful to a ham: FM repeater > FM > linear > any uplink > beacon. */
function pickHeadlineTransmitter(transmitters) {
  const active = transmitters.filter(isActive);
  const isRepeater = (tx) => /repeater|transponder/i.test(tx.description || '');
  const transceivers = active.filter(isTransceiver);

  return (
    transceivers.find((tx) => isFm(tx) && isRepeater(tx)) ||
    transceivers.find(isFm) ||
    mergedLinearTransponder(transceivers.filter(isLinear)) ||
    transceivers.find(isRepeater) ||
    transceivers[0] ||
    active.find((tx) => tx.downlink_low) ||
    null
  );
}

/**
 * Linear transponders are often listed as several adjacent segments (QO-100's
 * CW / digimode / SSB sub-bands). Merge the segments sharing the widest
 * segment's bands into one passband; distinct transponders (e.g. V/U and U/V)
 * stay separate.
 */
function mergedLinearTransponder(linear) {
  if (linear.length === 0) return null;
  const width = (tx) => (tx.downlink_high || tx.downlink_low) - tx.downlink_low;
  const widest = [...linear].sort((a, b) => width(b) - width(a))[0];
  const sameBands = linear.filter((tx) =>
    Math.abs(tx.uplink_low - widest.uplink_low) < 1e6 && Math.abs(tx.downlink_low - widest.downlink_low) < 1e6);
  if (sameBands.length === 1) return widest;
  const min = (key) => Math.min(...sameBands.map((tx) => tx[key]));
  const max = (low, high) => Math.max(...sameBands.map((tx) => tx[high] || tx[low]));
  return {
    ...widest,
    description: 'linear transponder',
    uplink_low: min('uplink_low'),
    uplink_high: max('uplink_low', 'uplink_high'),
    downlink_low: min('downlink_low'),
    downlink_high: max('downlink_low', 'downlink_high'),
  };
}

/** Largest Doppler shift (Hz) seen by a ground station, for a circular-ish LEO orbit. */
function maxDopplerHz(freqHz, orbit) {
  const radius = EARTH_RADIUS_KM + (orbit.perigee + orbit.apogee) / 2;
  const speed = Math.sqrt(MU_KM3_S2 / radius); // km/s
  const radialAtHorizon = speed * (EARTH_RADIUS_KM / radius);
  return (freqHz * radialAtHorizon) / SPEED_OF_LIGHT_KM_S;
}

function dopplerKhz(freqHz, orbit) {
  return (maxDopplerHz(freqHz, orbit) / 1000).toFixed(1);
}

// --- Text ------------------------------------------------------------------

function isGeostationary(orbit) {
  return Boolean(orbit && orbit.orbitType.startsWith('geostationary'));
}

/** Short name used in headings and sentences: the OSCAR number if there is one. */
function shortName(sat) {
  const full = displayName(sat.name, sat.catalogNumber);
  const match = full.match(/^([A-Z]{1,3}-\d{1,3}) \(/);
  return match ? match[1] : full;
}

function frequencySummary(tx) {
  if (!tx) return '';
  if (isTransceiver(tx) && isFm(tx)) {
    const tone = ctcssTone(tx);
    return `FM repeater: uplink ${mhz(tx.uplink_low)}${tone ? ` (CTCSS ${tone} Hz)` : ''}, downlink ${mhz(tx.downlink_low)}.`;
  }
  if (isTransceiver(tx) && isLinear(tx)) {
    return `Linear transponder: uplink ${mhzRange(tx.uplink_low, tx.uplink_high)}, downlink ${mhzRange(tx.downlink_low, tx.downlink_high)}.`;
  }
  const mode = tx.mode ? ` (${tx.mode})` : '';
  if (isTransceiver(tx)) {
    return `Uplink ${mhz(tx.uplink_low)}, downlink ${mhz(tx.downlink_low)}${mode}.`;
  }
  return `Downlink ${mhz(tx.downlink_low)}${mode}.`;
}

function orbitSummary(orbit) {
  if (!orbit) return '';
  const type = orbit.orbitType.replace(/ \(.*\)$/, '');
  const alt = orbit.isLeo
    ? `about ${km((orbit.perigee + orbit.apogee) / 2)} km up`
    : `${km(orbit.perigee)}–${km(orbit.apogee)} km`;
  return `${type[0].toUpperCase()}${type.slice(1)}, ${alt}, ${orbit.period.toFixed(0)}-minute orbit.`;
}

function buildDescription(sat, transmitters, orbit) {
  const name = displayName(sat.name, sat.catalogNumber);
  const short = shortName(sat);
  const extra = frequencySummary(pickHeadlineTransmitter(transmitters)) || orbitSummary(orbit);
  if (isGeostationary(orbit)) {
    const geo = [
      `${name} position, footprint and antenna pointing from your location. ${extra}`,
      `${short} position and antenna pointing from your location. ${extra}`,
    ];
    const fitGeo = geo.find((c) => c.trim().length <= MAX_DESCRIPTION);
    if (fitGeo) return fitGeo.trim();
  }
  const candidates = [
    `Track ${name} live: real-time position, footprint and upcoming passes over your location. ${extra}`,
    `Track ${name} live: position, footprint and passes over your location. ${extra}`,
    `Track ${short} live: position, footprint and passes over your location. ${extra}`,
    `Live ${short} tracker with passes over your location. ${extra}`,
    `Track ${name} (NORAD ${sat.catalogNumber}) live: real-time position, footprint and upcoming passes over your location.`,
  ];
  const fit = candidates.find((c) => c.trim().length <= MAX_DESCRIPTION);
  return (fit || candidates[candidates.length - 1]).trim();
}

/** "How to work / receive" paragraph built from the headline transmitter. */
function operatingSection(sat, transmitters, orbit) {
  const tx = pickHeadlineTransmitter(transmitters);
  if (!tx) return '';
  const short = escapeHtml(shortName(sat));
  const description = tx.description ? ` (${escapeHtml(tx.description)})` : '';
  const sentences = [];

  if (isTransceiver(tx) && isFm(tx)) {
    const tone = ctcssTone(tx);
    sentences.push(`${short} has an FM voice repeater${description}. Transmit on ${mhz(tx.uplink_low)}` +
      `${tone ? ` with a ${tone} Hz CTCSS tone` : ''} and listen on ${mhz(tx.downlink_low)}.`);
    if (orbit && orbit.isLeo) {
      sentences.push('A dual-band handheld such as a Baofeng with a directional antenna is enough for most passes.');
      sentences.push(`Doppler shift moves the ${mhz(tx.downlink_low)} downlink by up to about ±${dopplerKhz(tx.downlink_low, orbit)} kHz ` +
        `and the uplink by about ±${dopplerKhz(tx.uplink_low, orbit)} kHz during a pass, so retune the higher-frequency side in 5 kHz steps.`);
    }
  } else if (isTransceiver(tx) && isLinear(tx)) {
    // SatNOGS' invert flag is reliable when set, but often missing on inverting transponders.
    const invert = tx.invert ? 'an inverting' : 'a';
    const label = tx.description === 'linear transponder' ? '' : description;
    sentences.push(`${short} carries ${invert} linear transponder${label} for SSB, CW and narrowband digital modes: uplink ` +
      `${mhzRange(tx.uplink_low, tx.uplink_high)}, downlink ${mhzRange(tx.downlink_low, tx.downlink_high)}.`);
    if (orbit && orbit.isLeo) {
      sentences.push(`Expect up to about ±${dopplerKhz(tx.downlink_low, orbit)} kHz of Doppler shift on the downlink, ` +
        'so full-duplex operation with Doppler correction works best.');
    }
  } else if (isTransceiver(tx)) {
    sentences.push(`${short} accepts ${escapeHtml(tx.uplink_mode || tx.mode || '')} on ${mhz(tx.uplink_low)} and ` +
      `transmits ${escapeHtml(tx.mode || '')} on ${mhz(tx.downlink_low)}${description}.`);
  } else {
    sentences.push(`No active uplink is listed for ${short}, but you can receive its ${escapeHtml(tx.mode || '')} ` +
      `signal on ${mhz(tx.downlink_low)}${description}.`);
    if (orbit && orbit.isLeo) {
      sentences.push(`Doppler shift moves it by up to about ±${dopplerKhz(tx.downlink_low, orbit)} kHz during a pass.`);
    }
  }

  const heading = isTransceiver(tx) ? `How to work ${short}` : `How to receive ${short}`;
  return `<h2>${heading}</h2>\n      <p>${sentences.join(' ')}</p>`;
}

function transmitterTable(sat, transmitters) {
  const short = escapeHtml(shortName(sat));
  if (transmitters.length === 0) {
    return `<h2>${short} frequencies</h2>\n      <p>No transmitter data is currently listed for ${short} in the SatNOGS database.</p>`;
  }
  const rows = sortTransmitters(transmitters)
    .map((tx) => {
      const status = isActive(tx) ? 'active' : escapeHtml(tx.status || 'inactive');
      const modes = [tx.uplink_mode, tx.mode].filter(Boolean);
      const modeText = modes.length === 2 && modes[0] !== modes[1] ? `${modes[0]} / ${modes[1]}` : (tx.mode || tx.uplink_mode || '');
      return `<tr><td>${escapeHtml(tx.description || '')}</td><td>${mhzRange(tx.uplink_low, tx.uplink_high)}</td>` +
        `<td>${mhzRange(tx.downlink_low, tx.downlink_high)}</td><td>${escapeHtml(modeText)}</td><td>${status}</td></tr>`;
    })
    .join('\n');
  return `<h2>${short} frequencies</h2>
      <table>
<thead><tr><th>Transmitter</th><th>Uplink</th><th>Downlink</th><th>Mode</th><th>Status</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`;
}

function orbitSection(sat, orbit) {
  const short = escapeHtml(shortName(sat));
  const items = [`<li>NORAD catalog number: ${sat.catalogNumber}</li>`];
  if (orbit) {
    if (orbit.intlDesignator) {
      items.push(`<li>International designator: ${orbit.intlDesignator} (launched ${orbit.launchYear})</li>`);
    }
    items.push(`<li>Orbit: ${orbit.orbitType}, ${km(orbit.perigee)}–${km(orbit.apogee)} km altitude</li>`);
    items.push(`<li>Inclination: ${orbit.inclination.toFixed(1)}°</li>`);
    items.push(`<li>Orbital period: ${orbit.period.toFixed(1)} minutes (${orbit.revsPerDay.toFixed(1)} orbits per day)</li>`);
  }
  return `<h2>${short} orbit</h2>\n      <ul>\n${items.join('\n')}\n</ul>`;
}

function sourcesNote(orbit, transmitters) {
  const tleDate = orbit && orbit.epoch ? ` (epoch ${orbit.epoch})` : '';
  const txDate = lastUpdated(transmitters);
  const txNote = transmitters.length ? `; transmitter data from the SatNOGS DB${txDate ? ` (updated ${txDate})` : ''}` : '';
  return `<p>Orbital elements from CelesTrak${tleDate}${txNote}. The live map recalculates positions and passes in your browser.</p>`;
}

/** Up to RELATED_COUNT nearby satellites in the list, preferring the same FM status. */
function relatedSection(sat, satellites, fmLookup) {
  const isFmSat = (s) => fmLookup[s.catalogNumber] === true;
  const wantFm = isFmSat(sat);
  const index = satellites.indexOf(sat);
  const byDistance = satellites
    .filter((s) => s !== sat && isFmSat(s) === wantFm)
    .sort((a, b) => Math.abs(satellites.indexOf(a) - index) - Math.abs(satellites.indexOf(b) - index))
    .slice(0, RELATED_COUNT);
  if (byDistance.length === 0) return '';
  const items = byDistance
    .map((s) => `<li><a href="${satellitePagePath(s.catalogNumber)}">${escapeHtml(displayName(s.name, s.catalogNumber))}</a></li>`)
    .join('\n');
  const heading = wantFm ? 'Other FM satellites' : 'More amateur radio satellites';
  return `<h2>${heading}</h2>\n      <ul class="satellites">\n${items}\n</ul>`;
}

function satelliteBody(sat, satellites, transmitters, orbit, fmLookup) {
  const name = escapeHtml(displayName(sat.name, sat.catalogNumber));
  const short = escapeHtml(shortName(sat));
  const headline = pickHeadlineTransmitter(transmitters);
  const hasFmChannel = transmitters.some((tx) => isActive(tx) && isTransceiver(tx) && isFm(tx));
  const fmText = hasFmChannel && !(headline && isFm(headline))
    ? ` ${short} also has an FM channel and appears in the HamSats FM filter.`
    : '';
  const intro = isGeostationary(orbit)
    ? `${name} is geostationary, so it stays at a fixed point in the sky.
        Set your location on the map to see its footprint, whether it is above your horizon and the
        elevation and azimuth to point your dish at.${fmText}`
    : `Follow ${name} in real time: its current position, radio footprint, line of sight from your
        location and upcoming passes with AOS/EOS times, elevation and azimuth.
        Set your location on the map to see when ${short} is next above your horizon.${fmText}`;
  return `<main class="prerender">
      <nav aria-label="Breadcrumb"><a href="/">HamSats</a> › ${name}</nav>
      <h1>${name} satellite tracker</h1>
      <p>${intro}</p>
      ${operatingSection(sat, transmitters, orbit)}
      ${transmitterTable(sat, transmitters)}
      ${orbitSection(sat, orbit)}
      ${sourcesNote(orbit, transmitters)}
      ${relatedSection(sat, satellites, fmLookup)}
      <p><a href="/">See all amateur radio satellites on HamSats</a></p>
      <noscript><p>The interactive tracker needs JavaScript enabled.</p></noscript>
    </main>`;
}

function satelliteLinks(satellites) {
  const items = satellites
    .map((sat) => `<li><a href="${satellitePagePath(sat.catalogNumber)}">${escapeHtml(displayName(sat.name, sat.catalogNumber))}</a></li>`)
    .join('\n');
  return `<h2>Tracked amateur radio satellites</h2>\n<ul class="satellites">\n${items}\n</ul>`;
}

// --- Structured data -------------------------------------------------------

function structuredData(sat, title, description, url) {
  const name = displayName(sat.name, sat.catalogNumber);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebApplication',
        '@id': `${url}#app`,
        name: `${name} Tracker – HamSats`,
        description,
        url,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'Any (web browser)',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        author: { '@type': 'Person', name: 'LY2EN', url: 'https://github.com/kareiva/hamsats' },
      },
      {
        '@type': 'WebPage',
        '@id': url,
        url,
        name: title,
        description,
        isPartOf: { '@type': 'WebSite', name: 'HamSats', url: `${SITE_URL}/` },
        mainEntity: { '@id': `${url}#app` },
        breadcrumb: { '@id': `${url}#breadcrumb` },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${url}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'HamSats', item: `${SITE_URL}/` },
          { '@type': 'ListItem', position: 2, name, item: url },
        ],
      },
    ],
  };
}

// --- Template rewriting ----------------------------------------------------

function setMeta(html, attr, key, value) {
  const re = new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`);
  if (!re.test(html)) throw new Error(`Template is missing <meta ${attr}="${key}">`);
  return html.replace(re, `$1${escapeHtml(value)}$2`);
}

function replaceOrFail(html, re, replacement, label) {
  if (!re.test(html)) throw new Error(`Template is missing ${label}`);
  return html.replace(re, () => replacement);
}

function renderSatellitePage(template, sat, satellites, fmLookup) {
  const transmitters = loadTransmitters(sat.catalogNumber);
  const orbit = orbitFromTle(sat.tle);
  const title = satelliteTitle(sat.name, sat.catalogNumber);
  const description = buildDescription(sat, transmitters, orbit);
  const url = satellitePageUrl(sat.catalogNumber);
  const imageAlt = `HamSats map tracking ${displayName(sat.name, sat.catalogNumber)} with its footprint and line of sight`;

  let html = template;
  html = replaceOrFail(html, /<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(title)}</title>`, '<title>');
  html = setMeta(html, 'name', 'description', description);
  html = replaceOrFail(html, /<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">`, 'canonical link');
  html = setMeta(html, 'property', 'og:url', url);
  html = setMeta(html, 'property', 'og:title', title);
  html = setMeta(html, 'property', 'og:description', description);
  html = setMeta(html, 'property', 'og:image:alt', imageAlt);
  html = setMeta(html, 'name', 'twitter:url', url);
  html = setMeta(html, 'name', 'twitter:title', title);
  html = setMeta(html, 'name', 'twitter:description', description);
  html = setMeta(html, 'name', 'twitter:image:alt', imageAlt);

  html = replaceOrFail(
    html,
    /<script type="application\/ld\+json" id="structured-data">[\s\S]*?<\/script>/,
    `<script type="application/ld+json" id="structured-data">\n${JSON.stringify(structuredData(sat, title, description, url), null, 2).replace(/</g, '\\u003c')}\n    </script>`,
    'structured data block'
  );

  html = replaceOrFail(
    html,
    /<!--prerender:start-->[\s\S]*?<!--prerender:end-->/,
    `<!--prerender:start-->${satelliteBody(sat, satellites, transmitters, orbit, fmLookup)}<!--prerender:end-->`,
    'prerender block'
  );
  return html;
}

function main() {
  const indexPath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(indexPath)) {
    console.error(`${indexPath} not found — run vite build first.`);
    process.exit(1);
  }

  const satellites = loadSatellites();
  const fmLookup = loadFmLookup();

  // Homepage: add crawlable links to every satellite page.
  let template = fs.readFileSync(indexPath, 'utf8');
  template = replaceOrFail(template, /<!--prerender:links-->/, satelliteLinks(satellites), 'prerender links marker');
  fs.writeFileSync(indexPath, template);

  // Clear pages from previous builds so removed satellites don't linger.
  fs.rmSync(path.join(DIST_DIR, 'satellite'), { recursive: true, force: true });

  satellites.forEach((sat) => {
    const outDir = path.join(DIST_DIR, 'satellite', sat.catalogNumber);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'index.html'), renderSatellitePage(template, sat, satellites, fmLookup));
  });

  console.log(`Generated ${satellites.length} satellite pages in ${path.join(DIST_DIR, 'satellite')}`);
}

main();
