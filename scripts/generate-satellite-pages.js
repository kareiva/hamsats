// Post-build step: generate a static HTML page per satellite at
// dist/satellite/<NORAD_ID>/index.html from the built dist/index.html, each with
// its own title, description, canonical URL, social tags, structured data and
// crawlable content. Also adds the satellite link list to the homepage.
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
} = require('./lib/seo-data');

const DIST_DIR = path.join(__dirname, '../dist');
const MAX_DESCRIPTION = 160;

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function mhz(hz) {
  return hz ? `${(hz / 1e6).toFixed(3)} MHz` : '';
}

function isActive(tx) {
  return tx.alive && tx.status === 'active';
}

/** Order: active first, then transceivers (have an uplink), then by downlink frequency. */
function sortTransmitters(transmitters) {
  return [...transmitters].sort((a, b) =>
    Number(isActive(b)) - Number(isActive(a)) ||
    Number(Boolean(b.uplink_low)) - Number(Boolean(a.uplink_low)) ||
    (a.downlink_low || Infinity) - (b.downlink_low || Infinity)
  );
}

/** Pick the transmitter most useful to a ham for the meta description. */
function pickHeadlineTransmitter(transmitters) {
  const active = transmitters.filter(isActive);
  const isFm = (tx) => /FM/.test(tx.mode || '') || /FM/.test(tx.uplink_mode || '');
  const isRepeater = (tx) => /repeater|transponder/i.test(tx.description || '');
  const transceivers = active.filter((tx) => tx.uplink_low && tx.downlink_low);

  return (
    transceivers.find((tx) => isFm(tx) && isRepeater(tx)) ||
    transceivers.find(isFm) ||
    transceivers.find(isRepeater) ||
    transceivers[0] ||
    active.find((tx) => tx.downlink_low) ||
    null
  );
}

function frequencySummary(tx) {
  if (!tx) return '';
  const mode = tx.mode ? ` (${tx.mode})` : '';
  if (tx.uplink_low && tx.downlink_low) {
    return `Uplink ${mhz(tx.uplink_low)}, downlink ${mhz(tx.downlink_low)}${mode}.`;
  }
  return `Downlink ${mhz(tx.downlink_low)}${mode}.`;
}

function buildDescription(name, catalogNumber, transmitters) {
  const freq = frequencySummary(pickHeadlineTransmitter(transmitters));
  const candidates = [
    `Track ${name} live: real-time position, footprint and upcoming passes over your location. ${freq}`,
    `Track ${name} live: position, footprint and passes over your location. ${freq}`,
    `Live ${name} tracker with passes over your location. ${freq}`,
    `Track ${name} (NORAD ${catalogNumber}) live: real-time position, footprint and upcoming passes over your location.`,
  ];
  const fit = candidates.find((c) => c.trim().length <= MAX_DESCRIPTION);
  return (fit || candidates[candidates.length - 1]).trim();
}

function buildTitle(name) {
  return `${name} Tracker – Live Position, Passes & Frequencies | HamSats`;
}

function transmitterTable(name, transmitters) {
  if (transmitters.length === 0) {
    return `<p>No transmitter data is currently listed for ${escapeHtml(name)} in the SatNOGS database.</p>`;
  }
  const rows = sortTransmitters(transmitters)
    .map((tx) => {
      const status = isActive(tx) ? 'active' : escapeHtml(tx.status || 'inactive');
      const mode = [tx.uplink_mode, tx.mode].filter(Boolean);
      const modeText = mode.length === 2 && mode[0] !== mode[1] ? `${mode[0]} / ${mode[1]}` : (tx.mode || tx.uplink_mode || '');
      return `<tr><td>${escapeHtml(tx.description || '')}</td><td>${mhz(tx.uplink_low)}</td>` +
        `<td>${mhz(tx.downlink_low)}</td><td>${escapeHtml(modeText)}</td><td>${status}</td></tr>`;
    })
    .join('\n');
  return `<table>
<thead><tr><th>Transmitter</th><th>Uplink</th><th>Downlink</th><th>Mode</th><th>Status</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`;
}

function satelliteBody(sat, transmitters, isFm) {
  const name = escapeHtml(sat.name);
  const fmText = isFm
    ? ` ${name} has active FM transmitters and appears in the HamSats FM filter for handheld radio operators.`
    : '';
  return `<main class="prerender">
      <p><a href="/">HamSats</a> › ${name}</p>
      <h1>${name} satellite tracker</h1>
      <p>Follow ${name} (NORAD catalog number ${sat.catalogNumber}) in real time: its current position,
        radio footprint, line of sight from your location and upcoming passes with AOS/EOS times,
        elevation and azimuth.${fmText}</p>
      <h2>${name} frequencies</h2>
      ${transmitterTable(sat.name, transmitters)}
      <p>Orbital elements from CelesTrak; transmitter data from the SatNOGS DB.</p>
      <p><a href="/">See all amateur radio satellites on HamSats</a></p>
      <noscript><p>The interactive tracker needs JavaScript enabled.</p></noscript>
    </main>`;
}

function satelliteLinks(satellites) {
  const items = satellites
    .map((sat) => `<li><a href="${satellitePagePath(sat.catalogNumber)}">${escapeHtml(sat.name)}</a></li>`)
    .join('\n');
  return `<h2>Tracked amateur radio satellites</h2>\n<ul class="satellites">\n${items}\n</ul>`;
}

function setMeta(html, attr, key, value) {
  const re = new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`);
  if (!re.test(html)) throw new Error(`Template is missing <meta ${attr}="${key}">`);
  return html.replace(re, `$1${escapeHtml(value)}$2`);
}

function replaceOrFail(html, re, replacement, label) {
  if (!re.test(html)) throw new Error(`Template is missing ${label}`);
  return html.replace(re, () => replacement);
}

function renderSatellitePage(template, sat, transmitters, isFm) {
  const title = buildTitle(sat.name);
  const description = buildDescription(sat.name, sat.catalogNumber, transmitters);
  const url = satellitePageUrl(sat.catalogNumber);

  let html = template;
  html = replaceOrFail(html, /<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(title)}</title>`, '<title>');
  html = setMeta(html, 'name', 'description', description);
  html = replaceOrFail(html, /<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">`, 'canonical link');
  html = setMeta(html, 'property', 'og:url', url);
  html = setMeta(html, 'property', 'og:title', title);
  html = setMeta(html, 'property', 'og:description', description);
  html = setMeta(html, 'name', 'twitter:url', url);
  html = setMeta(html, 'name', 'twitter:title', title);
  html = setMeta(html, 'name', 'twitter:description', description);

  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description,
    url,
    isPartOf: { '@type': 'WebSite', name: 'HamSats', url: `${SITE_URL}/` },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'HamSats', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: sat.name, item: url },
      ],
    },
  };
  html = replaceOrFail(
    html,
    /(<script type="application\/ld\+json" id="structured-data">)[\s\S]*?(<\/script>)/,
    `<script type="application/ld+json" id="structured-data">\n${JSON.stringify(structuredData, null, 2).replace(/</g, '\\u003c')}\n    </script>`,
    'structured data block'
  );

  html = replaceOrFail(
    html,
    /<!--prerender:start-->[\s\S]*?<!--prerender:end-->/,
    `<!--prerender:start-->${satelliteBody(sat, transmitters, isFm)}<!--prerender:end-->`,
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
    const transmitters = loadTransmitters(sat.catalogNumber);
    const html = renderSatellitePage(template, sat, transmitters, fmLookup[sat.catalogNumber] === true);
    const outDir = path.join(DIST_DIR, 'satellite', sat.catalogNumber);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'index.html'), html);
  });

  console.log(`Generated ${satellites.length} satellite pages in ${path.join(DIST_DIR, 'satellite')}`);
}

main();
