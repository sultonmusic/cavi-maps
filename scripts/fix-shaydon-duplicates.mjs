/* Shaydon footprints that a later release appended on top of houses already there.
 *
 * scripts/add-shaydon-buildings.py once judged a footprint as already mapped only when one middle
 * lay inside the other outline. A concave house's middle lies outside it, so the 2026-02-03 release
 * added 133 exact copies of houses the map already had, each drawn twice in two tones. This
 * script drops every appended footprint (those counted in `additions`) that shares at least
 * half of its own area, or of an earlier footprint's, with an earlier footprint. Only appended
 * houses go, and they are the last in the file, so every original house keeps its index: the
 * floors and roofs the admin stored under `ms:<index>` and the house numbers stay attached.
 * Running it again changes nothing.
 *
 *   node scripts/fix-shaydon-duplicates.mjs [public/shaydon-buildings.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boxesMeet, overlapArea, ringArea, ringBox } from '../lib/house-overlap.mjs';

const SHARE = 0.5;

/** The footprints of the file in metres from its origin, as flat outlines. */
export function footprints(data) {
  const [, originLat] = data.origin, metres = 111_320 / data.scale, cos = Math.cos(originLat * Math.PI / 180);
  return data.buildings.map(flat => {
    const ring = [];
    let x = 0, y = 0;
    for (let i = 0; i < flat.length; i += 2) { x += flat[i]; y += flat[i + 1]; ring.push(x * metres * cos, y * metres); }
    return ring;
  });
}

/** Indexes of appended footprints that repeat an earlier one, given the file's data. */
export function duplicates(data) {
  const appended = (data.additions ?? []).reduce((sum, release) => sum + (release.houses ?? 0), 0);
  const rings = footprints(data), boxes = rings.map(ringBox), areas = rings.map(ringArea), first = rings.length - appended;
  const repeated = [];
  for (let i = first; i < rings.length; i++) {
    for (let j = 0; j < i; j++) {
      if (repeated.includes(j) || !boxesMeet(boxes[i], boxes[j])) continue;
      const shared = overlapArea(rings[j], rings[i]);
      if (shared >= SHARE * Math.min(areas[i], areas[j])) { repeated.push(i); break; }
    }
  }
  return repeated;
}

/** The file's data without the repeated appended footprints, and how many went. */
export function withoutDuplicates(data) {
  const drop = new Set(duplicates(data));
  if (!drop.size) return { data, removed: 0 };
  const keep = (_, i) => !drop.has(i);
  const next = { ...data, buildings: data.buildings.filter(keep) };
  for (const list of ['heights', 'number', 'street']) if (Array.isArray(data[list])) next[list] = data[list].filter(keep);
  // Each release is told how many of its houses were copies; they are dropped from its count.
  let at = data.buildings.length - (data.additions ?? []).reduce((sum, release) => sum + (release.houses ?? 0), 0);
  next.additions = data.additions.map(release => {
    let copies = 0;
    for (let i = at; i < at + release.houses; i++) if (drop.has(i)) copies++;
    at += release.houses;
    return copies ? { ...release, houses: release.houses - copies, copiesRemoved: (release.copiesRemoved ?? 0) + copies } : release;
  });
  return { data: next, removed: drop.size };
}

const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
if (process.argv[1] && same(resolve(process.argv[1]), fileURLToPath(import.meta.url))) {
  const file = resolve(process.argv[2] ?? fileURLToPath(new URL('../public/shaydon-buildings.json', import.meta.url)));
  const before = JSON.parse(readFileSync(file, 'utf8'));
  const { data, removed } = withoutDuplicates(before);
  if (removed) writeFileSync(file, JSON.stringify(data));
  console.log(`${before.buildings.length} Shaydon footprints: ${removed} appended copies removed, ${data.buildings.length} left`);
}
