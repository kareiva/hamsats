// Fetch amateur-radio TLEs from CelesTrak into public/amateur.txt.
//
// Usage: node scripts/fetch-satellites.js [--fallback-to-local]
//   --fallback-to-local  On any failure (network, timeout, bad response), keep the
//                        existing public/amateur.txt and exit successfully. Used by
//                        `npm run build` so an offline or rate-limited build still works.
const fs = require('fs');
const path = require('path');
const https = require('https');

const URL = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=amateur&FORMAT=tle';
const OUTPUT = path.join(__dirname, '../public/amateur.txt');
const TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 5;

const fallbackToLocal = process.argv.includes('--fallback-to-local');

function fetch(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, (res) => {
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects >= MAX_REDIRECTS) {
          reject(new Error('Too many redirects'));
          return;
        }
        fetch(new globalThis.URL(res.headers.location, url).toString(), redirects + 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode} ${res.statusMessage}`));
        return;
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve(data));
      res.on('error', reject);
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`Timed out after ${TIMEOUT_MS / 1000}s`)));
    req.on('error', reject);
  });
}

/**
 * Count well-formed name / line 1 / line 2 records. CelesTrak sometimes answers
 * 200 with a plain-text notice (e.g. when rate limited), which must not
 * overwrite the local copy.
 */
function countTleRecords(data) {
  const lines = data.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  let count = 0;
  for (let i = 0; i + 2 < lines.length; i++) {
    if (/^1 \d{5}/.test(lines[i + 1]) && /^2 \d{5}/.test(lines[i + 2]) && !/^[12] \d{5}/.test(lines[i])) {
      count++;
      i += 2;
    }
  }
  return count;
}

async function main() {
  console.log('Fetching TLE data from Celestrak...');
  const data = await fetch(URL);

  const count = countTleRecords(data);
  if (count === 0) {
    const preview = data.trim().split('\n')[0].slice(0, 120);
    throw new Error(`Response contained no TLE records${preview ? `: "${preview}"` : ''}`);
  }

  fs.writeFileSync(OUTPUT, data);
  console.log(`Wrote ${count} satellites to ${path.relative(process.cwd(), OUTPUT)}`);
}

main().catch((error) => {
  if (fallbackToLocal && fs.existsSync(OUTPUT)) {
    const local = countTleRecords(fs.readFileSync(OUTPUT, 'utf8'));
    console.warn(`Warning: could not fetch TLE data (${error.message}).`);
    console.warn(`Continuing with the local ${path.relative(process.cwd(), OUTPUT)} (${local} satellites).`);
    process.exit(0);
  }
  console.error('Error:', error.message);
  process.exit(1);
});
