/* Houses standing on the asphalt, moved back off it.
 *
 * Footprints come from OpenStreetMap and from Microsoft's detections, and roads from OpenStreetMap,
 * each with its own few metres of error, so along many streets a house stood on the carriageway
 * that public/atlas-roads draws to scale. scripts/fit-asphalt-to-houses.mjs narrows the asphalt
 * beside a house, but never below a 1.5 m half width, and a house reaching past the centre line
 * still stood in the road.
 *
 * This moves such a house straight away from the street, without turning or reshaping it, until
 * its nearest wall is the street's half carriageway (lib/lanes.mjs) plus a 0.3 m kerb from the
 * centre line. A house is moved at most MAX_SHIFT metres; one that would need more (a house mapped
 * across the road, or a road through a passage) stays where it is. A move is undone when the house
 * would then cover another house by more than 2 % of either one's area. Every country house in
 * public/atlas-houses and every Shaydon footprint in public/shaydon-buildings.json is checked;
 * Shaydon houses keep their index, so floors and numbers stay attached.
 *
 * Run it after fix-country-overlaps.mjs and before estimate-country-heights.mjs (heights do not
 * change; the order only keeps the counts tidy), then run fit-asphalt-to-houses.mjs again, which
 * widens the streets back where the houses made room. Running it again moves almost nothing.
 *
 *   node --max-old-space-size=4096 scripts/move-houses-off-roads.mjs [--dry]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carriagewayMetres } from '../lib/lanes.mjs';
import { boxesMeet, overlapArea, ringArea, ringBox } from '../lib/house-overlap.mjs';
import { readFolder, writeFolder } from './fix-country-overlaps.mjs';

const ROOT = fileURLToPath(new URL('../public/', import.meta.url));
const KERB = 0.3, MAX_SHIFT = 12, PASSES = 3, TOUCH = 0.02, MAX_GROUP = 8;
const UNIT = 2 ** 28, CELL_BITS = 10;
const dry = process.argv.includes('--dry');

const worldX = lon => (lon + 180) / 360 * UNIT;
const worldY = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * UNIT;
const latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / UNIT))) * 180 / Math.PI;
const metresPerUnit = lat => 40_075_016.686 * Math.cos(lat * Math.PI / 180) / UNIT;

/** Every asphalt street of public/atlas-roads, and the admin's (public/admin-roads.json), as
    segments in world units, each with the distance a wall must keep from its centre line, in
    metres, in a grid of ~120 m cells. */
function roadSegments() {
  const folder = join(ROOT, 'atlas-roads'), meta = JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8'));
  const segments = [], cells = new Map(), lines = [];
  for (const name of meta.groups) {
    for (const road of JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8')).roads) {
      const [way, lanes, oneway] = road, line = [];
      for (let i = 3, x = 0, y = 0; i + 1 < road.length; i += 2) { x += road[i]; y += road[i + 1]; line.push([x / 1e6, y / 1e6]); }
      lines.push({ id: `way/${way}`, lanes, oneway: !!oneway, line });
    }
  }
  // The admin's asphalt (public/admin-roads.json, scripts/bake-admin-roads.mjs) on the streets of
  // public/streets.json; it replaces a way's OpenStreetMap asphalt.
  const adminFile = join(ROOT, 'admin-roads.json');
  if (existsSync(adminFile)) {
    const edits = Object.values(JSON.parse(readFileSync(adminFile, 'utf8')).roads).filter(edit => Number.isInteger(edit.asphalt));
    const streets = new Map(JSON.parse(readFileSync(join(ROOT, 'streets.json'), 'utf8')).roads.map(road => [road.id, road]));
    const edited = new Set(edits.map(edit => edit.roadId));
    lines.splice(0, lines.length, ...lines.filter(road => !edited.has(road.id)));
    for (const edit of edits) {
      const street = streets.get(edit.roadId);
      if (street?.coordinates?.length > 1) lines.push({ id: edit.roadId, lanes: edit.asphalt, oneway: ['yes', '1', 'true', '-1'].includes(street.tags?.oneway), line: street.coordinates });
    }
  }
  for (const { lanes, oneway, line } of lines) {
    const keep = carriagewayMetres(lanes, oneway) / 2 + KERB;
    let last = null;
    for (const [lon, lat] of line) {
      const point = [worldX(lon), worldY(lat)];
      if (last && (last[0] !== point[0] || last[1] !== point[1])) {
        const id = segments.length;
        segments.push({ ax: last[0], ay: last[1], bx: point[0], by: point[1], keep });
        for (let kx = Math.min(last[0], point[0]) >> CELL_BITS; kx <= Math.max(last[0], point[0]) >> CELL_BITS; kx++)
          for (let ky = Math.min(last[1], point[1]) >> CELL_BITS; ky <= Math.max(last[1], point[1]) >> CELL_BITS; ky++) {
            const key = kx * 2 ** 20 + ky, list = cells.get(key);
            if (list) list.push(id); else cells.set(key, [id]);
          }
      }
      last = point;
    }
  }
  return { segments, cells };
}

/** Segments whose cells touch box [minX, minY, maxX, maxY] grown by `reach` units. */
function segmentsNear({ segments, cells }, box, reach) {
  const found = new Set();
  for (let kx = Math.floor(box[0] - reach) >> CELL_BITS; kx <= Math.floor(box[2] + reach) >> CELL_BITS; kx++)
    for (let ky = Math.floor(box[1] - reach) >> CELL_BITS; ky <= Math.floor(box[3] + reach) >> CELL_BITS; ky++)
      for (const id of cells.get(kx * 2 ** 20 + ky) ?? []) found.add(segments[id]);
  return found;
}

const segmentGap = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
};
const crosses = (a, b, c, d) => {
  const side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
};
function inside(ring, x, y) {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** How far a flat outline (world units) stands from a segment: 0 when they cross or the outline holds it. */
function gapTo(ring, s) {
  const n = ring.length;
  if (inside(ring, s.ax, s.ay) || inside(ring, s.bx, s.by)) return 0;
  let best = Infinity;
  for (let i = 0; i < n; i += 2) {
    const p = [ring[i], ring[i + 1]], q = [ring[(i + 2) % n], ring[(i + 3) % n]];
    if (crosses(p, q, [s.ax, s.ay], [s.bx, s.by])) return 0;
    best = Math.min(best, segmentGap(p[0], p[1], s.ax, s.ay, s.bx, s.by), segmentGap(s.ax, s.ay, p[0], p[1], q[0], q[1]));
  }
  return best;
}

/** The move (dx, dy in world units) that takes `ring` back to its keeping distance from the
    nearest street it stands too close to, or null when it is clear, or would need too much. */
function moveOff(ring, near, m) {
  let worst = null;
  let cx = 0, cy = 0;
  for (let i = 0; i < ring.length; i += 2) { cx += ring[i]; cy += ring[i + 1]; }
  cx /= ring.length / 2; cy /= ring.length / 2;
  for (const s of near) {
    const keep = s.keep / m;
    if (gapTo(ring, s) >= keep) continue;
    const dx = s.bx - s.ax, dy = s.by - s.ay, length = Math.hypot(dx, dy);
    if (!length) continue;
    // The side of the street the house's middle is on; a house centred on the street has none.
    const side = (dx * (cy - s.ay) - dy * (cx - s.ax)) / length;
    if (Math.abs(side) * m < 0.2) return null;
    const nx = -dy / length * Math.sign(side), ny = dx / length * Math.sign(side);
    let nearest = Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      // Only corners beside this stretch of street count: a long house beside a short segment
      // must not be judged by its far end.
      const t = ((ring[i] - s.ax) * dx + (ring[i + 1] - s.ay) * dy) / (length * length);
      if (t < -0.1 || t > 1.1) continue;
      nearest = Math.min(nearest, (ring[i] - s.ax) * nx + (ring[i + 1] - s.ay) * ny);
    }
    if (nearest === Infinity) nearest = gapTo(ring, s);
    const need = keep - nearest;
    if (need <= 0) continue;
    if (need * m > MAX_SHIFT) return null;
    if (!worst || need > worst.need) worst = { need, dx: nx * need, dy: ny * need };
  }
  return worst;
}

/** Moves the houses `rings` (flat, world units) with neighbours checked through `others(box)`;
    returns the moved rings by index. */
function settle(rings, roads, log) {
  const moved = new Map(), others = ringGrid(rings, moved);
  let refused = 0, tooFar = 0, pushed = 0;
  rings.forEach((original, index) => {
    const box = ringBox(original), lat = latOf((box[1] + box[3]) / 2), m = metresPerUnit(lat);
    const near = segmentsNear(roads, box, (MAX_SHIFT + 20) / m);
    if (!near.size) return;
    // A house an earlier group already moved starts from where it stands now.
    const start = moved.get(index) ?? original;
    let ring = start, shifted = false;
    for (let pass = 0; pass < PASSES; pass++) {
      const move = moveOff(ring, near, m);
      if (move === null) { if (!shifted && pass === 0 && [...near].some(s => gapTo(ring, s) < s.keep / m)) tooFar++; break; }
      if (!move) break;
      const sx = Math.round(move.dx), sy = Math.round(move.dy) || (move.dy ? Math.sign(move.dy) : 0);
      if (!sx && !sy) break;
      ring = ring.map((v, k) => v + (k % 2 ? sy : sx));
      shifted = true;
    }
    if (!shifted) return;
    const total = Math.hypot(ring[0] - original[0], ring[1] - original[1]) * m;
    if (total > MAX_SHIFT + 0.5) { tooFar++; return; }
    // The house moves with every neighbour it would now cover, all by the same step, the way a row
    // of houses stands back from the street together; the group grows until nothing new is covered.
    const dx = ring[0] - start[0], dy = ring[1] - start[1];
    const group = new Map([[index, ring]]);
    const ox = box[0], oy = box[1], local = r => r.map((v, k) => v - (k % 2 ? oy : ox));
    for (let changed = true; changed;) {
      changed = false;
      for (const [member, shape] of [...group]) {
        const mine = local(shape), area = ringArea(mine), newBox = ringBox(shape);
        for (const [other, theirsWorld] of others(newBox, member)) {
          if (group.has(other) || !boxesMeet(newBox, ringBox(theirsWorld))) continue;
          const theirs = local(theirsWorld), shared = overlapArea(theirs, mine);
          if (shared <= TOUCH * Math.min(area, ringArea(theirs))) continue;
          if (group.size >= MAX_GROUP) { refused++; return; }
          group.set(other, theirsWorld.map((v, k) => v + (k % 2 ? dy : dx)));
          changed = true;
        }
      }
    }
    // A neighbour pushed along must not end up on a street it was clear of.
    for (const [member, shape] of group) {
      if (member === index) continue;
      const before = moved.get(member) ?? rings[member];
      for (const s of segmentsNear(roads, ringBox(shape), 1 / m)) if (gapTo(shape, s) < s.keep / m && gapTo(before, s) >= s.keep / m) { refused++; return; }
    }
    for (const [member, shape] of group) moved.set(member, shape);
    if (group.size > 1) pushed += group.size - 1;
    if (moved.size % 5000 === 0) log(`  ${moved.size} moved so far (${index + 1}/${rings.length})`);
  });
  return { moved, refused, tooFar, pushed };
}

/** A grid over flat rings, so a moved house finds the houses it could now cover: where they stand
    now (`moved`, filled in as settle goes), else where they stood. The grid holds each house under
    its old box grown by MAX_SHIFT, so a neighbour that moved is still found. */
function ringGrid(rings, moved) {
  const cells = new Map();
  rings.forEach((ring, index) => {
    const box = ringBox(ring), grow = (MAX_SHIFT + 1) / metresPerUnit(latOf(box[1]));
    for (let kx = Math.floor(box[0] - grow) >> CELL_BITS; kx <= Math.floor(box[2] + grow) >> CELL_BITS; kx++)
      for (let ky = Math.floor(box[1] - grow) >> CELL_BITS; ky <= Math.floor(box[3] + grow) >> CELL_BITS; ky++) {
        const key = kx * 2 ** 20 + ky, list = cells.get(key);
        if (list) list.push(index); else cells.set(key, [index]);
      }
  });
  return (box, self) => {
    const found = new Set();
    for (let kx = Math.floor(box[0]) >> CELL_BITS; kx <= Math.floor(box[2]) >> CELL_BITS; kx++)
      for (let ky = Math.floor(box[1]) >> CELL_BITS; ky <= Math.floor(box[3]) >> CELL_BITS; ky++)
        for (const index of cells.get(kx * 2 ** 20 + ky) ?? []) if (index !== self) found.add(index);
    return [...found].map(index => [index, moved.get(index) ?? rings[index]]);
  };
}

const started = Date.now(), log = console.log;
const roads = roadSegments();
log(`${roads.segments.length} asphalt street segments (${((Date.now() - started) / 1000).toFixed(1)} s)`);

// The country's houses.
const folder = join(ROOT, 'atlas-houses'), meta = JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8'));
const houses = readFolder(folder, meta.groups);
const rings = Array.from({ length: houses.total }, (_, id) => Array.from(houses.coords.subarray(houses.starts[id], houses.starts[id + 1])));
const country = settle(rings, roads, log);
let metres = 0;
for (const [id, ring] of country.moved) metres += Math.hypot(ring[0] - rings[id][0], ring[1] - rings[id][1]) * metresPerUnit(latOf(ring[1]));
log(`Country: ${country.moved.size} houses moved off the asphalt (${(metres / Math.max(1, country.moved.size)).toFixed(1)} m on average), `
  + `${country.pushed} neighbours moved along, ${country.refused} left where the group would grow over ${MAX_GROUP}, ${country.tooFar} left that would need over ${MAX_SHIFT} m (${((Date.now() - started) / 1000).toFixed(1)} s)`);

// Shaydon's footprints, in the file's own lon/lat deltas.
const shaydonFile = join(ROOT, 'shaydon-buildings.json'), shaydon = JSON.parse(readFileSync(shaydonFile, 'utf8'));
const [originLon, originLat] = shaydon.origin, scale = shaydon.scale;
const shaydonRings = shaydon.buildings.map(flat => {
  const ring = [];
  for (let i = 0, x = 0, y = 0; i < flat.length; i += 2) { x += flat[i]; y += flat[i + 1]; ring.push(worldX(originLon + x / scale), worldY(originLat + y / scale)); }
  return ring;
});
const local = settle(shaydonRings, roads, log);
log(`Shaydon: ${local.moved.size} houses moved off the asphalt (${local.pushed} neighbours along), ${local.refused} left in a large group, ${local.tooFar} left that would need over ${MAX_SHIFT} m`);

if (!dry) {
  if (country.moved.size) {
    const cut = new Map([...country.moved].map(([id, ring]) => [id, Int32Array.from(ring)]));
    writeFolder(folder, houses, { alive: new Uint8Array(houses.total).fill(1), cut }, meta, { dropped: 0, trimmed: 0 });
    const written = JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8'));
    written.counts.offRoads = (written.counts.offRoads ?? 0) + country.moved.size;
    written.offRoads = 'scripts/move-houses-off-roads.mjs: houses standing on to-scale asphalt moved straight back, at most 5 m';
    writeFileSync(join(folder, 'index.json'), JSON.stringify(written));
  }
  if (local.moved.size) {
    // Each moved house: back to lon/lat on the file's grid, as deltas from the corner before.
    const lonOf = x => x / UNIT * 360 - 180;
    for (const [index, ring] of local.moved) {
      const flat = [];
      let px = 0, py = 0;
      for (let i = 0; i < ring.length; i += 2) {
        const x = Math.round((lonOf(ring[i]) - originLon) * scale), y = Math.round((latOf(ring[i + 1]) - originLat) * scale);
        flat.push(x - px, y - py); px = x; py = y;
      }
      shaydon.buildings[index] = flat;
    }
    shaydon.movedOffRoads = (shaydon.movedOffRoads ?? 0) + local.moved.size;
    writeFileSync(shaydonFile, JSON.stringify(shaydon));
  }
  log('Written. Now run scripts/fit-asphalt-to-houses.mjs and the house checks.');
}
