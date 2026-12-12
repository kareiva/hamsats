// Page URLs and meta tags for satellite selection.
//
// Satellites listed in public/amateur.txt at build time get a static page at
// /satellite/<NORAD_ID>/ (scripts/generate-satellite-pages.js). Any other
// satellite (e.g. one only present in the live Celestrak feed) falls back to
// the legacy /?id=<NORAD_ID> URL.

const SITE_URL = 'https://www.hamsats.com';

// Keep in sync with index.html.
const HOME_TITLE = 'HamSats – Live Amateur Radio Satellite Tracker & Pass Predictions';
const HOME_DESCRIPTION =
  'Free real-time amateur radio satellite tracker: live positions, footprints and passes over your location, plus FM satellites you can work with a handheld radio.';

const pageIds = new Set<string>(__SATELLITE_PAGE_IDS__);

export function hasSatellitePage(catalogNumber: string): boolean {
  return pageIds.has(catalogNumber);
}

export function satellitePagePath(catalogNumber: string): string {
  return `/satellite/${catalogNumber}/`;
}

/** NORAD ID from a /satellite/<id>/ path, or null. */
export function satelliteIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/satellite\/(\d+)\/?$/);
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

function metaContent(selector: string): string {
  return document.querySelector<HTMLMetaElement>(selector)?.content ?? '';
}

function setMeta(selector: string, value: string) {
  const el = document.querySelector<HTMLMetaElement>(selector);
  if (el) el.content = value;
}

// The statically served page already carries the best meta for its own
// satellite (including frequencies), so restore that rather than overwrite it.
const initialPage = {
  path: window.location.pathname,
  title: document.title,
  description: metaContent('meta[name="description"]'),
};

/** Update title, description, canonical and social tags for the current selection. */
export function updatePageMeta(satellite: { name: string; catalogNumber?: string } | null) {
  const catalogNumber = satellite?.catalogNumber ?? null;
  const path = satelliteUrl(catalogNumber);
  const url = `${SITE_URL}${path}`;

  let title: string;
  let description: string;
  if (!satellite) {
    title = HOME_TITLE;
    description = HOME_DESCRIPTION;
  } else if (path === initialPage.path) {
    title = initialPage.title;
    description = initialPage.description;
  } else {
    title = `${satellite.name} Tracker – Live Position, Passes & Frequencies | HamSats`;
    description = `Track ${satellite.name} live: real-time position, footprint, upcoming passes over your location and amateur radio frequencies.`;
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
}
