export type LatLng = [number, number];
export type Maneuver = {
  index: number;
  metersFromStart: number;
  instruction: string;
  kind: 'straight' | 'left' | 'right' | 'uturn' | 'arrive';
};
export type RouteProjection = {
  point: LatLng;
  segmentIndex: number;
  progressMeters: number;
  remainingMeters: number;
  offRouteMeters: number;
  totalMeters: number;
  valid: boolean;
};

const EARTH_RADIUS = 6371008.8;
const RAD = Math.PI / 180;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const validPoint = (p: LatLng) => Array.isArray(p) && p.length >= 2 &&
  Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
const longitudeDelta = (degrees: number) => ((degrees + 540) % 360) - 180;

/** Great-circle distance in metres. Invalid coordinates are rejected, never converted to (0, 0). */
export function distance(a: LatLng, b: LatLng): number {
  if (!validPoint(a) || !validPoint(b)) throw new RangeError('Некорректные координаты');
  const dLat = (b[0] - a[0]) * RAD;
  const dLon = longitudeDelta(b[1] - a[1]) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(clamp(h, 0, 1)));
}

// A route is measured once: the arrow asks where it is along it every frame.
const measured = new WeakMap<LatLng[], { cumulative: Float64Array; total: number } | null>();
function pathData(path: LatLng[]) {
  if (measured.has(path)) return measured.get(path)!;
  let data: { cumulative: Float64Array; total: number } | null = null;
  if (path.length && !path.some(p => !validPoint(p))) {
    const cumulative = new Float64Array(path.length);
    for (let i = 1; i < path.length; i++) cumulative[i] = cumulative[i - 1] + distance(path[i - 1], path[i]);
    data = { cumulative, total: cumulative[cumulative.length - 1] };
  }
  measured.set(path, data);
  return data;
}

function interpolate(a: LatLng, b: LatLng, t: number): LatLng {
  return [a[0] + (b[0] - a[0]) * t, longitudeDelta(a[1] + longitudeDelta(b[1] - a[1]) * t)];
}

function atDistance(path: LatLng[], cumulative: Float64Array, metres: number): LatLng {
  const target = clamp(metres, 0, cumulative[cumulative.length - 1]);
  let lo = 0, hi = path.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  if (!lo) return path[0];
  const length = cumulative[lo] - cumulative[lo - 1];
  return interpolate(path[lo - 1], path[lo], length ? (target - cumulative[lo - 1]) / length : 0);
}

function bearing(a: LatLng, b: LatLng): number {
  const lon = longitudeDelta(b[1] - a[1]) * RAD;
  const y = Math.sin(lon) * Math.cos(b[0] * RAD);
  const x = Math.cos(a[0] * RAD) * Math.sin(b[0] * RAD) - Math.sin(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.cos(lon);
  return Math.atan2(y, x) / RAD;
}

/** A point a given distance along the path, with the direction of travel there. */
export function alongRoute(path: LatLng[], metres: number): { point: LatLng; heading: number; total: number } | null {
  const data = pathData(path);
  if (!data) return null;
  const point = atDistance(path, data.cumulative, metres);
  // Look a few metres either side so a vertex does not snap the heading.
  const behind = atDistance(path, data.cumulative, Math.max(0, metres - 4));
  const ahead = atDistance(path, data.cumulative, Math.min(data.total, metres + 4));
  const heading = distance(behind, ahead) > 0.5 ? (bearing(behind, ahead) + 360) % 360 : 0;
  return { point, heading, total: data.total };
}

/** The route still ahead of `metres` along it: that point, then every vertex after it. */
export function routeAhead(path: LatLng[], metres: number): LatLng[] {
  const data = pathData(path);
  if (!data) return [];
  const target = clamp(metres, 0, data.total);
  let next = 1;
  while (next < path.length - 1 && data.cumulative[next] <= target) next++;
  return [atDistance(path, data.cumulative, target), ...path.slice(next)];
}

/** Which way a direction sign should point for a place whose route starts with `path`, read by someone
    heading `heading`: the first real change of direction within 2 km, judged across the whole junction
    so a roundabout counts as the way it lets you out. Null when the route turns back. */
export function signWay(path: LatLng[], heading: number): 'ahead' | 'left' | 'right' | null {
  const data = pathData(path);
  if (!data || data.total < 30) return null;
  const at = (metres: number) => atDistance(path, data.cumulative, metres);
  const turned = (from: number, to: number) => ((to - from + 540) % 360) - 180;
  if (Math.abs(turned(heading, bearing(at(0), at(Math.min(60, data.total))))) > 120) return null;
  for (const step of buildManeuvers(path)) {
    const m = step.metersFromStart;
    if (step.kind === 'straight' || step.kind === 'arrive' || m > 2000) continue;
    const before = m > 40 ? bearing(at(Math.max(0, m - 90)), at(m - 30)) : heading;
    const after = bearing(at(Math.min(data.total, m + 120)), at(Math.min(data.total, m + 200)));
    const change = turned(before, after);
    if (Math.abs(change) > 150) return null;
    if (Math.abs(change) > 40) return change > 0 ? 'right' : 'left';
  }
  return 'ahead';
}

/** Move a point a number of metres towards a compass heading. */
export function moveTowards(point: LatLng, headingDegrees: number, metres: number): LatLng {
  if (!validPoint(point)) throw new RangeError('Некорректные координаты');
  const angle = headingDegrees * RAD;
  const dLat = (metres * Math.cos(angle)) / EARTH_RADIUS / RAD;
  const dLon = (metres * Math.sin(angle)) / (EARTH_RADIUS * Math.max(1e-8, Math.cos(point[0] * RAD))) / RAD;
  return [clamp(point[0] + dLat, -90, 90), longitudeDelta(point[1] + dLon)];
}

/** Geometric guidance, without claims about named junctions, signs or turn permissions. */
export function buildManeuvers(path: LatLng[]): Maneuver[] {
  const data = pathData(path);
  if (!data) return [];
  if (data.total < 0.1) return [{ index: path.length - 1, metersFromStart: 0, instruction: 'Вы прибыли в точку Б', kind: 'arrive' }];
  const result: Maneuver[] = [{ index: 0, metersFromStart: 0, instruction: 'Двигайтесь прямо', kind: 'straight' }];
  const peaks: { index: number; metres: number; angle: number }[] = [];
  for (let i = 1; i < path.length - 1; i++) {
    const metres = data.cumulative[i];
    // Looking 20 m either side suppresses noisy short segments and gentle road bends.
    const before = atDistance(path, data.cumulative, metres - 20);
    const after = atDistance(path, data.cumulative, metres + 20);
    if (distance(before, path[i]) < 3 || distance(path[i], after) < 3) continue;
    const angle = longitudeDelta(bearing(path[i], after) - bearing(before, path[i]));
    if (Math.abs(angle) < 38) continue;
    const previous = peaks[peaks.length - 1];
    // A densely sampled corner yields several candidates: retain its strongest point.
    if (previous && metres - previous.metres < 32 && Math.sign(previous.angle) === Math.sign(angle)) {
      if (Math.abs(angle) > Math.abs(previous.angle)) peaks[peaks.length - 1] = { index: i, metres, angle };
    } else peaks.push({ index: i, metres, angle });
  }
  for (const peak of peaks) {
    const kind = Math.abs(peak.angle) >= 150 ? 'uturn' : peak.angle > 0 ? 'right' : 'left';
    result.push({
      index: peak.index, metersFromStart: peak.metres, kind,
      instruction: kind === 'uturn' ? 'Развернитесь' : kind === 'right' ? 'Поверните направо' : 'Поверните налево',
    });
  }
  result.push({ index: path.length - 1, metersFromStart: data.total, instruction: 'Вы прибыли в точку Б', kind: 'arrive' });
  return result;
}

/**
 * Project an actual GPS fix on a route. previousProgress only resolves near-equal
 * candidates at crossings; it does not fabricate forward motion or lock the route.
 * Empty or malformed paths return valid:false and finite, neutral distances.
 */
export function projectOnRoute(position: LatLng, path: LatLng[], previousProgress?: number): RouteProjection {
  const invalid: RouteProjection = {
    point: validPoint(position) ? [...position] : [0, 0], segmentIndex: -1,
    progressMeters: 0, remainingMeters: 0, offRouteMeters: 0, totalMeters: 0, valid: false,
  };
  const data = pathData(path);
  if (!validPoint(position) || !data) return invalid;
  if (path.length === 1 || data.total < 0.1) return {
    point: [...path[0]], segmentIndex: 0, progressMeters: 0, remainingMeters: 0,
    offRouteMeters: distance(position, path[0]), totalMeters: data.total, valid: true,
  };
  let best: RouteProjection | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const cosLat = Math.max(1e-8, Math.cos(((a[0] + b[0] + position[0]) / 3) * RAD));
    const ax = longitudeDelta(a[1] - position[1]) * RAD * EARTH_RADIUS * cosLat;
    const ay = (a[0] - position[0]) * RAD * EARTH_RADIUS;
    const bx = longitudeDelta(b[1] - position[1]) * RAD * EARTH_RADIUS * cosLat;
    const by = (b[0] - position[0]) * RAD * EARTH_RADIUS;
    const dx = bx - ax, dy = by - ay, squareLength = dx * dx + dy * dy;
    const t = squareLength ? clamp(-(ax * dx + ay * dy) / squareLength, 0, 1) : 0;
    const point = interpolate(a, b, t);
    const offRouteMeters = distance(position, point);
    const progressMeters = data.cumulative[i] + t * (data.cumulative[i + 1] - data.cumulative[i]);
    // At most a 5 m bias: a clearly closer segment always wins after a real move.
    const tieBreak = Number.isFinite(previousProgress) ? Math.min(5, Math.abs(progressMeters - previousProgress!) * 0.015) : 0;
    const score = offRouteMeters + tieBreak;
    if (score < bestScore) {
      bestScore = score;
      best = { point, segmentIndex: i, progressMeters, remainingMeters: Math.max(0, data.total - progressMeters), offRouteMeters, totalMeters: data.total, valid: true };
    }
  }
  return best ?? invalid;
}

export function navigationSnapshot(position: LatLng, path: LatLng[], maneuvers?: Maneuver[], previousProgress?: number) {
  const projection = projectOnRoute(position, path, previousProgress);
  const end = path[path.length - 1];
  const arrived = projection.valid && projection.remainingMeters <= 25 && projection.offRouteMeters <= 35 && distance(position, end) <= 35;
  const steps = maneuvers ?? buildManeuvers(path);
  const nextManeuver = projection.valid ? steps.find(step => step.kind !== 'straight' && step.metersFromStart >= projection.progressMeters - 6)
    ?? steps[steps.length - 1] ?? null : null;
  const metersToManeuver = nextManeuver ? Math.max(0, nextManeuver.metersFromStart - projection.progressMeters) : 0;
  const instruction = !projection.valid ? 'Маршрут недоступен' : arrived ? 'Вы прибыли в точку Б'
    : nextManeuver?.kind === 'arrive' ? 'Продолжайте движение к точке Б' : nextManeuver?.instruction ?? 'Двигайтесь прямо';
  return { ...projection, nextManeuver, instruction, metersToManeuver, arrived };
}

/** The stretch of road around a turn, drawn as it really goes: it comes in from below and ends in an arrow.
    A bend, a junction or a whole roundabout each get their own shape. Fits a `box` x `box` picture. */
export function turnShape(path: LatLng[], metres: number, box = 40, after = 80, before = 40, fixed = false): { d: string; head: { x: number; y: number; deg: number }; ring: { cx: number; cy: number; r: number } | null } | null {
  const data = pathData(path);
  if (!data) return null;
  const from = Math.max(0, metres - before), to = Math.min(data.total, metres + after);
  if (to - from < 30) return null;
  const points: LatLng[] = [];
  for (let at = from; at < to; at += 4) points.push(atDistance(path, data.cumulative, at));
  points.push(atDistance(path, data.cumulative, to));
  const [lat0, lon0] = points[0];
  const east = EARTH_RADIUS * RAD * Math.cos(lat0 * RAD);
  const flat = points.map(([lat, lon]) => [longitudeDelta(lon - lon0) * east, (lat - lat0) * EARTH_RADIUS * RAD] as [number, number]);
  const lead = flat.find(([x, y]) => Math.hypot(x, y) > 8);
  if (!lead) return null;
  const theta = Math.atan2(lead[0], lead[1]);
  const turned = flat.map(([x, y]) => [x * Math.cos(theta) - y * Math.sin(theta), -(x * Math.sin(theta) + y * Math.cos(theta))] as [number, number]);
  const xs = turned.map(p => p[0]), ys = turned.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const pad = 6, scale = (box - 2 * pad) / Math.max(maxX - minX, maxY - minY, 30);
  const place = ([x, y]: [number, number]) => [
    pad + (box - 2 * pad - (maxX - minX) * scale) / 2 + (x - minX) * scale,
    pad + (box - 2 * pad - (maxY - minY) * scale) / 2 + (y - minY) * scale] as [number, number];
  const drawn = turned.map(place);
  const end = drawn[drawn.length - 1];
  const back = [...drawn].reverse().find(p => Math.hypot(p[0] - end[0], p[1] - end[1]) > 4) ?? drawn[0];
  const deg = Math.atan2(end[0] - back[0], -(end[1] - back[1])) / RAD;
  // A roundabout shows itself as a long, steady curve of one radius: that circle is drawn faintly, whole.
  const turn = (i: number) => longitudeDelta((Math.atan2(drawn[i + 1][0] - drawn[i][0], -(drawn[i + 1][1] - drawn[i][1])) - Math.atan2(drawn[i][0] - drawn[i - 1][0], -(drawn[i][1] - drawn[i - 1][1]))) / RAD);
  let ring: { cx: number; cy: number; r: number } | null = null, runFrom = 0, runTo = 0;
  for (let i = 1; i < drawn.length - 1 && !ring; i++) {
    const sign = Math.sign(turn(i));
    let j = i, sum = 0;
    while (j < drawn.length - 1 && Math.sign(turn(j)) === sign && Math.abs(turn(j)) >= 3 && Math.abs(turn(j)) <= 28) sum += Math.abs(turn(j++));
    if (j - i >= 6 && sum >= 70) {
      const [a, b, c] = [drawn[i], drawn[(i + j) >> 1], drawn[j]];
      const k = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
      if (Math.abs(k) > 1e-6) {
        const cx = ((a[0] ** 2 + a[1] ** 2) * (b[1] - c[1]) + (b[0] ** 2 + b[1] ** 2) * (c[1] - a[1]) + (c[0] ** 2 + c[1] ** 2) * (a[1] - b[1])) / k;
        const cy = ((a[0] ** 2 + a[1] ** 2) * (c[0] - b[0]) + (b[0] ** 2 + b[1] ** 2) * (a[0] - c[0]) + (c[0] ** 2 + c[1] ** 2) * (b[0] - a[0])) / k;
        const r = Math.hypot(a[0] - cx, a[1] - cy), metres = r / scale;
        if (metres >= 14 && metres <= 45) { ring = { cx, cy, r }; runFrom = i; runTo = j; }
      }
    }
    i = Math.max(i, j);
  }
  // Still going round when the stretch ends: look further ahead so the arrow stands at the real exit.
  const last = drawn.length - 2;
  if (ring && after < 200 && to < data.total && [last, last - 1, last - 2].every(i => i > 0 && Math.abs(turn(i)) >= 3)) return turnShape(path, metres, box, after + 50);
  // Only a short lead-in and lead-out around the circle, so the circle itself gets the room.
  if (ring && !fixed) return turnShape(path, metres, box, Math.max(15, from + 4 * runTo + 20 - metres), Math.max(10, metres - (from + 4 * Math.max(0, runFrom - 5))), true);
  return { d: drawn.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(''), head: { x: end[0], y: end[1], deg }, ring };
}
