/* NOW OFF BY DEFAULT: run without --narrow it clears every `narrow` and streets keep their full
 * width; scripts/move-houses-off-roads.mjs moves the houses off the asphalt instead. The rest of
 * this note describes --narrow.
 *
 * Keeps the to-scale asphalt off the houses. A street's width comes from its lane count
 * (lib/lanes.mjs), and OpenStreetMap's lanes, or the default for its class, often make a street
 * wider than the gap between the houses along it, so the asphalt ran under their walls.
 *
 * This measures, every 2 m along each street of public/atlas-roads, how far the nearest house of
 * public/atlas-houses stands from its centre line, and where the carriageway with its 0.3 m kerb
 * would reach a wall it records a narrower half width for that stretch (the lowest within 8 m,
 * so the street narrows along the whole house front, never below 1.5 m). The map draws those
 * stretches narrower (lib/lanes.mjs roadPieces); the street keeps its lanes everywhere else.
 * Points inside a house (a passage under a building, or a house mapped over the road) are left
 * out: no width clears them.
 *
 * Each file gets `narrow`: { way: [[from, to, half], ...] } in decimetres along the street. Running
 * it again replaces them, so it is safe after new houses or roads.
 *
 *   node scripts/fit-asphalt-to-houses.mjs [--roads public/atlas-roads] [--houses public/atlas-houses] [--dry-run]
 *
 * Run it after scripts/build-country-roads.py or build-country-houses.py, then bump the
 * service-worker cache.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { HOUSE_TIER, HOUSE_UNIT, HOUSE_GROUP, indexHouses } from '../lib/country-houses.mjs';
import { carriagewayMetres } from '../lib/lanes.mjs';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: options } = parseArgs({
  options: {
    roads: { type: 'string', default: path.join(project, 'public', 'atlas-roads') },
    houses: { type: 'string', default: path.join(project, 'public', 'atlas-houses') },
    'dry-run': { type: 'boolean', default: false },
    // Narrowing broke streets into uneven pieces; the map keeps every street its full width and
    // scripts/move-houses-off-roads.mjs moves the houses instead. --narrow brings it back.
    narrow: { type: 'boolean', default: false },
  },
});

/* Metres: the kerb, between samples, how far a narrowing reaches along the street either side of
   a house, the narrowest half carriageway, and the steps a narrowed half is rounded down to. */
const KERB = 0.3, STEP = 2, SPREAD = 8, MIN_HALF = 1.5, ROUND = 0.25;
const CELL = 256; // world units (about 30 m) per grid cell
const GROUP_UNITS = HOUSE_UNIT / 2 ** HOUSE_TIER * HOUSE_GROUP;
const worldX = lon => (lon + 180) / 360 * HOUSE_UNIT;
const worldY = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * HOUSE_UNIT;
const metresPerUnit = lat => 40_075_016.686 * Math.cos(lat * Math.PI / 180) / HOUSE_UNIT;

/* Each house file once, as a grid of 30 m cells holding the houses whose box touches them. */
const groups = new Map();
function houseGroup(gx, gy) {
  const key = `${gx}-${gy}`;
  if (groups.has(key)) return groups.get(key);
  const file = path.join(options.houses, `${key}.bin`);
  let cells = null;
  if (existsSync(file)) {
    const bytes = readFileSync(file), index = indexHouses(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const { view, count, starts, head } = index, ox = gx * GROUP_UNITS, oy = gy * GROUP_UNITS;
    cells = new Map();
    for (let i = 0; i < count; i++) {
      const at = starts[i], n = view.getUint8(at), first = at + head - 8;
      let x = view.getInt32(first, true) + ox, y = view.getInt32(first + 4, true) + oy;
      const ring = [[x, y]];
      for (let k = at + head; k < at + head + (n - 1) * 4; k += 4) { x += view.getInt16(k, true); y += view.getInt16(k + 2, true); ring.push([x, y]); }
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [px, py] of ring) { minX = Math.min(minX, px); minY = Math.min(minY, py); maxX = Math.max(maxX, px); maxY = Math.max(maxY, py); }
      const house = { ring, minX, minY, maxX, maxY };
      for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++) {
        for (let cy = Math.floor(minY / CELL); cy <= Math.floor(maxY / CELL); cy++) {
          const cell = `${cx}:${cy}`, list = cells.get(cell);
          if (list) list.push(house); else cells.set(cell, [house]);
        }
      }
    }
  }
  if (groups.size > 64) groups.delete(groups.keys().next().value);
  groups.set(key, cells);
  return cells;
}

/* Shaydon's own footprints (public/shaydon-buildings.json), which the country files leave out, in
   the same 30 m cells. */
const shaydonCells = new Map();
{
  const file = path.join(project, 'public', 'shaydon-buildings.json');
  if (existsSync(file)) {
    const data = JSON.parse(readFileSync(file, 'utf8')), [originLon, originLat] = data.origin;
    for (const flat of data.buildings) {
      const ring = [];
      for (let i = 0, x = 0, y = 0; i < flat.length; i += 2) { x += flat[i]; y += flat[i + 1]; ring.push([worldX(originLon + x / data.scale), worldY(originLat + y / data.scale)]); }
      const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
      const house = { ring, minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
      for (let cx = Math.floor(house.minX / CELL); cx <= Math.floor(house.maxX / CELL); cx++)
        for (let cy = Math.floor(house.minY / CELL); cy <= Math.floor(house.maxY / CELL); cy++) {
          const cell = `${cx}:${cy}`, list = shaydonCells.get(cell);
          if (list) list.push(house); else shaydonCells.set(cell, [house]);
        }
    }
  }
}

/** Houses whose box comes within `reach` world units of (x, y). */
function housesAround(x, y, reach) {
  const found = new Set();
  for (let cx = Math.floor((x - reach) / CELL); cx <= Math.floor((x + reach) / CELL); cx++) {
    for (let cy = Math.floor((y - reach) / CELL); cy <= Math.floor((y + reach) / CELL); cy++) {
      const cells = houseGroup(Math.floor(cx * CELL / GROUP_UNITS), Math.floor(cy * CELL / GROUP_UNITS));
      for (const house of [...(cells?.get(`${cx}:${cy}`) ?? []), ...(shaydonCells.get(`${cx}:${cy}`) ?? [])]) {
        if (house.maxX >= x - reach && house.minX <= x + reach && house.maxY >= y - reach && house.minY <= y + reach) found.add(house);
      }
    }
  }
  return found;
}

function inside(ring, x, y) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
function wallGap(ring, x, y) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j], [bx, by] = ring[i], dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
  }
  return best;
}

/** Samples every STEP metres along a [lon, lat] line: distance along it and the widest half
    carriageway clearing the houses there (Infinity with no house within `reach` metres). */
function clearances(line, reach) {
  const samples = [];
  let along = 0;
  for (let i = 1; i < line.length; i++) {
    const [lon0, lat0] = line[i - 1], [lon1, lat1] = line[i];
    const m = metresPerUnit(lat0), ax = worldX(lon0), ay = worldY(lat0), bx = worldX(lon1), by = worldY(lat1);
    const length = Math.hypot(bx - ax, by - ay) * m, steps = Math.max(1, Math.ceil(length / STEP));
    const near = housesAround((ax + bx) / 2, (ay + by) / 2, Math.hypot(bx - ax, by - ay) / 2 + reach / m);
    for (let k = i === 1 ? 0 : 1; k <= steps; k++) {
      const x = ax + (bx - ax) * k / steps, y = ay + (by - ay) * k / steps;
      let clear = Infinity;
      for (const house of near) {
        if (inside(house.ring, x, y)) { clear = Infinity; break; }
        clear = Math.min(clear, wallGap(house.ring, x, y) * m - KERB);
      }
      samples.push({ along: along + length * k / steps, clear });
    }
    along += length;
  }
  return samples;
}

/** The stretches of a street drawn narrower than `half`, as [from, to, half] in decimetres. */
function narrowings(samples, half) {
  const spread = samples.map((sample, i) => {
    let clear = sample.clear;
    for (let j = i - 1; j >= 0 && sample.along - samples[j].along <= SPREAD; j--) clear = Math.min(clear, samples[j].clear);
    for (let j = i + 1; j < samples.length && samples[j].along - sample.along <= SPREAD; j++) clear = Math.min(clear, samples[j].clear);
    return clear >= half ? half : Math.max(MIN_HALF, Math.floor(clear / ROUND) * ROUND);
  });
  const ranges = [];
  samples.forEach((sample, i) => {
    if (spread[i] >= half) return;
    const from = i ? (samples[i - 1].along + sample.along) / 2 : 0;
    const to = i + 1 < samples.length ? (sample.along + samples[i + 1].along) / 2 : sample.along;
    const last = ranges[ranges.length - 1];
    if (last && last[2] === spread[i] && Math.abs(last[1] - from) < 1e-6) last[1] = to;
    else ranges.push([from, to, spread[i]]);
  });
  return ranges.map(([from, to, h]) => [Math.round(from * 10), Math.round(to * 10), Math.round(h * 10)]);
}

const decode = steps => {
  const line = [];
  for (let i = 0, x = 0, y = 0; i + 1 < steps.length; i += 2) { x += steps[i]; y += steps[i + 1]; line.push([x / 1e6, y / 1e6]); }
  return line;
};

{
  const meta = JSON.parse(readFileSync(path.join(options.roads, 'index.json'), 'utf8'));
  let streets = 0, narrowed = 0, metres = 0, total = 0;
  const started = Date.now();
  for (const name of meta.groups) {
    const file = path.join(options.roads, `${name}.json`), data = JSON.parse(readFileSync(file, 'utf8')), narrow = {};
    for (const road of data.roads) {
      const [way, lanes, oneway] = road, line = decode(road.slice(3)), half = carriagewayMetres(lanes, !!oneway) / 2;
      streets++;
      if (line.length < 2) continue;
      const samples = clearances(line, half + KERB + 1);
      total += samples.length ? samples[samples.length - 1].along : 0;
      const ranges = options.narrow ? narrowings(samples, half) : [];
      if (!ranges.length) continue;
      narrow[way] = ranges;
      narrowed++;
      for (const [from, to] of ranges) metres += (to - from) / 10;
    }
    if (Object.keys(narrow).length) data.narrow = narrow;
    else delete data.narrow;
    if (!options['dry-run']) writeFileSync(file, JSON.stringify(data));
  }
  console.log(`${streets} asphalt streets, ${(total / 1000).toFixed(0)} km; ${narrowed} narrowed beside houses along ${(metres / 1000).toFixed(1)} km; `
    + `${((Date.now() - started) / 1000).toFixed(1)} s${options['dry-run'] ? ' (dry run, nothing written)' : ''}.`);

  // The admin's asphalt (public/admin-roads.json, scripts/bake-admin-roads.mjs) on the streets of
  // public/streets.json, with its own lane count: each edit gets its `narrow` the same way.
  const adminFile = path.join(project, 'public', 'admin-roads.json'), streetsFile = path.join(project, 'public', 'streets.json');
  if (existsSync(adminFile) && existsSync(streetsFile)) {
    const admin = JSON.parse(readFileSync(adminFile, 'utf8'));
    const streetsById = new Map(JSON.parse(readFileSync(streetsFile, 'utf8')).roads.map(road => [road.id, road]));
    let fitted = 0;
    for (const edit of Object.values(admin.roads)) {
      delete edit.narrow;
      const line = streetsById.get(edit.roadId)?.coordinates, oneway = ['yes', '1', 'true', '-1'].includes(streetsById.get(edit.roadId)?.tags?.oneway);
      if (!Number.isInteger(edit.asphalt) || !line || line.length < 2) continue;
      const half = carriagewayMetres(edit.asphalt, oneway) / 2, ranges = options.narrow ? narrowings(clearances(line, half + KERB + 1), half) : [];
      if (ranges.length) { edit.narrow = ranges; fitted++; }
    }
    if (!options['dry-run']) writeFileSync(adminFile, JSON.stringify(admin));
    console.log(`Admin asphalt: ${fitted} of ${Object.keys(admin.roads).length} edited streets narrowed beside houses.`);
  }
}
