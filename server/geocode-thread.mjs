// Worker thread of the Geocoding API: loads the map's own places, streets and settlements once and
// answers forward (text → coordinates) and reverse (coordinates → address) lookups, so the HTTP
// thread is never blocked by a search. It uses the same ranked search as the map's search box.
import {parentPort, workerData} from 'node:worker_threads';
import {readFileSync, existsSync} from 'node:fs';
import path from 'node:path';
import {indexPlaces, searchPlaces, prepareSearch, settlementPlaces, metersBetween, coordinateQuery} from '../lib/place-search.ts';
import {kindLabel, focusZoom} from '../lib/place-kinds.mjs';
import {CITIES, COUNTRY, cityAt, cityByName, nearestCity} from '../lib/cities.mjs';
import {createStreetIndex, roadPoint} from '../lib/street-index.ts';

const pub = file => path.join(workerData.root, 'public', file);
const read = file => JSON.parse(readFileSync(pub(file), 'utf8'));
const places = read('places.json');
const roads = read('streets.json').roads.filter(r => r && r.id && Array.isArray(r.coordinates));
const meta = read('atlas-data/index.json');
const streetIndex = createStreetIndex(roads);
const streetPlaces = [];
for (const r of roads) {
  const p = roadPoint(r);
  if (!p) continue;
  const name = r.name || r.ref || 'Безымянный проезд';
  streetPlaces.push({id: 'street:' + r.id, lat: p.lat, lon: p.lon, tags: {...r.tags, name, 'name:ru': name, 'atlas:type': 'street', 'atlas:road-id': r.id, 'addr:city': r.tags?.['addr:city'] || 'Таджикистан'}});
}
const labels = meta.labels.map(([nx, ny, name, kind]) => ({lon: nx * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * ny))) * 180 / Math.PI, name, kind}));
const settlements = settlementPlaces(labels, new Set(places.map(p => p.id)));
let routes = [];
if (existsSync(pub('road-routes.json'))) {
  try { routes = (read('road-routes.json').routes || []).filter(r => r.ref && Number.isFinite(r.lat) && Number.isFinite(r.lon)).map(r => ({id: 'route:' + r.id, lat: r.lat, lon: r.lon, tags: {name: r.name || r.ref, 'name:ru': r.name || r.ref, ref: r.ref, 'atlas:type': 'route', 'atlas:route-id': String(r.id)}})) } catch { routes = [] }
}
const all = [...places, ...streetPlaces, ...settlements, ...routes];
const entries = indexPlaces(all);
while (prepareSearch(entries, 5000) > 0);
const named = places.filter(p => p.tags?.name || p.tags?.['name:ru']);

const PLACE_WORD = {city: 'Город', town: 'Город', village: 'Село', hamlet: 'Посёлок', neighbourhood: 'Район'};
const TYPE = {street: 'street', label: 'settlement', route: 'road', district: 'district'};
const typeOf = place => TYPE[place.tags['atlas:type']] || (place.id.startsWith('coord:') ? 'coordinate' : 'place');
const townOf = (lat, lon) => cityAt(lat, lon)?.name || null;

function describe(place, focus) {
  const t = place.tags, type = typeOf(place);
  const city = type === 'settlement' ? (t.name || null) : townOf(place.lat, place.lon) || (t['addr:city'] && t['addr:city'] !== 'Таджикистан' ? t['addr:city'] : null);
  const street = t['addr:street'] || (type === 'street' ? t.name : null);
  const address = [street && street !== t.name ? street : null, t['addr:housenumber'] || null, city && city !== t.name ? city : null].filter(Boolean).join(', ');
  const nearest = type === 'settlement' ? null : nearestCity(place.lat, place.lon);
  const out = {
    id: place.id,
    name: t['name:ru'] || t.name || '',
    type,
    kind: type === 'coordinate' ? 'Точка' : type === 'road' ? 'Дорога' : type === 'street' ? 'Улица' : type === 'settlement' ? (PLACE_WORD[t['atlas:place']] || 'Населённый пункт') : kindLabel(t),
    lat: place.lat, lon: place.lon,
    address,
    city: city || (nearest && nearest.km < 30 ? nearest.city.name : null),
    region: (cityAt(place.lat, place.lon) || (nearest && nearest.km < 30 ? nearest.city : null))?.region ?? null,
    zoom: focusZoom(t),
  };
  if (t['addr:postcode']) out.postcode = t['addr:postcode'];
  const phone = t.phone || t['contact:phone'];
  if (phone) out.phone = phone;
  if (t.opening_hours) out.openingHours = t.opening_hours;
  if (focus) out.distanceMeters = Math.round(metersBetween(focus, place));
  return out;
}

function forward({q, lat, lon, city, limit, types}) {
  const focus = Number.isFinite(lat) && Number.isFinite(lon) ? {lat, lon} : null;
  const town = city ? CITIES.find(c => c.r !== null && (c.name === city || c.aliases.includes(city))) ?? cityByName(city) ?? null : null;
  const centre = focus || (town ? {lat: town.lat, lon: town.lon} : {lat: COUNTRY.lat, lon: COUNTRY.lon});
  let found = searchPlaces(entries, {query: q, chip: 'all', savedOnly: null, city: town || null, centre});
  if (types) found = found.filter(p => types.includes(typeOf(p)));
  if (town) { // A named town narrows the answer to that town when it has any.
    const inside = found.filter(p => townOf(p.lat, p.lon) === town.name || p.tags['addr:city'] === town.name);
    if (inside.length) found = inside;
  }
  return found.slice(0, limit).map(p => describe(p, focus));
}

function reverse({lat, lon, radius, limit}) {
  const street = streetIndex.nearest(lat, lon, radius);
  const town = cityAt(lat, lon), nearest = nearestCity(lat, lon);
  const near = [];
  for (const p of named) {
    if (Math.abs(p.lat - lat) > 0.003 || Math.abs(p.lon - lon) > 0.004) continue;
    const m = metersBetween({lat, lon}, p);
    if (m <= radius) near.push([m, p]);
  }
  near.sort((a, b) => a[0] - b[0]);
  const road = street?.road;
  const streetName = road ? (road.name || road.ref || null) : null;
  const city = town?.name || (nearest && nearest.km < 30 ? nearest.city.name : null);
  const address = [streetName, city].filter(Boolean).join(', ');
  return {
    lat, lon,
    address,
    street: streetName,
    streetDistanceMeters: street ? Math.round(street.distanceMeters) : null,
    city,
    cityDistanceKm: nearest ? Math.round(nearest.km * 10) / 10 : null,
    region: (town || (nearest && nearest.km < 30 ? nearest.city : null))?.region ?? null,
    inTown: !!town,
    nearbyPlaces: near.slice(0, limit).map(([m, p]) => ({...describe(p, null), distanceMeters: Math.round(m)})),
  };
}

const ops = {forward, reverse, parse: ({q}) => coordinateQuery(q)};
parentPort.postMessage({ready: true, places: all.length, roads: roads.length});
parentPort.on('message', ({id, op, args}) => {
  try { parentPort.postMessage({id, result: ops[op](args)}) }
  catch (e) { parentPort.postMessage({id, error: String(e?.message || e)}) }
});
