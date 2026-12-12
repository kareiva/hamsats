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
  fmSatellites,
  hasPassband,
  satelliteDirPath,
  satellitePagePath,
  satellitePageUrl,
  lastUpdated,
  displayName,
  satelliteTitle,
  orbitFromTle,
  isActive,
  isLinear,
  isFm,
  isTransceiver,
  ctcssTone,
  sortTransmitters,
  pickHeadlineTransmitter,
  dopplerKhz,
  fmChannel,
  FM_PAGE_PATH,
} = require('./lib/seo-data');

const DIST_DIR = path.join(__dirname, '../dist');
const MAX_DESCRIPTION = 160;
const RELATED_COUNT = 8;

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
function relatedSection(sat, satellites, fmSet) {
  const isFmSat = (s) => fmSet.has(s.catalogNumber);
  const wantFm = isFmSat(sat);
  const index = satellites.indexOf(sat);
  const byDistance = satellites
    .filter((s) => s !== sat && isFmSat(s) === wantFm)
    .sort((a, b) => Math.abs(satellites.indexOf(a) - index) - Math.abs(satellites.indexOf(b) - index))
    .slice(0, RELATED_COUNT);
  if (byDistance.length === 0) return '';
  const items = byDistance
    .map((s) => `<li><a href="${satellitePagePath(s)}">${escapeHtml(displayName(s.name, s.catalogNumber))}</a></li>`)
    .join('\n');
  const heading = wantFm ? 'Other FM satellites' : 'More amateur radio satellites';
  const fmLink = wantFm
    ? `\n      <p><a href="${FM_PAGE_PATH}">All FM satellites with frequencies and CTCSS tones</a></p>`
    : '';
  return `<h2>${heading}</h2>\n      <ul class="satellites">\n${items}\n</ul>${fmLink}`;
}

function satelliteBody(sat, satellites, transmitters, orbit, fmSet) {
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
      ${relatedSection(sat, satellites, fmSet)}
      <p><a href="/">See all amateur radio satellites on HamSats</a></p>
      <noscript><p>The interactive tracker needs JavaScript enabled.</p></noscript>
    </main>`;
}

function satelliteLinks(satellites) {
  const items = satellites
    .map((sat) => `<li><a href="${satellitePagePath(sat)}">${escapeHtml(displayName(sat.name, sat.catalogNumber))}</a></li>`)
    .join('\n');
  return `<p><a href="${FM_PAGE_PATH}">FM satellites you can work with a handheld radio – frequencies and CTCSS tones</a></p>\n` +
    `<h2>Tracked amateur radio satellites</h2>\n<ul class="satellites">\n${items}\n</ul>`;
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

/** Rewrite title, description, canonical, social tags, JSON-LD and body of the template. */
function renderPage(template, { title, description, url, imageAlt, structuredData, body }) {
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
    `<script type="application/ld+json" id="structured-data">\n${JSON.stringify(structuredData, null, 2).replace(/</g, '\\u003c')}\n    </script>`,
    'structured data block'
  );
  html = replaceOrFail(
    html,
    /<!--prerender:start-->[\s\S]*?<!--prerender:end-->/,
    `<!--prerender:start-->${body}<!--prerender:end-->`,
    'prerender block'
  );
  return html;
}

function renderSatellitePage(template, sat, satellites, fmSet) {
  const transmitters = loadTransmitters(sat.catalogNumber);
  const orbit = orbitFromTle(sat.tle);
  const title = satelliteTitle(sat.name, sat.catalogNumber);
  const description = buildDescription(sat, transmitters, orbit);
  const url = satellitePageUrl(sat);
  return renderPage(template, {
    title,
    description,
    url,
    imageAlt: `HamSats map tracking ${displayName(sat.name, sat.catalogNumber)} with its footprint and line of sight`,
    structuredData: structuredData(sat, title, description, url),
    body: satelliteBody(sat, satellites, transmitters, orbit, fmSet),
  });
}

// --- FM satellites page ----------------------------------------------------

const FM_TITLE = 'FM Ham Radio Satellites – Frequencies, CTCSS Tones & Passes';

/** IARU satellite band letter for the 2 m / 70 cm segments a handheld covers. */
function bandLetter(hz) {
  if (hz >= 144e6 && hz <= 148e6) return 'V';
  if (hz >= 430e6 && hz <= 440e6) return 'U';
  return null;
}

function inHandheldBands(hz) {
  return bandLetter(hz) !== null;
}

function fmDescription(count) {
  return `${count} active FM amateur radio satellites you can work with a Baofeng or other dual-band handheld: ` +
    'uplink, downlink, CTCSS tone and Doppler shift for each.';
}

/** Rows for the FM table, sorted by display name (numbers in natural order). */
function fmRows(satellites) {
  return fmSatellites(satellites)
    .map(({ sat, tx }) => ({ sat, tx, orbit: orbitFromTle(sat.tle), name: displayName(sat.name, sat.catalogNumber) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/** FM downlinks without an uplink that a 2 m / 70 cm handheld can receive. */
function receiveOnlyRows(satellites) {
  const rows = [];
  satellites.forEach((sat) => {
    loadTransmitters(sat.catalogNumber).forEach((tx) => {
      if (isActive(tx) && !tx.uplink_low && tx.downlink_low && !hasPassband(tx) &&
          /FM/.test(tx.mode || '') && inHandheldBands(tx.downlink_low)) {
        rows.push({ sat, tx, name: displayName(sat.name, sat.catalogNumber) });
      }
    });
  });
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/** Five 5 kHz-step memories covering the Doppler swing, AOS first. */
function dopplerMemories(freqHz, isDownlink) {
  const steps = [10000, 5000, 0, -5000, -10000].map((offset) => (isDownlink ? offset : -offset));
  return steps.map((offset) => mhzValue(freqHz + offset));
}

function fmBody(rows, receiveOnly) {
  const tableRows = rows.map(({ sat, tx, orbit, name }) => {
    const up = bandLetter(tx.uplink_low);
    const down = bandLetter(tx.downlink_low);
    const mode = up && down ? `${up}/${down}` : '';
    const tone = ctcssTone(tx);
    const doppler = orbit && orbit.isLeo ? `±${dopplerKhz(tx.downlink_low, orbit)} kHz` : '';
    const altitude = orbit ? `${km((orbit.perigee + orbit.apogee) / 2)} km` : '';
    return `<tr><td><a href="${satellitePagePath(sat)}">${escapeHtml(name)}</a></td>` +
      `<td>${mode}</td><td>${mhz(tx.uplink_low)}</td><td>${mhz(tx.downlink_low)}</td>` +
      `<td>${tone ? `${tone} Hz` : 'none listed'}</td><td>${doppler}</td><td>${altitude}</td></tr>`;
  }).join('\n');

  // Worked example for the memory-channel tip: prefer SO-50, the classic FM satellite.
  const example = rows.find((r) => r.sat.catalogNumber === '27607') || rows[0];
  let exampleText = '';
  if (example) {
    const short = escapeHtml(example.name.replace(/ \(.*\)$/, ''));
    const downIsUhf = bandLetter(example.tx.downlink_low) === 'U';
    const freq = downIsUhf ? example.tx.downlink_low : example.tx.uplink_low;
    const memories = dopplerMemories(freq, downIsUhf).join(', ');
    exampleText = ` For ${short}, that is ${memories} MHz on the ${downIsUhf ? 'downlink' : 'uplink'}.`;
  }

  const receiveSection = receiveOnly.length
    ? `<h2>FM downlinks you can listen to</h2>
      <p>These FM transmitters have no uplink, but a 2 m / 70 cm handheld can still receive them.</p>
      <table>
<thead><tr><th>Satellite</th><th>Transmitter</th><th>Downlink</th><th>Mode</th></tr></thead>
<tbody>
${receiveOnly.map(({ sat, tx, name }) =>
    `<tr><td><a href="${satellitePagePath(sat)}">${escapeHtml(name)}</a></td>` +
    `<td>${escapeHtml(tx.description || '')}</td><td>${mhz(tx.downlink_low)}</td><td>${escapeHtml(tx.mode)}</td></tr>`).join('\n')}
</tbody>
</table>`
    : '';

  return `<main class="prerender">
      <nav aria-label="Breadcrumb"><a href="/">HamSats</a> › FM satellites</nav>
      <h1>FM amateur radio satellites you can work with a handheld</h1>
      <p>These ${rows.length} satellites carry an active single-channel FM transponder, the easiest way to make
        a contact through space. A dual-band handheld such as a Baofeng UV-5R with a directional antenna,
        like a handheld 2 m / 70 cm Yagi, is enough during a good pass. Open the live map to see when each
        one is next above your horizon.</p>
      <h2>FM satellite frequencies and CTCSS tones</h2>
      <table>
<thead><tr><th>Satellite</th><th>Mode</th><th>Uplink</th><th>Downlink</th><th>CTCSS</th><th>Doppler (downlink)</th><th>Altitude</th></tr></thead>
<tbody>
${tableRows}
</tbody>
</table>
      <p>Mode is the uplink/downlink band: V = 2 m, U = 70 cm. Doppler is the largest shift you will hear on the
        downlink during a pass, calculated from the current orbit.</p>
      <h2>How to work an FM satellite with a Baofeng</h2>
      <ol>
        <li>Program a split memory: transmit on the uplink, receive on the downlink. Set the CTCSS tone on
          transmit only, where the table lists one.</li>
        <li>Correct for Doppler on the 70 cm side, where the shift is about three times larger than on 2 m.
          Store five memories 5 kHz apart and step through them from AOS to LOS: start high on a 70 cm downlink
          and step down, or start low on a 70 cm uplink and step up.${exampleText}</li>
        <li>Set your location on the HamSats map and pick a pass that climbs above about 20° elevation.
          Follow the satellite across the sky with the antenna.</li>
        <li>Listen before you transmit, keep contacts short (callsign and grid locator) and leave room for
          other stations.</li>
      </ol>
      ${receiveSection}
      <p>Frequencies from the SatNOGS DB; orbital elements from CelesTrak. Satellites are listed when SatNOGS
        reports an active FM uplink and downlink. Turn on the FM filter on the map to show only these satellites.</p>
      <p><a href="/">Open the live HamSats tracker</a></p>
      <noscript><p>The interactive tracker needs JavaScript enabled.</p></noscript>
    </main>`;
}

function fmStructuredData(rows, description, url) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': url,
        url,
        name: FM_TITLE,
        description,
        isPartOf: { '@type': 'WebSite', name: 'HamSats', url: `${SITE_URL}/` },
        mainEntity: { '@id': `${url}#list` },
        breadcrumb: { '@id': `${url}#breadcrumb` },
      },
      {
        '@type': 'ItemList',
        '@id': `${url}#list`,
        name: 'FM amateur radio satellites',
        numberOfItems: rows.length,
        itemListElement: rows.map(({ sat, name }, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name,
          url: satellitePageUrl(sat),
        })),
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${url}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'HamSats', item: `${SITE_URL}/` },
          { '@type': 'ListItem', position: 2, name: 'FM satellites', item: url },
        ],
      },
    ],
  };
}

function renderFmPage(template, satellites) {
  const rows = fmRows(satellites);
  const description = fmDescription(rows.length);
  const url = `${SITE_URL}${FM_PAGE_PATH}`;
  return renderPage(template, {
    title: FM_TITLE,
    description,
    url,
    imageAlt: 'HamSats map showing FM amateur radio satellites and their footprints',
    structuredData: fmStructuredData(rows, description, url),
    body: fmBody(rows, receiveOnlyRows(satellites)),
  });
}

function main() {
  const indexPath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(indexPath)) {
    console.error(`${indexPath} not found — run vite build first.`);
    process.exit(1);
  }

  const satellites = loadSatellites();
  const fmSet = new Set(fmSatellites(satellites).map(({ sat }) => sat.catalogNumber));

  // Homepage: add crawlable links to the FM page and every satellite page.
  let template = fs.readFileSync(indexPath, 'utf8');
  template = replaceOrFail(template, /<!--prerender:links-->/, satelliteLinks(satellites), 'prerender links marker');
  fs.writeFileSync(indexPath, template);

  // Clear pages from previous builds so removed satellites don't linger.
  fs.rmSync(path.join(DIST_DIR, 'satellite'), { recursive: true, force: true });

  // Each satellite page is written twice with identical content: the canonical
  // /satellite/<id>/<slug>.html and /satellite/<id>/ (index.html) for older links.
  // Both carry the canonical link to the .html URL.
  satellites.forEach((sat) => {
    const outDir = path.join(DIST_DIR, satelliteDirPath(sat.catalogNumber));
    const html = renderSatellitePage(template, sat, satellites, fmSet);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(DIST_DIR, satellitePagePath(sat)), html);
    fs.writeFileSync(path.join(outDir, 'index.html'), html);
  });
  console.log(`Generated ${satellites.length} satellite pages in ${path.join(DIST_DIR, 'satellite')}`);

  const fmDir = path.join(DIST_DIR, FM_PAGE_PATH);
  fs.mkdirSync(fmDir, { recursive: true });
  fs.writeFileSync(path.join(fmDir, 'index.html'), renderFmPage(template, satellites));
  console.log(`Generated FM satellites page with ${fmSet.size} satellites in ${fmDir}`);

  // 404 fallback for hosts that serve /404.html (GitHub Pages, Netlify, Cloudflare
  // Pages, …): loads the app, which reads the NORAD ID from a mistyped or outdated
  // /satellite/<id>/<slug>.html URL and corrects the address bar. Not indexable.
  let notFound = replaceOrFail(template, /<link rel="canonical" href="[^"]*">\n?/, '', 'canonical link');
  notFound = notFound.replace('<meta name="viewport"', '<meta name="robots" content="noindex">\n    <meta name="viewport"');
  fs.writeFileSync(path.join(DIST_DIR, '404.html'), notFound);
}

main();
