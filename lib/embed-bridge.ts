// The map's side of the embed SDK (public/cavi-sdk.js). A page that holds the map in an iframe
// (taxi site, dispatcher panel) sends commands with postMessage; this draws them: a route line,
// markers (pins, pickup/drop-off flags and cars that glide and turn), the camera. It reports the
// map back: ready, camera moves, taps on the map and on markers.
//
// Only messages from the one parent window and the parentOrigin given in the page address are
// obeyed, and everything is validated: coordinates stay in Tajikistan, texts are set as text,
// colours must be hex, counts are capped.
import { LngLatBounds, Marker, type GeoJSONSource, type Map as GLMap } from 'maplibre-gl';

const KINDS = ['pin', 'dot', 'pickup', 'dropoff', 'car'] as const;
type Kind = (typeof KINDS)[number];
const MAX_MARKERS = 200, MAX_POINTS = 50000, ROUTE_ID = 'partner-route';
const inCountry = (lon: number, lat: number) => Number.isFinite(lon) && Number.isFinite(lat) && lon >= 66 && lon <= 76.5 && lat >= 35.5 && lat <= 42;
const num = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
const colour = (v: unknown, fallback: string) => (typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback);

const PIN = (c: string) => `<svg width="30" height="40" viewBox="0 0 30 40"><path d="M15 39C15 39 2 24.5 2 15a13 13 0 0 1 26 0c0 9.5-13 24-13 24z" fill="${c}" stroke="#fff" stroke-width="2.4"/><circle cx="15" cy="15" r="5" fill="#fff"/></svg>`;
const FLAG = (c: string, mark: string) => `<svg width="34" height="44" viewBox="0 0 34 44"><path d="M17 43C17 43 3 27 3 17a14 14 0 0 1 28 0c0 10-14 26-14 26z" fill="${c}" stroke="#fff" stroke-width="2.4"/><text x="17" y="22" text-anchor="middle" font-size="15" font-weight="700" font-family="system-ui,sans-serif" fill="#fff">${mark}</text></svg>`;
const CAR = (c: string) => `<svg width="30" height="44" viewBox="0 0 30 44"><rect x="4" y="3" width="22" height="38" rx="9" fill="${c}" stroke="#fff" stroke-width="2.4"/><rect x="8" y="10" width="14" height="8" rx="3" fill="#fff" opacity=".85"/><rect x="8" y="27" width="14" height="6" rx="2.5" fill="#fff" opacity=".6"/><path d="M15 1l5 6h-10z" fill="#fff"/></svg>`;

type Handle = { marker: Marker; el: HTMLElement; kind: Kind; raf: number; heading: number };

export function attachEmbedBridge(options: { parentOrigin: string; ready: Promise<GLMap> }): () => void {
  const { parentOrigin } = options;
  let map: GLMap | null = null, closed = false;
  const queue: any[] = [], markers = new Map<string, Handle>();
  const tell = (message: Record<string, unknown>) => { if (window.parent !== window) window.parent.postMessage(message, parentOrigin) };

  function route(data: any) {
    const c = data.coordinates;
    if (!Array.isArray(c) || c.length < 2 || c.length > MAX_POINTS || c.some(p => !Array.isArray(p) || p.length !== 2 || !inCountry(p[0], p[1]))) return;
    const geometry = { type: 'LineString' as const, coordinates: c as number[][] }, feature = { type: 'Feature' as const, properties: {}, geometry };
    const paint = { 'line-color': colour(data.color, '#2563eb'), 'line-width': num(data.width, 1, 20) ?? 6 };
    const source = map!.getSource(ROUTE_ID) as GeoJSONSource | undefined;
    if (source) { source.setData(feature); for (const [k, v] of Object.entries(paint)) map!.setPaintProperty(ROUTE_ID, k, v) }
    else { map!.addSource(ROUTE_ID, { type: 'geojson', data: feature }); map!.addLayer({ id: ROUTE_ID, type: 'line', source: ROUTE_ID, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint }) }
    if (data.fit !== false) {
      const b = new LngLatBounds(c[0] as [number, number], c[0] as [number, number]);
      for (const p of c) b.extend(p as [number, number]);
      map!.fitBounds(b, { padding: num(data.padding, 0, 300) ?? 50, duration: 500 });
    }
  }
  function clearRoute() {
    if (map!.getLayer(ROUTE_ID)) map!.removeLayer(ROUTE_ID);
    if (map!.getSource(ROUTE_ID)) map!.removeSource(ROUTE_ID);
  }

  function element(kind: Kind, c: string, label: string) {
    const el = document.createElement('div');
    el.style.cssText = 'cursor:pointer;line-height:0;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))';
    if (kind === 'dot') el.innerHTML = `<svg width="22" height="22"><circle cx="11" cy="11" r="8" fill="${c}" stroke="#fff" stroke-width="3"/></svg>`;
    else if (kind === 'pickup') el.innerHTML = FLAG(c, 'A');
    else if (kind === 'dropoff') el.innerHTML = FLAG(c, 'B');
    else if (kind === 'car') el.innerHTML = CAR(c);
    else el.innerHTML = PIN(c);
    if (label) { const t = document.createElement('div'); t.textContent = label; t.style.cssText = 'position:absolute;left:50%;top:100%;transform:translate(-50%,2px);white-space:nowrap;font:600 12px system-ui,sans-serif;line-height:1.2;color:#111;background:#fff;border-radius:6px;padding:2px 6px;box-shadow:0 1px 3px rgba(0,0,0,.3)'; el.appendChild(t) }
    return el;
  }
  const arc = (from: number, to: number) => ((to - from + 540) % 360) - 180;
  function glide(h: Handle, lon: number, lat: number, heading: number | undefined, ms: number) {
    cancelAnimationFrame(h.raf);
    const from = h.marker.getLngLat(), start = performance.now(), rot0 = h.heading, turn = heading === undefined ? 0 : arc(rot0, heading);
    if (heading !== undefined) h.heading = heading;
    if (ms <= 0) { h.marker.setLngLat([lon, lat]); if (heading !== undefined) h.marker.setRotation(heading); return }
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms), e = t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      h.marker.setLngLat([from.lng + (lon - from.lng) * e, from.lat + (lat - from.lat) * e]);
      if (heading !== undefined) h.marker.setRotation(((rot0 + turn * e) % 360 + 360) % 360);
      if (t < 1) h.raf = requestAnimationFrame(step);
    };
    h.raf = requestAnimationFrame(step);
  }
  function remove(id: string) { const h = markers.get(id); if (!h) return; cancelAnimationFrame(h.raf); h.marker.remove(); markers.delete(id) }
  function marker(data: any) {
    if (data.op === 'clear') { for (const id of [...markers.keys()]) remove(id); return }
    const id = typeof data.id === 'string' && data.id.length > 0 && data.id.length <= 64 ? data.id : null;
    if (!id) return;
    if (data.op === 'remove') { remove(id); return }
    const lon = data.lon, lat = data.lat;
    if (!inCountry(lon, lat)) return;
    const kind: Kind = KINDS.includes(data.kind) ? data.kind : 'pin', heading = num(data.heading, 0, 360);
    const label = typeof data.label === 'string' ? data.label.slice(0, 60) : '';
    const c = colour(data.color, kind === 'pickup' ? '#16a34a' : kind === 'dropoff' ? '#dc2626' : kind === 'car' ? '#111827' : '#2563eb');
    const existing = markers.get(id);
    // A car that already stands on the map glides and turns to its new place; a changed look rebuilds it.
    if (existing && existing.kind === kind && !('label' in data) && !('color' in data)) { glide(existing, lon, lat, heading, num(data.animateMs, 0, 10000) ?? 1000); return }
    if (!existing && markers.size >= MAX_MARKERS) return;
    if (existing) remove(id);
    const el = element(kind, c, label);
    const m = new Marker({ element: el, anchor: kind === 'dot' || kind === 'car' ? 'center' : 'bottom', rotationAlignment: 'map', rotation: heading ?? 0 }).setLngLat([lon, lat]).addTo(map!);
    el.addEventListener('click', event => { event.stopPropagation(); tell({ type: 'cavi:markerClick', id }) });
    markers.set(id, { marker: m, el, kind, raf: 0, heading: heading ?? 0 });
  }

  function camera(data: any) {
    const duration = num(data.duration, 0, 10000) ?? 600, padding = num(data.padding, 0, 300) ?? 40;
    const b = data.bounds;
    if (Array.isArray(b) && b.length === 2 && b.every(p => Array.isArray(p) && inCountry(p[0], p[1]))) {
      map!.fitBounds([b[0], b[1]], { padding, duration, maxZoom: num(data.maxZoom, 1, 20) ?? 17 });
      return;
    }
    const target: Record<string, unknown> = { duration };
    if (data.lon !== undefined || data.lat !== undefined) { if (!inCountry(data.lon, data.lat)) return; target.center = [data.lon, data.lat] }
    const zoom = num(data.zoom, 1, 20), bearing = num(data.bearing, -360, 360), pitch = num(data.pitch, 0, 70);
    if (zoom !== undefined) target.zoom = zoom;
    if (bearing !== undefined) target.bearing = bearing;
    if (pitch !== undefined) target.pitch = pitch;
    if (Object.keys(target).length > 1) map!.easeTo(target as any);
  }

  function config(data: any) {
    document.documentElement.classList.toggle('embed-clean', data.ui === 'clean');
  }

  function run(data: any) {
    try {
      if (data.type === 'cavi:route') route(data);
      else if (data.type === 'cavi:clearRoute') clearRoute();
      else if (data.type === 'cavi:marker') marker(data);
      else if (data.type === 'cavi:camera') camera(data);
      else if (data.type === 'cavi:config') config(data);
    } catch { /* a bad command never breaks the map */ }
  }
  const receive = (event: MessageEvent) => {
    if (event.source !== window.parent || event.origin !== parentOrigin || typeof event.data?.type !== 'string' || !event.data.type.startsWith('cavi:')) return;
    if (map) run(event.data); else if (queue.length < 500) queue.push(event.data);
  };
  window.addEventListener('message', receive);
  const view = () => { const c = map!.getCenter(), b = map!.getBounds(); tell({ type: 'cavi:moveend', lat: c.lat, lon: c.lng, zoom: map!.getZoom(), bearing: map!.getBearing(), pitch: map!.getPitch(), bounds: [[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]] }) };
  const click = (e: { lngLat: { lat: number; lng: number } }) => tell({ type: 'cavi:click', lat: e.lngLat.lat, lon: e.lngLat.lng });
  options.ready.then(m => {
    if (closed) return;
    map = m;
    for (const data of queue.splice(0)) run(data);
    map.on('moveend', view); map.on('click', click);
    tell({ type: 'cavi:ready' });
  }).catch(() => {});
  // Tell the parent right away that the page is alive (the Firebase shell waits for it); the map reports itself once drawn.
  tell({ type: 'cavi:ready' });
  return () => {
    closed = true;
    window.removeEventListener('message', receive);
    if (map) { map.off('moveend', view); map.off('click', click); for (const id of [...markers.keys()]) remove(id); try { clearRoute() } catch { /* map already gone */ } }
  };
}
