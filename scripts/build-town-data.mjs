/* Facts about the towns the city selector knows, from the Russian Wikipedia (CC BY-SA 4.0) and Wikidata (CC0).
 *
 *   node scripts/build-town-data.mjs
 *
 * Writes lib/town-data.json: { "<town>": { title, url, about, population?, populationYear?, area?, height?,
 * founded?, zip?, phone?, qid } }. A page is taken only when its coordinates are near the town's, so a
 * namesake elsewhere is never used; what the sources do not say is left out. Only town names go out. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CITIES } from '../lib/cities.mjs';

const out = fileURLToPath(new URL('../lib/town-data.json', import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function json(url) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const response = await fetch(url, { headers: { 'User-Agent': 'cavi-maps-town-build/1.0 (offline map data build)' } }).catch(() => null);
    // Wikimedia limits how often it is asked: go slowly, and wait when told to.
    await sleep(2500);
    if (response?.ok) return response.json();
    console.log('wait', response?.status ?? 'no connection');
    await sleep(Math.max(Number(response?.headers.get('retry-after')) || 0, 20 * (attempt + 1)) * 1000);
  }
  throw new Error('no answer: ' + url);
}
const wiki = params => json('https://ru.wikipedia.org/w/api.php?format=json&formatversion=2&' + new URLSearchParams(params));
const near = (city, lat, lon) => Math.abs(lat - city.lat) < 0.2 && Math.abs(lon - city.lon) < 0.25;

async function page(city) {
  const query = { action: 'query', redirects: '1', prop: 'extracts|coordinates|pageprops', exintro: '1', explaintext: '1', colimit: '5' };
  const names = [city.name, `${city.name} (город)`, `${city.name} (Таджикистан)`, `${city.name} (посёлок)`, ...city.aliases.filter(alias => /[а-яё]/i.test(alias))];
  for (const title of names) {
    const found = (await wiki({ ...query, titles: title })).query?.pages?.[0];
    const at = found?.coordinates?.[0];
    if (at && near(city, at.lat, at.lon)) return found;
  }
  const hits = (await wiki({ action: 'query', list: 'search', srsearch: `${city.name} Таджикистан город посёлок`, srlimit: '8' })).query?.search ?? [];
  for (const hit of hits) {
    const found = (await wiki({ ...query, titles: hit.title })).query?.pages?.[0];
    const at = found?.coordinates?.[0];
    // A district shares its centre's coordinates: only the settlement itself will do.
    if (at && near(city, at.lat, at.lon) && !/район|область|аэропорт|станция|водохранилище|ГЭС/i.test(found.title)) return found;
  }
  return null;
}

/** The value Wikidata ranks first; for figures with dates, the newest one. */
function claim(entity, property) {
  const all = (entity.claims?.[property] ?? []).filter(c => c.rank !== 'deprecated' && c.mainsnak.datavalue);
  if (!all.length) return null;
  const year = c => Number(c.qualifiers?.P585?.[0]?.datavalue?.value.time.slice(1, 5)) || 0;
  const best = all.sort((a, b) => (b.rank === 'preferred') - (a.rank === 'preferred') || year(b) - year(a))[0];
  return { value: best.mainsnak.datavalue.value, year: year(best) };
}

// Towns already fetched are kept, so a broken run is simply started again; delete the file to refresh all.
const result = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
const save = () => writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
for (const city of CITIES) {
  if (!Number.isFinite(city.r) || result[city.name]) continue;
  const found = await page(city);
  if (!found) { console.log('none', city.name); continue }
  const record = {
    title: found.title, url: 'https://ru.wikipedia.org/wiki/' + encodeURIComponent(found.title.replace(/ /g, '_')),
    // The first paragraph, without the empty brackets left where pronunciations were.
    about: found.extract.split('\n')[0].replace(/\s*\([^()]*(тадж|узб|перс|Tojik|МФА)[^()]*(\([^()]*\))?[^()]*\)/g, '').replace(/\s+/g, ' ').trim(),
  };
  const qid = found.pageprops?.wikibase_item;
  if (qid) {
    record.qid = qid;
    const entity = (await json(`https://www.wikidata.org/w/api.php?format=json&action=wbgetentities&props=claims&ids=${qid}`)).entities[qid];
    const people = claim(entity, 'P1082'), area = claim(entity, 'P2046'), height = claim(entity, 'P2044'), start = claim(entity, 'P571'), zip = claim(entity, 'P281'), phone = claim(entity, 'P473');
    if (people) { record.population = Math.round(Number(people.value.amount)); if (people.year) record.populationYear = people.year }
    // Only square kilometres are trusted: other units would be read wrongly.
    if (area && String(area.value.unit).endsWith('/Q712226')) record.area = Number(area.value.amount);
    if (height && String(height.value.unit).endsWith('/Q11573')) record.height = Math.round(Number(height.value.amount));
    if (start && start.value.precision >= 9) record.founded = Number(start.value.time.slice(1, 5));
    if (zip) record.zip = String(zip.value);
    if (phone) record.phone = String(phone.value);
  }
  result[city.name] = record;
  save();
  console.log('ok  ', city.name, '→', record.title, record.population ?? '-', record.populationYear ?? '-', record.founded ?? '-', record.zip ?? '-', record.area ?? '-', record.height ?? '-');
}
save();
console.log(Object.keys(result).length, 'towns written');
