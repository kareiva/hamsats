// Page URLs, meta tags and structured data for satellite selection.
//
// Satellites listed in public/amateur.txt at build time get a static page at
// /satellite/<NORAD_ID>/<slug>.html (also served at /satellite/<NORAD_ID>/) by
// scripts/generate-satellite-pages.js. Any other satellite (e.g. one only
// present in the live Celestrak feed) falls back to the legacy /?id=<NORAD_ID> URL.

const SITE_URL = 'https://www.hamsats.com';

// Keep in sync with index.html.
const HOME_TITLE = 'HamSats – Live Amateur Radio Satellite Tracker & Pass Predictions';
const HOME_DESCRIPTION =
  'Free real-time amateur radio satellite tracker: live positions, footprints and passes over your location, plus FM satellites you can work with a handheld radio.';

const pageSlugs: Record<string, string> = __SATELLITE_PAGES__;

export function hasSatellitePage(catalogNumber: string): boolean {
  return Object.prototype.hasOwnProperty.call(pageSlugs, catalogNumber);
}

/** Canonical page path, e.g. /satellite/27607/saudisat-1c-so-50.html */
export function satellitePagePath(catalogNumber: string): string {
  return `/satellite/${catalogNumber}/${pageSlugs[catalogNumber]}.html`;
}

/** True on the static FM satellites list page (scripts/generate-satellite-pages.js). */
export function isFmSatellitesPage(): boolean {
  return /^\/fm-satellites\/?$/.test(window.location.pathname);
}

/**
 * NORAD ID from /satellite/<id>, /satellite/<id>/ or /satellite/<id>/<anything>.html,
 * or null. The slug is ignored, so outdated or mistyped names still open the satellite.
 */
export function satelliteIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/satellite\/(\d+)(?:\/(?:[^/]+\.html)?)?$/);
  return match ? match[1] : null;
}

/** NORAD ID requested by the current URL (path takes precedence over ?id=). */
export function requestedSatelliteId(): string | null {
  return satelliteIdFromPath(window.location.pathname) ?? new URLSearchParams(window.location.search).get('id');
}

/** Relative URL to show in the address bar for a satellite (or the homepage). */
export function satelliteUrl(catalogNumber: string | null): string {
  if (!catalogNumber) return '/';
  return hasSatellitePage(catalogNumber)
    ? satellitePagePath(catalogNumber)
    : `/?id=${encodeURIComponent(catalogNumber)}`;
}

// --- Names and titles (keep in sync with scripts/lib/seo-data.js) ----------

// OSCAR numbers CelesTrak's names don't carry, keyed by NORAD ID.
const OSCAR_ALIASES: Record<string, string> = { '43700': 'QO-100' };

/** "SAUDISAT 1C (SO-50)" → "SO-50 (SAUDISAT 1C)"; hams search by OSCAR number. */
export function displayName(name: string, catalogNumber?: string): string {
  const alias = catalogNumber ? OSCAR_ALIASES[catalogNumber] : undefined;
  if (alias) return `${alias} (${name})`;
  const match = name.match(/^(.+?)\s*\(([A-Z]{1,3}-\d{1,3})\)$/);
  return match ? `${match[2]} (${match[1]})` : name;
}

const TITLE_LIMIT = 60;

/** Longest title variant that fits in ~60 characters. */
export function satelliteTitle(name: string, catalogNumber?: string): string {
  const n = displayName(name, catalogNumber);
  const variants = [
    `${n} Tracker – Live Position, Passes & Frequencies | HamSats`,
    `${n} Tracker – Live Passes & Frequencies | HamSats`,
    `${n} Satellite Tracker – Passes & Frequencies`,
    `${n} Tracker – Passes & Frequencies`,
    `${n} Tracker | HamSats`,
  ];
  return variants.find((t) => t.length <= TITLE_LIMIT) ?? variants[variants.length - 1];
}

// --- DOM updates -------------------------------------------------------------

function metaContent(selector: string): string {
  return document.querySelector<HTMLMetaElement>(selector)?.content ?? '';
}

function setMeta(selector: string, value: string) {
  const el = document.querySelector<HTMLMetaElement>(selector);
  if (el) el.content = value;
}

function structuredDataElement(): HTMLScriptElement | null {
  return document.querySelector<HTMLScriptElement>('#structured-data');
}

function buildStructuredData(name: string | null, title: string, description: string, url: string): string {
  const app = {
    '@type': 'WebApplication',
    '@id': `${url}#app`,
    name: name ? `${name} Tracker – HamSats` : 'HamSats',
    description,
    url,
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Any (web browser)',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    author: { '@type': 'Person', name: 'LY2EN', url: 'https://github.com/kareiva/hamsats' },
  };
  const page = {
    '@type': 'WebPage',
    '@id': url,
    url,
    name: title,
    description,
    isPartOf: { '@type': 'WebSite', name: 'HamSats', url: `${SITE_URL}/` },
    mainEntity: { '@id': `${url}#app` },
  };
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': [app, page] });
}

// The statically served page already carries the best meta, structured data
// and prerendered content for its canonical URL, so restore those rather than
// overwrite them with the generic versions built here. Matching on the canonical
// link (not the address bar) means /satellite/<id>/ and <slug>.html count as the
// same page, and the 404 fallback (no canonical) never restores homepage text.
const initialPage = {
  canonicalUrl: document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href ?? null,
  title: document.title,
  description: metaContent('meta[name="description"]'),
  structuredData: structuredDataElement()?.textContent ?? '',
};

/**
 * Keep the static page content (see generate-satellite-pages.js) in the DOM
 * after Vue mounts, so it stays available to screen readers and to crawlers
 * that index the rendered page. Call before mounting the app.
 */
export function preservePrerenderedContent(app: HTMLElement | null) {
  const content = app?.querySelector<HTMLElement>(':scope > main.prerender');
  if (!app || !content) return;
  content.classList.add('visually-hidden');
  app.after(content);
}

/** Update title, description, canonical, social tags and JSON-LD for the current selection. */
export function updatePageMeta(satellite: { name: string; catalogNumber?: string } | null) {
  const catalogNumber = satellite?.catalogNumber ?? null;
  const path = satelliteUrl(catalogNumber);
  const url = `${SITE_URL}${path}`;
  const isInitialPage = url === initialPage.canonicalUrl;

  let title: string;
  let description: string;
  let structuredData: string;
  if (isInitialPage) {
    ({ title, description, structuredData } = initialPage);
  } else if (!satellite) {
    title = HOME_TITLE;
    description = HOME_DESCRIPTION;
    structuredData = buildStructuredData(null, title, description, url);
  } else {
    const name = displayName(satellite.name, catalogNumber ?? undefined);
    title = satelliteTitle(satellite.name, catalogNumber ?? undefined);
    description = `Track ${name} live: real-time position, footprint, upcoming passes over your location and amateur radio frequencies.`;
    structuredData = buildStructuredData(name, title, description, url);
  }

  document.title = title;
  setMeta('meta[name="description"]', description);
  setMeta('meta[property="og:title"]', title);
  setMeta('meta[property="og:description"]', description);
  setMeta('meta[property="og:url"]', url);
  setMeta('meta[name="twitter:title"]', title);
  setMeta('meta[name="twitter:description"]', description);
  setMeta('meta[name="twitter:url"]', url);
  document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.setAttribute('href', url);

  const ld = structuredDataElement();
  if (ld) ld.textContent = structuredData;

  // The prerendered text describes the initially loaded page only.
  document.querySelector<HTMLElement>('body > main.prerender')?.toggleAttribute('hidden', !isInitialPage);
}
