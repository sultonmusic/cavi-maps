// The plain look of ordinary neighbourhoods, as 2GIS draws them: one dwelling to a plot, every one
// the same square. The footprints in the data also hold the sheds, bathhouses and toilets of a
// courtyard, traced from aerial pictures; the public map leaves those out. Nothing in the files
// changes, and the admin panel still shows every outline.

/** Side of the square drawn for a dwelling, metres. */
export const SIDE = 9;
/** Smaller footprints are outbuildings. */
export const SMALLEST = 40;
/** Larger ones (schools, halls, blocks of flats) keep their own outline. */
export const LARGEST = 450;
/** A small unnumbered footprint this close to a dwelling is one of its outbuildings. */
export const PLOT = 18;
/** Footprints under this size, without a number, count as small. */
export const MODEST = 80;
/** Closer than this the two squares would run into each other: one of them stays. */
export const NEAR = 11;
/** A small footprint with nothing else this near is the dwelling of its plot, not a shed. */
export const LONE = 22;
/** Below this it is not a dwelling at all. */
export const TINY = 15;

export const KEEP = 0, SQUARE = 1, DROP = 2;

/** What to do with each footprint. `items`: middle `x`, `y` in metres, `area` in m², `keep` for one
    that must stay as it is (named, edited, not a dwelling), `first` for one preferred (numbered),
    `fixed` for a house checked by hand: always drawn, and others make way for it. */
export function planPlots(items) {
  const plan = new Uint8Array(items.length), cells = new Map();
  const order = [], small = [], standing = [];
  items.forEach((item, i) => {
    if (!item.fixed && (item.keep || item.area > LARGEST)) { standing.push(item); return; }
    if (item.area < SMALLEST && !item.first && !item.fixed) { plan[i] = DROP; small.push(i); } else order.push(i);
  });
  const rank = item => item.fixed ? 2 : item.first ? 1 : 0;
  order.sort((a, b) => rank(items[b]) - rank(items[a]) || items[b].area - items[a].area || a - b);
  for (const i of order) {
    const { x, y, area, first, fixed } = items[i], cx = Math.floor(x / PLOT), cy = Math.floor(y / PLOT);
    let taken = false;
    for (let dx = -1; dx <= 1 && !taken && !fixed; dx++) for (let dy = -1; dy <= 1 && !taken; dy++) {
      // A small footprint gives way across the whole plot; a numbered one beside a hand-checked
      // house is that house's neighbour, not its shed.
      taken = (cells.get(`${cx + dx},${cy + dy}`) ?? []).some(([px, py, checked]) =>
        Math.hypot(px - x, py - y) < (area < MODEST && !(first && checked) ? PLOT : NEAR));
    }
    if (taken) { plan[i] = DROP; continue; }
    plan[i] = SQUARE;
    const key = `${cx},${cy}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push([x, y, !!fixed]);
  }
  // Small footprints standing alone: nothing drawn, and no school or hall, anywhere near.
  const taken = new Map(), cell = (x, y) => `${Math.floor(x / LONE)},${Math.floor(y / LONE)}`;
  const mark = ({ x, y }) => { const key = cell(x, y); if (!taken.has(key)) taken.set(key, []); taken.get(key).push([x, y]); };
  standing.forEach(mark);
  order.forEach(i => { if (plan[i] === SQUARE) mark(items[i]); });
  small.sort((a, b) => items[b].area - items[a].area || a - b);
  for (const i of small) {
    const { x, y, area } = items[i];
    if (area < TINY) continue;
    let near = false;
    for (let dx = -1; dx <= 1 && !near; dx++) for (let dy = -1; dy <= 1 && !near; dy++) {
      near = (taken.get(cell(x + dx * LONE, y + dy * LONE)) ?? []).some(([px, py]) => Math.hypot(px - x, py - y) < LONE);
    }
    if (!near) { plan[i] = SQUARE; mark(items[i]); }
  }
  return plan;
}

/** Area and the direction of the longest wall of an outline given as flat x, y pairs (not closed). */
export function measure(points) {
  let twice = 0, longest = 0, angle = 0;
  for (let i = 0; i < points.length; i += 2) {
    const j = (i + 2) % points.length;
    const dx = points[j] - points[i], dy = points[j + 1] - points[i + 1];
    twice += (points[i] - points[0]) * (points[j + 1] - points[1]) - (points[j] - points[0]) * (points[i + 1] - points[1]);
    if (dx * dx + dy * dy > longest) { longest = dx * dx + dy * dy; angle = Math.atan2(dy, dx); }
  }
  return { area: Math.abs(twice) / 2, angle };
}

/** Corners of a square of half side `half` about x, y, turned by `angle`, as flat x, y pairs. */
export function square(x, y, half, angle) {
  const c = Math.cos(angle) * half, s = Math.sin(angle) * half;
  return [x - c + s, y - s - c, x + c + s, y + s - c, x + c - s, y + s + c, x - c - s, y - s + c];
}
