/* Outlines for the towns OpenStreetMap has no boundary polygon for, so that every town of the selector
 * can be shown with its edge. Two villages have a mapped polygon; the rest are traced round the built-up
 * area (OpenStreetMap buildings through Overpass, ODbL), and marked approximate.
 *
 *   node scripts/build-town-outlines.mjs      (after build-city-boundaries.mjs)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CITIES } from '../lib/cities.mjs';

const out = fileURLToPath(new URL('../public/city-boundaries.json', import.meta.url));
const result = JSON.parse(readFileSync(out, 'utf8'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const round = value => Math.round(value * 1e5) / 1e5;
const HEADERS = { 'User-Agent': 'cavi-maps-boundary-build' };
const MAPPED = { 'Нау': 32561826, 'Рушан': 339538970 };
const CELL = 110; // metres
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
// Saved after every town, so a broken run is simply started again; delete an entry to trace it anew.
const save = () => writeFileSync(out, JSON.stringify(result));

async function overpass(query) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const response = await fetch(SERVERS[attempt % SERVERS.length], { method: 'POST', headers: HEADERS, body: new URLSearchParams({ data: query }) }).catch(() => null);
    await sleep(3000);
    // A mirror may answer 200 with a page that is not the data asked for: that counts as no answer.
    const elements = response?.ok ? (await response.json().catch(() => null))?.elements : null;
    if (elements) return elements;
    console.log('wait', response?.status ?? 'no connection');
    await sleep(10000 * (attempt + 1));
  }
  throw new Error('Overpass did not answer');
}

/** The edge of the built-up cells joined to the town's middle: buildings are marked on a grid, grown by
 * two cells so that yards and streets join up, and the outer side of the largest block near the centre traced. */
function trace(points, city) {
  const kx = 111320 * Math.cos(city.lat * Math.PI / 180), ky = 110540;
  const cells = new Set();
  for (const [lat, lon] of points) {
    const x = Math.floor((lon - city.lon) * kx / CELL), y = Math.floor((lat - city.lat) * ky / CELL);
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) if (Math.abs(dx) + Math.abs(dy) < 4) cells.add(`${x + dx},${y + dy}`);
  }
  const seen = new Set();
  let best = null, score = 0;
  for (const start of cells) {
    if (seen.has(start)) continue;
    const block = [start];
    seen.add(start);
    for (let i = 0; i < block.length; i++) {
      const [x, y] = block[i].split(',').map(Number);
      for (const next of [`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`]) if (cells.has(next) && !seen.has(next)) { seen.add(next); block.push(next) }
    }
    // Large and near the centre wins.
    const gap = Math.min(...block.map(cell => Math.hypot(...cell.split(',').map(Number)))) * CELL;
    const value = block.length / (1 + (gap / 800) ** 2);
    if (value > score) { score = value; best = new Set(block) }
  }
  if (!best) return null;
  // Cell sides with nothing on the other side, walked anticlockwise, make closed rings; the longest is the outside.
  const edges = new Map();
  const add = (a, b) => { const list = edges.get(a); if (list) list.push(b); else edges.set(a, [b]) };
  for (const cell of best) {
    const [x, y] = cell.split(',').map(Number);
    if (!best.has(`${x},${y - 1}`)) add(`${x},${y}`, `${x + 1},${y}`);
    if (!best.has(`${x + 1},${y}`)) add(`${x + 1},${y}`, `${x + 1},${y + 1}`);
    if (!best.has(`${x},${y + 1}`)) add(`${x + 1},${y + 1}`, `${x},${y + 1}`);
    if (!best.has(`${x - 1},${y}`)) add(`${x},${y + 1}`, `${x},${y}`);
  }
  let outer = [];
  while (edges.size) {
    const first = edges.keys().next().value;
    const ring = [first];
    for (let at = first; edges.has(at);) {
      const list = edges.get(at), next = list.pop();
      if (!list.length) edges.delete(at);
      ring.push(next);
      at = next;
      if (at === first) break;
    }
    if (ring.length > outer.length) outer = ring;
  }
  // Staircases smoothed by taking the middle of each step, then straight runs dropped.
  const corners = outer.slice(0, -1).map(key => key.split(',').map(Number));
  const middles = corners.map(([x, y], i) => [(x + corners[(i + 1) % corners.length][0]) / 2, (y + corners[(i + 1) % corners.length][1]) / 2]);
  const kept = middles.filter((p, i) => {
    const a = middles[(i - 1 + middles.length) % middles.length], b = middles[(i + 1) % middles.length];
    return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) > 1e-9;
  });
  const line = kept.map(([x, y]) => [round(city.lon + x * CELL / kx), round(city.lat + y * CELL / ky)]);
  return { type: 'Polygon', coordinates: [[...line, line[0]]] };
}

for (const city of CITIES) {
  if (!Number.isFinite(city.r) || result[city.name]) continue;
  if (MAPPED[city.name]) {
    const { elements } = await (await fetch(`https://api.openstreetmap.org/api/0.6/way/${MAPPED[city.name]}/full.json`, { headers: HEADERS })).json();
    const nodes = new Map(elements.filter(e => e.type === 'node').map(e => [e.id, [round(e.lon), round(e.lat)]]));
    result[city.name] = { type: 'Polygon', coordinates: [elements.find(e => e.type === 'way').nodes.map(id => nodes.get(id))] };
    save();
    console.log('mapped', city.name);
    continue;
  }
  const around = `(around:${Math.round(city.r * 111000 * 1.1)},${city.lat},${city.lon})`;
  const found = await overpass(`[out:json][timeout:120];way["building"]${around};out center qt;`);
  const shape = trace(found.map(way => [way.center.lat, way.center.lon]), city);
  if (!shape) { console.log('none', city.name, found.length); continue }
  result[city.name] = { ...shape, approximate: true };
  save();
  console.log('traced', city.name, found.length, 'buildings,', shape.coordinates[0].length, 'points');
}
save();
console.log(Object.keys(result).length, 'outlines');
