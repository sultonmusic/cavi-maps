/* Houses of the country files that stand on each other.
 *
 * scripts/build-country-houses.py keeps a Microsoft footprint unless one middle lies inside the
 * other outline, so a footprint a few metres off its OpenStreetMap twin, or one straddling the
 * wall between two houses, stayed: about one house in six crossed another, walls through roofs.
 * This script settles every crossing, keeping the better outline whole:
 *
 *   - a house with a height a source states goes before one without; then the house written
 *     earlier in its file (build-country-houses.py writes OpenStreetMap first, then Microsoft);
 *   - a crossing under 2 % of the other house's area (at least 0.5 m²) is a shared wall: left;
 *   - a house sharing half its area or more with a better one is a copy: dropped;
 *   - a house sharing 40 % of its area with several better houses together is a merged blob: dropped;
 *   - otherwise it is cut back along the better house's wall, when one straight wall line does it
 *     and loses at most a tenth of what stands outside the better house;
 *   - when no wall does it, a house sharing a quarter of its area is dropped; a smaller crossing
 *     is left as it is;
 *   - a house with a stated height at least 3 m above the one it stands mostly inside (a tower on
 *     a podium) stays whole, and so does anything cut back to under half its area, which goes.
 *
 * Cut houses move to the file their new middle lies in. Every other house keeps its file and order,
 * but records after a dropped one move up, so 'cty:<file>:<record>' keys change. Afterwards run
 * scripts/estimate-country-heights.mjs (cut houses get their guess again), then
 * scripts/check-country-houses.mjs. Running this again changes little or nothing.
 *
 *   node --max-old-space-size=4096 scripts/fix-country-overlaps.mjs [folder] [--dry]
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESTIMATED, MAGIC_AHB1, MAGIC_AHB2 } from '../lib/country-houses.mjs';
import { boxesMeet, cutBack, overlapArea, ringArea, ringBox } from '../lib/house-overlap.mjs';
import { metresPerUnit } from './estimate-country-heights.mjs';

const GROUP_BITS = 16, CELL_BITS = 10, MAX_CORNERS = 255;
const MIN_AREA = 6, APPROXIMATE_HEIGHT = 4;
const WALL = 0.02, WALL_MIN = 0.5, COPY = 0.5, SPARE = 0.1, ALONE = 0.25, SEVERAL = 0.4, TOWER = 3, INSIDE = 0.6, KEEP = 0.5;

/** Every house of the folder in world units: flat corners, heights, flags and where it came from. */
export function readFolder(folder, names) {
  const files = [];
  let total = 0, corners = 0;
  for (const name of names) {
    const bytes = readFileSync(join(folder, `${name}.bin`));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), magic = view.getUint32(0, true);
    if (magic !== MAGIC_AHB1 && magic !== MAGIC_AHB2) throw new Error(`${name}: not a house file`);
    const head = magic === MAGIC_AHB2 ? 11 : 10, count = view.getUint32(4, true);
    files.push({ name, view, head, count });
    total += count;
    for (let i = 0, at = 8; i < count; i++) { const n = view.getUint8(at); corners += n; at += head + (n - 1) * 4; }
  }
  const coords = new Int32Array(corners * 2), starts = new Uint32Array(total + 1);
  const height = new Uint8Array(total), flags = new Uint8Array(total), file = new Uint16Array(total), record = new Uint32Array(total), order = new Float64Array(total);
  let id = 0, c = 0;
  files.forEach(({ name, view, head, count }, f) => {
    const [gx, gy] = name.split('-').map(Number);
    for (let i = 0, at = 8; i < count; i++, id++) {
      const n = view.getUint8(at), end = at + head + (n - 1) * 4;
      if (n < 3 || end > view.byteLength) throw new Error(`${name}: damaged house file`);
      starts[id] = c; height[id] = view.getUint8(at + 1); flags[id] = head === 11 ? view.getUint8(at + 2) : 0;
      file[id] = f; record[id] = i; order[id] = i / count;
      let x = view.getInt32(at + head - 8, true) + (gx << GROUP_BITS), y = view.getInt32(at + head - 4, true) + (gy << GROUP_BITS);
      coords[c++] = x; coords[c++] = y;
      for (let k = at + head; k < end; k += 4) { x += view.getInt16(k, true); y += view.getInt16(k + 2, true); coords[c++] = x; coords[c++] = y; }
      at = end;
    }
    if (id !== files.slice(0, f + 1).reduce((sum, file) => sum + file.count, 0)) throw new Error(`${name}: damaged house file`);
  });
  starts[total] = c;
  return { files, total, coords, starts, height, flags, file, record, order };
}

/** Settles every crossing; returns which houses stay and the new outline of each cut one. */
export function settle(houses, log = () => {}) {
  const { total, coords, starts, height, flags, file, order, files } = houses;
  const stated = id => height[id] > 0 && !(flags[id] & ESTIMATED);
  const ranks = Array.from({ length: total }, (_, id) => id);
  ranks.sort((a, b) => (stated(b) - stated(a)) || (order[a] - order[b]) || (file[a] - file[b]) || (a - b));
  const rank = new Uint32Array(total);
  ranks.forEach((id, r) => { rank[id] = r; });
  const ringOf = id => coords.subarray(starts[id], starts[id + 1]);
  const boxes = new Int32Array(total * 4), cells = new Map();
  for (let id = 0; id < total; id++) {
    const box = ringBox(ringOf(id));
    boxes.set(box, id * 4);
    for (let kx = box[0] >> CELL_BITS; kx <= box[2] >> CELL_BITS; kx++) for (let ky = box[1] >> CELL_BITS; ky <= box[3] >> CELL_BITS; ky++) {
      const key = kx * 2 ** 20 + ky, list = cells.get(key);
      if (list) list.push(id); else cells.set(key, [id]);
    }
  }
  const alive = new Uint8Array(total).fill(1), cut = new Map();
  const counts = { dropped: 0, copies: 0, trimmed: 0, left: 0, towers: 0 };
  const boxOf = id => boxes.subarray(id * 4, id * 4 + 4);
  // Corners relative to (ox, oy), so products of coordinates stay exact in a double.
  const local = (ring, ox, oy) => { const out = new Array(ring.length); for (let i = 0; i < ring.length; i += 2) { out[i] = ring[i] - ox; out[i + 1] = ring[i + 1] - oy; } return out; };
  const effective = id => height[id] || APPROXIMATE_HEIGHT;
  for (let r = 0; r < total; r++) {
    const id = ranks[r], box = boxOf(id), ox = box[0], oy = box[1];
    const near = new Set();
    for (let kx = box[0] >> CELL_BITS; kx <= box[2] >> CELL_BITS; kx++) for (let ky = box[1] >> CELL_BITS; ky <= box[3] >> CELL_BITS; ky++) {
      for (const other of cells.get(kx * 2 ** 20 + ky) ?? []) if (alive[other] && rank[other] < r && boxesMeet(box, boxOf(other))) near.add(other);
    }
    if (!near.size) continue;
    const gy = Number(files[file[id]].name.split('-')[1]), m2 = metresPerUnit(gy) ** 2;
    let ring = local(ringOf(id), ox, oy);
    const first = ringArea(ring), wall = Math.max(WALL_MIN / m2, WALL * first);
    const others = [...near].map(other => {
      const shape = local(cut.get(other) ?? ringOf(other), ox, oy);
      return { other, shape, shared: overlapArea(shape, ring) };
    }).filter(o => o.shared > wall).sort((a, b) => b.shared - a.shared);
    if (!others.length) continue;
    let covered = 0, trimmed = false, drop = false;
    for (const { other, shape } of others) {
      const area = ringArea(ring), shared = overlapArea(shape, ring);
      if (shared <= wall) continue;
      if (stated(id) && effective(id) >= effective(other) + TOWER && shared >= INSIDE * area) { counts.towers++; continue; }
      if (shared >= COPY * area) { drop = true; counts.copies++; break; }
      // One outline drawn over several better houses at once is a merged blob, however it is cut.
      covered += shared;
      if (covered >= SEVERAL * first) { drop = true; break; }
      const piece = cutBack(ring, shape, { left: wall, spare: SPARE * (area - shared) + WALL_MIN / m2 });
      if (piece && piece.length / 2 <= MAX_CORNERS && ringArea(piece) * m2 >= MIN_AREA) { ring = piece; trimmed = true; continue; }
      if (shared >= ALONE * area) { drop = true; break; }
      counts.left++;
    }
    if (!drop && trimmed && ringArea(ring) < KEEP * first) drop = true;
    if (drop) { alive[id] = 0; counts.dropped++; continue; }
    if (!trimmed) continue;
    const snapped = snap(ring, ox, oy);
    if (!snapped) { alive[id] = 0; counts.dropped++; continue; }
    cut.set(id, snapped);
    boxes.set(ringBox(snapped), id * 4);
    counts.trimmed++;
    if (counts.trimmed % 20000 === 0) log(`  ${r + 1}/${total} houses, ${counts.dropped} dropped, ${counts.trimmed} cut back`);
  }
  return { alive, cut, counts };
}

/** A cut outline back on the file grid, clockwise on screen, without repeated corners; null if it collapses. */
function snap(ring, ox, oy) {
  const out = [];
  for (let i = 0; i < ring.length; i += 2) {
    const x = Math.round(ring[i]) + ox, y = Math.round(ring[i + 1]) + oy;
    if (out.length && out[out.length - 2] === x && out[out.length - 1] === y) continue;
    out.push(x, y);
  }
  if (out.length > 2 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2;
  if (out.length < 6) return null;
  let twice = 0;
  for (let i = 0, j = out.length - 2; i < out.length; j = i, i += 2) twice += (out[j] - ox) * (out[i + 1] - oy) - (out[i] - ox) * (out[j + 1] - oy);
  if (twice === 0) return null;
  if (twice < 0) {
    const flipped = [];
    for (let i = out.length - 2; i >= 0; i -= 2) flipped.push(out[i], out[i + 1]);
    return Int32Array.from(flipped);
  }
  return Int32Array.from(out);
}

/** The houses that stay, written back by the file their middle lies in. */
export function writeFolder(folder, houses, { alive, cut }, meta, counts) {
  const { total, coords, starts, height, flags, file, record, files } = houses;
  const head = files[0]?.head ?? 11, magic = head === 11 ? MAGIC_AHB2 : MAGIC_AHB1;
  const groups = new Map();
  for (let id = 0; id < total; id++) {
    if (!alive[id]) continue;
    const ring = cut.get(id) ?? coords.subarray(starts[id], starts[id + 1]);
    let sx = 0, sy = 0;
    for (let i = 0; i < ring.length; i += 2) { sx += ring[i]; sy += ring[i + 1]; }
    const n = ring.length / 2, gx = Math.floor(sx / n) >> GROUP_BITS, gy = Math.floor(sy / n) >> GROUP_BITS, name = `${gx}-${gy}`;
    const moved = files[file[id]].name !== name;
    let list = groups.get(name);
    if (!list) groups.set(name, list = []);
    list.push({ id, ring, gx, gy, key: (moved ? 2 ** 32 : 0) + record[id] });
  }
  const names = [...groups.keys()].sort((a, b) => { const [ax, ay] = a.split('-').map(Number), [bx, by] = b.split('-').map(Number); return ax - bx || ay - by; });
  for (const name of names) {
    const list = groups.get(name).sort((a, b) => a.key - b.key);
    const size = 8 + list.reduce((sum, { ring }) => sum + head + (ring.length / 2 - 1) * 4, 0);
    const out = new DataView(new ArrayBuffer(size));
    out.setUint32(0, magic, true); out.setUint32(4, list.length, true);
    let at = 8;
    for (const { id, ring, gx, gy } of list) {
      out.setUint8(at, ring.length / 2); out.setUint8(at + 1, height[id]);
      if (head === 11) out.setUint8(at + 2, flags[id]);
      out.setInt32(at + head - 8, ring[0] - (gx << GROUP_BITS), true); out.setInt32(at + head - 4, ring[1] - (gy << GROUP_BITS), true);
      at += head;
      for (let i = 2; i < ring.length; i += 2) {
        const dx = ring[i] - ring[i - 2], dy = ring[i + 1] - ring[i - 1];
        if (dx < -32768 || dx > 32767 || dy < -32768 || dy > 32767) throw new Error('a cut house no longer fits the file');
        out.setInt16(at, dx, true); out.setInt16(at + 2, dy, true); at += 4;
      }
    }
    const path = join(folder, `${name}.bin`);
    writeFileSync(path + '.tmp', new Uint8Array(out.buffer));
    renameSync(path + '.tmp', path);
  }
  for (const old of meta.groups) if (!groups.has(old)) rmSync(join(folder, `${old}.bin`));
  meta.groups = names;
  const before = meta.counts.overlaps ?? { dropped: 0, trimmed: 0 };
  meta.counts.overlaps = { dropped: before.dropped + counts.dropped, trimmed: before.trimmed + counts.trimmed };
  meta.overlaps = 'scripts/fix-country-overlaps.mjs: copies dropped, houses straddling a better outline cut back to its wall';
  writeFileSync(join(folder, 'index.json'), JSON.stringify(meta));
}

const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
if (process.argv[1] && same(resolve(process.argv[1]), fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2), dry = args.includes('--dry');
  const folder = resolve(args.find(arg => !arg.startsWith('--')) ?? fileURLToPath(new URL('../public/atlas-houses/', import.meta.url)));
  const meta = JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8'));
  const started = Date.now();
  const houses = readFolder(folder, meta.groups);
  console.log(`${houses.total} houses in ${meta.groups.length} files read (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  const result = settle(houses, console.log);
  const { counts } = result;
  console.log(`${counts.dropped} dropped (${counts.copies} copies), ${counts.trimmed} cut back to a wall, ${counts.left} small crossings left, ${counts.towers} towers on podiums kept (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  if (!dry) {
    writeFolder(folder, houses, result, meta, counts);
    console.log(`${meta.groups.length} files written. Now run scripts/estimate-country-heights.mjs and scripts/check-country-houses.mjs.`);
  }
}
