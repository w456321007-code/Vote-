/**
 * Generates static verified JSON bundles in client/public/data/ from live CEC endpoints
 * (used by GitHub Actions -> GitHub Pages live deployment).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CecPoller, CITIES_META } from '../server/cecPoller.js';
import { getCityHistory, getRecentEvents } from '../server/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'client', 'public', 'data');
const detailDir = path.join(outDir, 'detail');

fs.mkdirSync(detailDir, { recursive: true });

// Copy official Taiwan 22-county GeoJSON
fs.copyFileSync(
  path.join(rootDir, 'server', 'data', 'taiwan-map.json'),
  path.join(outDir, 'map.json')
);

const poller = new CecPoller();

console.log('[StaticBuild] Polling all 22 cities + Referendum Case 22 from CEC...');
const [cityRes] = await Promise.all([
  poller.pollAllCities({ force: true }),
  poller.pollReferendum({ force: true }),
]);

const cities = poller.getOrderedCities();
const summary = poller.computeNationalSummary();
console.log(
  `[StaticBuild] Loaded ${cities.length} cities | Progress: ${summary.reportedStations}/${summary.totalStations} (${summary.progressPct}%) | CEC: ${summary.latestCecUpdatedAt || 'cached'} | ${cityRes.elapsed || 0}ms`
);

// Fetch all 368 districts (6 at a time to stay fast and respectful)
for (const city of cities) {
  const districts = await poller.pollCityDistricts(city.code, { force: true });
  const detailPayload = {
    city,
    history: getCityHistory(city.code),
    districts,
    serverTime: new Date().toISOString(),
  };
  fs.writeFileSync(
    path.join(detailDir, `${city.code}.json`),
    JSON.stringify(detailPayload),
    'utf-8'
  );
}

const snapshotPayload = {
  election: CITIES_META.election,
  date: CITIES_META.date,
  source: CITIES_META.source,
  mode: 'github-pages',
  summary,
  cities,
  referendum: poller.referendum,
  events: getRecentEvents(30),
  telemetry: {
    ...poller.telemetry,
    status: cities.length > 0 ? 'LIVE' : 'DEGRADED',
  },
  serverTime: new Date().toISOString(),
};

fs.writeFileSync(
  path.join(outDir, 'snapshot.json'),
  JSON.stringify(snapshotPayload),
  'utf-8'
);

console.log('[StaticBuild] Successfully generated client/public/data/snapshot.json + map.json + 22 detail files.');
process.exit(0);
