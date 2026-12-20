// The Routing API's logic on top of the routing pool: one route with turn-by-turn steps, up to three
// alternatives, via points, a distance matrix and "which driver is nearest by road". Every road
// calculation goes through the same pool (one at a time, bounded queue), so a big request cannot
// starve other callers: pairs are routed one after another and each yields to the queue.
import {buildManeuvers, distance} from '../lib/navigation.ts';

const MODES = ['car', 'bike', 'foot'];
const error = (message, status = 400) => Object.assign(new Error(message), {status});
export const isPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] >= 35.5 && p[0] <= 42 && p[1] >= 66 && p[1] <= 76.5;
const point = (p, name) => { if (!isPoint(p)) throw error(`${name}: [широта, долгота] в Таджикистане`); return p };
const defaultSpeed = mode => mode === 'car' ? 35 : mode === 'bike' ? 15 : 5;
const geoLine = path => ({type: 'LineString', coordinates: path.map(([lat, lon]) => [lon, lat])});
const roundM = m => Math.round(m);

function options(input) {
  const mode = input.mode ?? 'car';
  if (!MODES.includes(mode)) throw error('Режим: car, bike, foot');
  let speed = defaultSpeed(mode);
  if (input.speedKmh !== undefined) {
    if (!Number.isFinite(input.speedKmh) || input.speedKmh < 3 || input.speedKmh > 130) throw error('speedKmh: от 3 до 130');
    speed = input.speedKmh;
  }
  let heading;
  if (input.heading !== undefined) {
    if (!Number.isFinite(input.heading) || input.heading < 0 || input.heading > 360) throw error('heading: от 0 до 360 градусов');
    heading = input.heading;
  }
  return {mode, speed, heading};
}

export function stepsOf(path) {
  const list = buildManeuvers(path);
  return list.map((m, i) => ({
    instruction: m.instruction,
    maneuver: m.kind,
    distanceMeters: roundM((list[i + 1]?.metersFromStart ?? m.metersFromStart) - m.metersFromStart),
    startMeters: roundM(m.metersFromStart),
    location: [path[m.index][1], path[m.index][0]],
  }));
}

export function createRouteService(pool) {
  const ask = (start, end, {mode, speed, heading}, maxRoutes = 1) =>
    pool.request({start, end, network: mode, maxRoutes, speed, ...(heading === undefined ? {} : {heading})});

  /** weight: how many calculations a request is worth for the key's rate limit. */
  function routeWeight(input) { return 1 + (Array.isArray(input.waypoints) ? input.waypoints.length : 0) }

  async function route(input) {
    const start = point(input.start, 'start'), end = point(input.end, 'end'), opt = options(input);
    const waypoints = input.waypoints ?? [];
    if (!Array.isArray(waypoints) || waypoints.length > 3) throw error('waypoints: не более 3 промежуточных точек');
    waypoints.forEach((p, i) => point(p, `waypoints[${i}]`));
    const alternatives = input.alternatives === undefined ? 1 : input.alternatives;
    if (!Number.isInteger(alternatives) || alternatives < 1 || alternatives > 3) throw error('alternatives: от 1 до 3');
    const steps = input.steps === true;
    let routes, startGap, endGap;
    if (!waypoints.length) {
      const result = await ask(start, end, opt, alternatives);
      if (result.error) throw error(result.error, 422);
      routes = result.routes.map(r => ({path: r.path, meters: r.meters, seconds: r.seconds, turns: r.turns}));
      startGap = result.startGap; endGap = result.endGap;
    } else {
      const stops = [start, ...waypoints, end], legs = [];
      for (let i = 0; i < stops.length - 1; i++) {
        const result = await ask(stops[i], stops[i + 1], {...opt, heading: i === 0 ? opt.heading : undefined});
        if (result.error) throw error(`Участок ${i + 1}: ${result.error}`, 422);
        legs.push(result);
        if (i === 0) startGap = result.startGap;
        if (i === stops.length - 2) endGap = result.endGap;
      }
      const path = [];
      for (const leg of legs) path.push(...(path.length ? leg.routes[0].path.slice(1) : leg.routes[0].path));
      routes = [{path, meters: legs.reduce((s, l) => s + l.routes[0].meters, 0), seconds: legs.reduce((s, l) => s + l.routes[0].seconds, 0), turns: legs.reduce((s, l) => s + (l.routes[0].turns ?? 0), 0),
        legs: legs.map(l => ({distanceMeters: roundM(l.routes[0].meters), durationSeconds: l.routes[0].seconds}))}];
    }
    return {
      mode: opt.mode, traffic: false, coordinatesOrder: 'longitude,latitude',
      routes: routes.map(r => ({
        distanceMeters: r.meters, durationSeconds: r.seconds, turns: r.turns, geometry: geoLine(r.path),
        ...(r.legs ? {legs: r.legs} : {}), ...(steps ? {steps: stepsOf(r.path)} : {}),
      })),
      startGap, endGap,
    };
  }

  const list = (value, name, max) => {
    if (!Array.isArray(value) || !value.length || value.length > max) throw error(`${name}: от 1 до ${max} точек`);
    return value.map((p, i) => point(p, `${name}[${i}]`));
  };
  const straightRoadFactor = 1.35;

  function matrixWeight(input) {
    const s = Array.isArray(input.sources) ? input.sources.length : 0, d = Array.isArray(input.destinations) ? input.destinations.length : 0;
    return input.method === 'estimate' ? 1 : Math.max(1, s * d);
  }

  async function matrix(input) {
    const opt = options(input), method = input.method ?? 'exact';
    if (!['exact', 'estimate'].includes(method)) throw error('method: exact или estimate');
    const exact = method === 'exact';
    const sources = list(input.sources, 'sources', exact ? 25 : 100), destinations = list(input.destinations, 'destinations', exact ? 25 : 100);
    if (exact && sources.length * destinations.length > 25) throw error('Для method=exact не более 25 пар (sources × destinations). Для больших таблиц используйте method=estimate');
    const distances = [], durations = [];
    if (!exact) {
      for (const a of sources) {
        const dRow = [], tRow = [];
        for (const b of destinations) { const m = distance(a, b) * straightRoadFactor; dRow.push(roundM(m)); tRow.push(Math.round(m / (opt.speed / 3.6))) }
        distances.push(dRow); durations.push(tRow);
      }
      return {mode: opt.mode, method, estimated: true, note: 'Оценка по прямой ×1,35, не по дорогам', distances, durations};
    }
    const deadline = Date.now() + 40000;
    let failed = 0;
    for (const a of sources) {
      const dRow = [], tRow = [];
      for (const b of destinations) {
        if (distance(a, b) < 25) { dRow.push(0); tRow.push(0); continue }
        let result = null;
        if (Date.now() < deadline) { try { result = await ask(a, b, opt) } catch (e) { if (e.status === 503 && /занят/.test(e.message)) throw e } }
        if (!result || result.error) { dRow.push(null); tRow.push(null); failed++; continue }
        dRow.push(result.routes[0].meters); tRow.push(result.routes[0].seconds);
      }
      distances.push(dRow); durations.push(tRow);
    }
    return {mode: opt.mode, method, estimated: false, traffic: false, distances, durations, ...(failed ? {unreachablePairs: failed} : {})};
  }

  function nearestWeight(input) { return Number.isInteger(input.top) ? Math.min(10, Math.max(1, input.top)) : 3 }

  async function nearest(input) {
    const opt = options(input), target = point(input.target, 'target');
    if (!Array.isArray(input.candidates) || !input.candidates.length || input.candidates.length > 100) throw error('candidates: от 1 до 100 точек');
    const top = input.top === undefined ? 3 : input.top;
    if (!Number.isInteger(top) || top < 1 || top > 10) throw error('top: от 1 до 10');
    const direction = input.direction ?? 'to';
    if (!['to', 'from'].includes(direction)) throw error('direction: to (кандидат → цель) или from (цель → кандидат)');
    const candidates = input.candidates.map((c, i) => {
      const p = Array.isArray(c) ? c : c?.point;
      point(p, `candidates[${i}]`);
      return {id: Array.isArray(c) || c.id === undefined ? i : c.id, point: p, straightMeters: roundM(distance(p, target))};
    }).sort((a, b) => a.straightMeters - b.straightMeters);
    const deadline = Date.now() + 40000, found = [], unreachable = [];
    // Straight distance only orders the candidates; the answer is always by road.
    for (const c of candidates) {
      if (found.length >= top || Date.now() > deadline || found.length + unreachable.length >= top * 2) break;
      if (c.straightMeters < 25) { found.push({...c, distanceMeters: c.straightMeters, durationSeconds: 0}); continue }
      let result = null;
      try { result = direction === 'to' ? await ask(c.point, target, opt) : await ask(target, c.point, opt) } catch (e) { if (e.status === 503) throw e }
      if (!result || result.error) { unreachable.push(c.id); continue }
      found.push({...c, distanceMeters: result.routes[0].meters, durationSeconds: result.routes[0].seconds});
    }
    found.sort((a, b) => a.durationSeconds - b.durationSeconds);
    return {mode: opt.mode, traffic: false, direction, results: found.map(({id, point: p, straightMeters, distanceMeters, durationSeconds}) => ({id, point: p, distanceMeters, durationSeconds, straightMeters})), unreachable};
  }

  return {route, matrix, nearest, routeWeight, matrixWeight, nearestWeight};
}
