/* Boundaries of the towns the city selector knows, from OpenStreetMap through Nominatim (ODbL).
 *
 *   node scripts/build-city-boundaries.mjs
 *
 * Writes public/city-boundaries.json: { "<town name>": { "type": "Polygon"|"MultiPolygon", "coordinates": [...] } }.
 * A town with no administrative or place polygon near its centre is left out; the map then keeps using
 * its plain centre and size. Only the town names go out; one request a second, as Nominatim asks. */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CITIES } from '../lib/cities.mjs';

const out = fileURLToPath(new URL('../public/city-boundaries.json', import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ring = geometry => (geometry.type === 'Polygon' ? geometry.coordinates[0] : geometry.coordinates[0][0]);
function centroid(points) { let x = 0, y = 0; for (const [lon, lat] of points) { x += lon; y += lat } return [x / points.length, y / points.length] }
function round(value) { return Array.isArray(value) ? value.map(round) : Math.round(value * 1e5) / 1e5 }

const result = {};
for (const city of CITIES) {
  if (!Number.isFinite(city.r)) continue;
  let best = null;
  for (const query of [city.name, ...(city.aliases ?? []).slice(0, 1)]) {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&countrycodes=tj&format=jsonv2&polygon_geojson=1&polygon_threshold=0.0003&limit=8`;
    const response = await fetch(url, { headers: { 'User-Agent': 'cavi-maps-boundary-build' } });
    await sleep(1100);
    if (!response.ok) continue;
    for (const hit of await response.json()) {
      const geometry = hit.geojson;
      if (!geometry || !/^(Multi)?Polygon$/.test(geometry.type)) continue;
      const [lon, lat] = centroid(ring(geometry));
      const distance = Math.hypot(lon - city.lon, (lat - city.lat) * 1.3);
      if (distance > city.r * 2.5) continue;
      const admin = hit.category === 'boundary' ? 0 : 1;
      const score = admin * 10 + distance;
      if (!best || score < best.score) best = { score, geometry };
    }
    if (best) break;
  }
  if (best) { result[city.name] = { type: best.geometry.type, coordinates: round(best.geometry.coordinates) }; console.log('ok  ', city.name) }
  else console.log('none', city.name);
}
writeFileSync(out, JSON.stringify(result));
console.log(Object.keys(result).length, 'boundaries written');
