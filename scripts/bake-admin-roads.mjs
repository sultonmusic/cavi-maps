/* The admin's street edits (asphalt lanes, names, numbers) baked into the site.
 *
 * The map gets these edits from Firestore (roadEdits), so admin asphalt showed only once the
 * Firebase connection was up, seconds after the rest of the map. This copies the published edits
 * into public/admin-roads.json, which the page reads with the other map files and draws at once;
 * the live feed still wins as soon as it is connected, so later edits show without a rebuild.
 * scripts/move-houses-off-roads.mjs also reads it, so houses keep off the admin's asphalt too.
 *
 * Reads only what any visitor of the map can read (the public roadEdits collection of the
 * project in public/runtime-config.json). Run it before a build to bring the file up to date.
 *
 *   node scripts/bake-admin-roads.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../public/', import.meta.url);
const { firebase } = JSON.parse(readFileSync(new URL('runtime-config.json', ROOT), 'utf8'));
if (!firebase?.projectId) throw new Error('public/runtime-config.json names no Firebase project');
const base = `https://firestore.googleapis.com/v1/projects/${firebase.projectId}/databases/(default)/documents/roadEdits?pageSize=300`;

const value = v => v.stringValue ?? (v.integerValue !== undefined ? Number(v.integerValue)
  : v.doubleValue !== undefined ? v.doubleValue : v.nullValue !== undefined ? null : v.booleanValue);
const documents = [];
let token = '';
do {
  const response = await fetch(base + (token ? `&pageToken=${encodeURIComponent(token)}` : ''));
  if (!response.ok) throw new Error(`Firestore answered ${response.status}: ${await response.text()}`);
  const page = await response.json();
  documents.push(...(page.documents ?? []));
  token = page.nextPageToken ?? '';
} while (token);

const roads = {};
for (const document of documents) {
  const fields = Object.fromEntries(Object.entries(document.fields ?? {}).map(([key, v]) => [key, value(v)]));
  if (typeof fields.roadId !== 'string' || !fields.roadId) continue;
  const edit = { roadId: fields.roadId };
  if (typeof fields.name === 'string') edit.name = fields.name;
  if (typeof fields.ref === 'string') edit.ref = fields.ref;
  if (fields.asphalt === null || Number.isInteger(fields.asphalt)) edit.asphalt = fields.asphalt;
  if (Number.isFinite(fields.updatedAt)) edit.updatedAt = fields.updatedAt;
  roads[edit.roadId] = edit;
}
const sorted = Object.fromEntries(Object.entries(roads).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
writeFileSync(fileURLToPath(new URL('admin-roads.json', ROOT)), JSON.stringify({
  version: 1, source: `Firestore ${firebase.projectId}/roadEdits`, fetchedAt: new Date().toISOString().slice(0, 10), roads: sorted,
}));
const paved = Object.values(sorted).filter(edit => edit.asphalt !== undefined && edit.asphalt !== null).length;
console.log(`${Object.keys(sorted).length} admin street edits baked into public/admin-roads.json (${paved} with asphalt).`);
