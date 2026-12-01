/* Cavi Maps project numbers for main roads that carry no number in OpenStreetMap.
 *
 * public/road-routes.json gives a route shield only to roads with a number (ref) in OpenStreetMap,
 * so many trunk, primary and secondary roads had none. This gives every such road of at least
 * MIN_KM a project number "CM-<n>", numbered from the most important class and the longest road
 * down. These are not official numbers: the map draws them on a dashed white shield and the card
 * says «Проектный номер Cavi Maps — не официальный». Streets in quarters get none. The map shows CM-n as A-/R-/T-(100+n) by road class.
 *
 * Numbers stay with their road: a road numbered before keeps its number (by route id), and new
 * roads take the next free ones. An official number added in OpenStreetMap later replaces the
 * project one, whose number is then not reused.
 *
 * Output, public/road-project-refs.json:
 *   {"version": 1, "kind": "project", "prefix": "CM", ..., "refs": {"<route id>": "CM-12", ...},
 *    "names": [...], "scale": ..., "routes": [<the numbered roads from road-routes-extra.json>]}
 * The extra strokes are copied in, so the public map shows their shields without loading the whole
 * extra file. Run it after scripts/build-road-routes.py.
 *
 *   node scripts/number-main-roads.mjs
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../public/', import.meta.url);
const MAIN = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const MIN_KM = 1;
const PREFIX = 'CM';

const read = name => JSON.parse(readFileSync(new URL(name, ROOT), 'utf8'));
const labelled = read('road-routes.json'), extra = read('road-routes-extra.json');
if (labelled.scale !== extra.scale) throw new Error('road-routes.json and road-routes-extra.json differ in scale');
const outFile = fileURLToPath(new URL('road-project-refs.json', ROOT));
const before = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : null;
const kept = before?.refs ?? {};
// The next free number: past every number given so far, even one whose road has since gone.
let next = Math.max(before?.next ?? 1, ...Object.values(kept).map(ref => (Number(String(ref).split('-')[1]) || 0) + 1));

const candidates = [...labelled.routes.map(route => ({ route, extra: false })), ...extra.routes.map(route => ({ route, extra: true }))]
  .filter(({ route }) => !route.ref && MAIN.includes(route.hw) && route.km >= MIN_KM)
  .sort((a, b) => MAIN.indexOf(a.route.hw) - MAIN.indexOf(b.route.hw) || b.route.km - a.route.km || (a.route.id < b.route.id ? -1 : 1));

const refs = {}, routes = [], names = [], nameIndex = new Map();
for (const { route, extra: isExtra } of candidates) {
  refs[route.id] = kept[route.id] ?? `${PREFIX}-${next++}`;
  if (!isExtra) continue;
  // An extra stroke travels with its way names, renumbered into this file's own list.
  const ways = route.ways.map(way => {
    const name = way[1] >= 0 ? extra.names[way[1]] : null;
    if (name === null || name === undefined) return [way[0], -1, ...way.slice(2)];
    if (!nameIndex.has(name)) { nameIndex.set(name, names.length); names.push(name); }
    return [way[0], nameIndex.get(name), ...way.slice(2)];
  });
  routes.push({ ...route, ways });
}

const counts = {};
for (const { route } of candidates) counts[route.hw] = (counts[route.hw] ?? 0) + 1;
writeFileSync(outFile, JSON.stringify({
  version: 1, kind: 'project', prefix: PREFIX,
  note: 'Cavi Maps project numbers for trunk, primary, secondary and tertiary roads without an OpenStreetMap ref. Not official road numbers.',
  source: labelled.source, license: labelled.license, scale: labelled.scale,
  next, refs, names, routes,
}));
console.log(`${candidates.length} main roads without a number got ${PREFIX}- project numbers (${JSON.stringify(counts)}); `
  + `${routes.length} of them are unnamed strokes copied in; next free number ${PREFIX}-${next}.`);
