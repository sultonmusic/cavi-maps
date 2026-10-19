// Where two house outlines overlap, and how to cut one back to the other's wall. Shared by
// scripts/fix-country-overlaps.mjs, scripts/fix-shaydon-duplicates.mjs and the map, which draws
// only one of two Shaydon footprints that stand on each other.
//
// Outlines are flat lists of corners [x0, y0, x1, y1, …] without the closing corner, in any
// winding, in any planar unit (metres, or the house files' world units).

/** Twice the signed area of a flat outline. */
function twiceArea(ring) {
  let twice = 0
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) twice += ring[j] * ring[i + 1] - ring[i] * ring[j + 1]
  return twice
}

/** The area of a flat outline. */
export const ringArea = ring => Math.abs(twiceArea(ring)) / 2

/** The area of `subject` (flat, any shape, any winding) inside the triangle a, b, c, which must
    turn counter-clockwise in the maths sense. Sutherland–Hodgman: a concave subject may leave
    zero-width bridges in the clip, and those add no area. */
function areaInTriangle(subject, ax, ay, bx, by, cx, cy) {
  let poly = subject
  const edges = [ax, ay, bx, by, bx, by, cx, cy, cx, cy, ax, ay]
  for (let e = 0; e < 12 && poly.length >= 6; e += 4) {
    const px = edges[e], py = edges[e + 1], dx = edges[e + 2] - px, dy = edges[e + 3] - py, input = poly
    poly = []
    for (let i = 0, n = input.length; i < n; i += 2) {
      const x0 = input[i], y0 = input[i + 1], x1 = input[(i + 2) % n], y1 = input[(i + 3) % n]
      const s0 = dx * (y0 - py) - dy * (x0 - px), s1 = dx * (y1 - py) - dy * (x1 - px)
      if (s0 >= 0) poly.push(x0, y0)
      if ((s0 >= 0) !== (s1 >= 0)) { const t = s0 / (s0 - s1); poly.push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t) }
    }
  }
  return poly.length >= 6 ? Math.abs(twiceArea(poly)) / 2 : 0
}

/** The exact area two simple outlines share. `b` is split into a fan of triangles from its first
    corner; each triangle counts with the sign of its turn, so a concave `b` is measured exactly.
    A clockwise `b` turns every sign over, hence the absolute value. */
export function overlapArea(a, b) {
  let sum = 0
  const x0 = b[0], y0 = b[1]
  for (let i = 2; i + 3 < b.length; i += 2) {
    const x1 = b[i], y1 = b[i + 1], x2 = b[i + 2], y2 = b[i + 3]
    const turn = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)
    if (turn > 0) sum += areaInTriangle(a, x0, y0, x1, y1, x2, y2)
    else if (turn < 0) sum -= areaInTriangle(a, x0, y0, x2, y2, x1, y1)
  }
  return Math.abs(sum)
}

/** The box [minX, minY, maxX, maxY] of a flat outline. */
export function ringBox(ring) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < ring.length; i += 2) {
    if (ring[i] < minX) minX = ring[i]
    if (ring[i] > maxX) maxX = ring[i]
    if (ring[i + 1] < minY) minY = ring[i + 1]
    if (ring[i + 1] > maxY) maxY = ring[i + 1]
  }
  return [minX, minY, maxX, maxY]
}

/** Whether two boxes share more than an edge. */
export const boxesMeet = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

/** The part of `ring` on the far side of the line through p and q from point s, or null when the
    line crosses the outline other than twice (the rest would fall into pieces, or nothing is cut). */
function cutAt(ring, px, py, qx, qy, sx, sy) {
  const dx = qx - px, dy = qy - py
  const away = dx * (sy - py) - dy * (sx - px) > 0 ? -1 : 1
  const n = ring.length, sides = []
  for (let i = 0; i < n; i += 2) sides.push(away * (dx * (ring[i + 1] - py) - dy * (ring[i] - px)))
  let changes = 0
  for (let k = 0, m = sides.length; k < m; k++) if ((sides[k] > 0) !== (sides[(k + 1) % m] > 0)) changes++
  if (changes !== 2) return null
  const out = []
  for (let i = 0, k = 0; i < n; i += 2, k++) {
    const s0 = sides[k], s1 = sides[(k + 1) % sides.length]
    if (s0 > 0) out.push(ring[i], ring[i + 1])
    if ((s0 > 0) !== (s1 > 0)) {
      const t = s0 / (s0 - s1), x1 = ring[(i + 2) % n], y1 = ring[(i + 3) % n]
      out.push(ring[i] + (x1 - ring[i]) * t, ring[i + 1] + (y1 - ring[i + 1]) * t)
    }
  }
  return out.length >= 6 ? out : null
}

/** `ring` cut back along one wall line of `other`, so the two no longer stand on each other: of
    the wall lines that cross `ring` just twice and leave at most `left` of the overlap, the one
    that keeps most of `ring`. Null when none of them loses at most `spare` of the area outside
    `other` (a corner overlap, or one outline deep inside the other). */
export function cutBack(ring, other, { left, spare }) {
  const outside = ringArea(ring) - overlapArea(other, ring)
  let mx = 0, my = 0
  for (let i = 0; i < other.length; i += 2) { mx += other[i]; my += other[i + 1] }
  mx /= other.length / 2; my /= other.length / 2
  let best = null, bestArea = 0
  for (let i = 0, n = other.length; i < n; i += 2) {
    const px = other[i], py = other[i + 1], qx = other[(i + 2) % n], qy = other[(i + 3) % n]
    if (px === qx && py === qy) continue
    // The far side of a wall is away from the middle of the house it belongs to.
    const piece = cutAt(ring, px, py, qx, qy, mx, my)
    if (!piece) continue
    const area = ringArea(piece)
    if (area <= bestArea || outside - area > spare) continue
    if (overlapArea(other, piece) > left) continue
    best = piece; bestArea = area
  }
  return best
}
