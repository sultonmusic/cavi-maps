import {SITE_ROOT, siteUrl} from './site-url';
import {cityByName} from './cities.mjs';
export function readMapUrl(path = location.pathname) {
  const relative = path.startsWith(SITE_ROOT) ? path.slice(SITE_ROOT.length) : path;
  // Links shared before the address was shortened still start with Capline-Group/Maps/.
  const match = /^(?:Capline-Group\/Maps\/)?Tajikistan\/[^/]+\/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\/?$/.exec(relative);
  if (!match) return null;
  const lat = Number(match[1]), lon = Number(match[2]);
  if (lat < 35.5 || lat > 42 || lon < 66 || lon > 76.5) return null;
  const z = Number(new URLSearchParams(location.search).get('z') || 16);
  return {center: [lon, lat] as [number, number], zoom: Math.max(4, Math.min(20, Number.isFinite(z) ? z : 16))};
}
/** The town's Latin spelling for the address bar ('Худжанд' → 'Khujand'); its own name when it has none. */
export const mapCitySlug = (city: string) => cityByName(city)?.aliases.find(alias => /^[A-Za-z][A-Za-z' -]*$/.test(alias))?.replace(/[' ]/g, '-') || city;
export function mapPath(lat: number, lon: number, city: string) {
  return siteUrl(`/Tajikistan/${encodeURIComponent(mapCitySlug(city))}/${lat.toFixed(6)},${lon.toFixed(6)}`);
}
