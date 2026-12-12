const fs = require('fs');
const path = require('path');
const {
  SITE_URL,
  loadSatellites,
  loadTransmitters,
  satellitePageUrl,
  lastUpdated,
} = require('./lib/seo-data');

function urlEntry(loc, lastmod) {
  let xml = '  <url>\n';
  xml += `    <loc>${loc}</loc>\n`;
  if (lastmod) xml += `    <lastmod>${lastmod}</lastmod>\n`;
  xml += '  </url>\n';
  return xml;
}

function generateSitemap(satellites) {
  const today = new Date().toISOString().split('T')[0];

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  xml += urlEntry(`${SITE_URL}/`, today);

  // One static page per satellite (built by generate-satellite-pages.js).
  // lastmod reflects the newest transmitter data change, not the build date.
  satellites.forEach((satellite) => {
    const lastmod = lastUpdated(loadTransmitters(satellite.catalogNumber));
    xml += urlEntry(satellitePageUrl(satellite.catalogNumber), lastmod);
  });

  xml += '</urlset>\n';
  return xml;
}

function main() {
  const sitemapPath = path.join(__dirname, '../public/sitemap.xml');

  console.log('Extracting satellite data...');
  const satellites = loadSatellites();
  console.log(`Found ${satellites.length} satellites`);

  console.log('Generating sitemap...');
  fs.writeFileSync(sitemapPath, generateSitemap(satellites));
  console.log(`Sitemap generated at ${sitemapPath}`);
}

main();
