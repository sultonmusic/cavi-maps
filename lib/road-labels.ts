/**
 * Road numbers and names on the label canvas: US-style shields ("R-303" on white, "РБ04" blue with
 * a red band) spaced along each road, and main-road names written along the line.
 *
 * Placement is worked out once per route set (setRoutes): every continuous stretch gets anchors at a
 * fixed screen spacing, each with the zoom from which it shows (coarse to fine, like map tiles), so
 * a frame only walks the anchors that are due, projects them and runs the same box collision as the
 * other labels. Per-frame budgets keep the canvas cheap.
 */
import type { Map as GLMap } from 'maplibre-gl'
import { createRoadGuide, type Guide } from './road-guide'
import { isSignKind, roadSign, SIGN_PATH, SIGN_RED, type SignKind } from './road-sign'
import { buildChains, isLabelled, shieldOf, type RoadRoute, type RouteChain, type RouteHw, type ShieldKind } from './road-routes'

export { buildChains } from './road-routes'

type FrameLabel = { lon: number; lat: number; name: string; kind: string; minzoom: number; maxzoom: number | null; owner?: string; offset?: number }
export type RoadLabelFrame = {
  ctx: CanvasRenderingContext2D
  map: Pick<GLMap, 'project'> & Partial<Pick<GLMap, 'getBearing'>>
  zoom: number; width: number; height: number; floor: number
  west: number; east: number; south: number; north: number
  /** Screen boxes [x0, y0, x1, y1] already taken by labels drawn this frame. */
  occupied: number[][]
  /** The 3D view: official numbers stand as signs by the road instead of lying flat on it. */
  banners?: boolean
  /** Tap targets: a road label comes back from labelAt/pick as kind 'route' with the route id as owner. */
  boxes: { box: number[]; label: FrameLabel }[]
}
export type Anchor = { s: number; lon: number; lat: number; level: number }

export const SHIELD_SPACING_PX = 320
export const SHIELD_FINE_ZOOM = 14
export const NAME_SPACING_PX = 560
export const NAME_FINE_ZOOM = 18
export const MIN_CHAIN_METERS = 60
export const MAX_SHIELDS_PER_FRAME = 70
export const MAX_NAMES_PER_FRAME = 45
export const MAX_TURN_DEG = 30
export const MAX_TOTAL_TURN_DEG = 60

/** Numbers without a road sign of their own (lib/road-sign.ts) keep a plain plate. */
export const SHIELD_STYLE: Record<Exclude<ShieldKind, SignKind>, { fill: string; ring: string; edge: string; text: string }> = {
  local: { fill: '#ffffff', ring: '#8c8c8c', edge: '#8c8c8c', text: '#3a3a3a' },
  foreign: { fill: '#eeeeea', ring: '#a3a3a3', edge: '#a3a3a3', text: '#5a5a5a' },
  // A Cavi Maps project number: white with a dashed teal edge, so it never passes for an official one.
  project: { fill: '#ffffff', ring: '#0e8a6e', edge: '#0e8a6e', text: '#0b6b56' },
}
const NAME_FILL = '#4a463d', HALO = '#ffffffeb', HALO_WIDTH = 3.5
const RAD = Math.PI / 180

/** Ground metres per screen pixel (512 px tiles, as MapLibre). */
export function metersPerPixel(zoom: number, lat: number): number {
  return 40075016.686 * Math.cos(lat * RAD) / (512 * 2 ** zoom)
}

function visibleZoom(hw: RouteHw) { return hw === 'motorway' || hw === 'trunk' || hw === 'primary' ? 7 : hw === 'secondary' || hw === 'tertiary' ? 10 : 13 }
const KIND_MIN: Record<ShieldKind, number> = { rb: 7, ah: 7.5, e: 7.5, rj: 9, old: 10, local: 10, foreign: 11, project: 11 }
export function shieldMinZoom(route: RoadRoute): number {
  const shield = route.ref ? shieldOf(route) : null
  if (!shield) return 99
  return Math.max(KIND_MIN[shield.kind], visibleZoom(route.hw))
}
const NAME_MIN: Record<RouteHw, number> = { motorway: 12.5, trunk: 12.5, primary: 13, secondary: 14, tertiary: 14.5, other: 15 }
export function nameMinZoom(route: RoadRoute): number { return NAME_MIN[route.hw] ?? 15 }
const HW_RANK: Record<RouteHw, number> = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, other: 5 }

function trailingZeros(value: number) { let count = 0; while (value > 0 && value % 2 === 0 && count < 8) { value /= 2; count++ } return count }
function pointAt(chain: RouteChain, s: number): [number, number] {
  const { line, cum } = chain
  if (s <= 0) return line[0]
  if (s >= chain.length) return line[line.length - 1]
  let lo = 0, hi = cum.length - 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid }
  const span = cum[hi] - cum[lo], t = span ? (s - cum[lo]) / span : 0
  return [line[lo][0] + (line[hi][0] - line[lo][0]) * t, line[lo][1] + (line[hi][1] - line[lo][1]) * t]
}

/**
 * Anchors along one stretch, each with the zoom from which it is drawn. At zoom zFine they are
 * spacingPx apart; each zoom level out keeps every second one, so the screen spacing stays the
 * same. The middle one appears once the stretch is about half the spacing long on screen.
 * Sorted by level (coarse first).
 */
export function anchorsAlong(chain: RouteChain, spacingPx: number, zFine: number, zMin: number): Anchor[] {
  const length = chain.length
  if (!(length > 0)) return []
  const middle = pointAt(chain, length / 2)
  const spacing = spacingPx * metersPerPixel(zFine, middle[1])
  const zLen = Math.min(zFine, Math.max(zMin, Math.ceil(zFine - Math.log2(2 * length / spacing))))
  const reach = Math.floor(length / 2 / spacing)
  const anchors: Anchor[] = []
  for (let j = -reach; j <= reach; j++) {
    const s = length / 2 + j * spacing
    const level = j === 0 ? zLen : Math.max(zLen, zFine - trailingZeros(Math.abs(j)))
    const [lon, lat] = pointAt(chain, s)
    anchors.push({ s, lon, lat, level })
  }
  return anchors.sort((a, b) => a.level - b.level || Math.abs(a.s - length / 2) - Math.abs(b.s - length / 2))
}

/** Drops anchors that sit too close to an anchor already kept at the same or a coarser level
 * (the other carriageway of a dual road, or where stretches meet). A grid per level keeps this
 * linear: its cell is the largest clearance of that level, so the 3x3 cells around an anchor hold
 * every kept anchor that could be too close. */
export function thinAnchors<T extends { anchor: Anchor }>(items: T[], spacingPx: number, zFine: number): T[] {
  const sorted = items.slice().sort((a, b) => a.anchor.level - b.anchor.level)
  const kept: T[] = [], xs: number[] = [], ys: number[] = []
  // One east-west scale for the whole road, so nearby anchors keep their true distance.
  const kx = 111320 * Math.cos((sorted[0]?.anchor.lat ?? 0) * RAD)
  let grid = new Map<string, number[]>(), level = NaN, cell = 1
  const put = (i: number) => {
    const key = `${Math.floor(xs[i] / cell)},${Math.floor(ys[i] / cell)}`
    const bucket = grid.get(key)
    if (bucket) bucket.push(i)
    else grid.set(key, [i])
  }
  for (const item of sorted) {
    const { lon, lat } = item.anchor
    if (item.anchor.level !== level) {
      level = item.anchor.level
      cell = Math.max(1, 0.5 * spacingPx * metersPerPixel(zFine, 0) * 2 ** (zFine - level))
      grid = new Map()
      for (let i = 0; i < kept.length; i++) put(i)
    }
    const limit = 0.5 * spacingPx * metersPerPixel(zFine, lat) * 2 ** (zFine - level)
    const x = lon * kx, y = lat * 110540
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell)
    let clash = false
    for (let gx = cx - 1; gx <= cx + 1 && !clash; gx++) for (let gy = cy - 1; gy <= cy + 1 && !clash; gy++) {
      for (const i of grid.get(`${gx},${gy}`) ?? []) {
        const dx = xs[i] - x, dy = ys[i] - y
        if (dx * dx + dy * dy < limit * limit) { clash = true; break }
      }
    }
    if (clash) continue
    kept.push(item); xs.push(x); ys.push(y); put(kept.length - 1)
  }
  return kept
}

/**
 * Glyph positions for text written along a projected line: centred, reading left to right, one
 * angle per glyph from the segment under its centre. null when the line bends too sharply
 * (over 30 degrees between segments, or 60 in all) or is shorter than the text.
 */
export function layoutAlong(points: { x: number; y: number }[], advances: number[]): { x: number; y: number; angle: number }[] | null {
  let line = points.filter((point, i) => i === 0 || Math.hypot(point.x - points[i - 1].x, point.y - points[i - 1].y) > 0.01)
  if (line.length < 2) return null
  if (line[line.length - 1].x < line[0].x) line = line.slice().reverse()
  const angles: number[] = [], cum = [0]
  for (let i = 1; i < line.length; i++) {
    angles.push(Math.atan2(line[i].y - line[i - 1].y, line[i].x - line[i - 1].x))
    cum.push(cum[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y))
  }
  let total = 0
  for (let i = 1; i < angles.length; i++) {
    let turn = Math.abs(angles[i] - angles[i - 1])
    if (turn > Math.PI) turn = 2 * Math.PI - turn
    if (turn > MAX_TURN_DEG * RAD) return null
    total += turn
  }
  if (total > MAX_TOTAL_TURN_DEG * RAD) return null
  const textLength = advances.reduce((sum, value) => sum + value, 0)
  const length = cum[cum.length - 1]
  if (textLength > length + 0.5) return null
  let at = (length - textLength) / 2, segment = 0
  const result: { x: number; y: number; angle: number }[] = []
  for (const advance of advances) {
    const centre = at + advance / 2
    while (segment < angles.length - 1 && cum[segment + 1] < centre) segment++
    const span = cum[segment + 1] - cum[segment], t = span ? (centre - cum[segment]) / span : 0
    result.push({
      x: line[segment].x + (line[segment + 1].x - line[segment].x) * t,
      y: line[segment].y + (line[segment + 1].y - line[segment].y) * t,
      angle: angles[segment],
    })
    at += advance
  }
  return result
}

type ShieldRoute = { route: RoadRoute; shield: NonNullable<ReturnType<typeof shieldOf>>; minZoom: number; bbox: RoadRoute['bbox']; anchors: Anchor[]; chains: RouteChain[]; posts?: SignPost[] }
/** Where signs stand in the 3D view: (lon, lat) beside the carriageway, on the right of the way the
 * line runs; `road` on it, on the segment from `a` to `b`, heading `heading` degrees from north. */
export type SignPost = { lon: number; lat: number; road: { lon: number; lat: number }; a: [number, number]; b: [number, number]; heading: number; guides?: (Guide | undefined)[] }
export const SIGN_POST_METERS = 100
export const SIGN_POST_OFFSET = 9
/** The 3D signs: from this tilt and zoom on. */
export const SIGNS_MIN_PITCH = 30
export const SIGNS_MIN_ZOOM = 14.5
const MAX_SIGNS_PER_FRAME = 24
const MAX_BOARDS = 3

/** A post 40 m into each stretch, then every SIGN_POST_METERS. */
export function signPosts(chains: RouteChain[]): SignPost[] {
  const posts: SignPost[] = []
  for (const chain of chains) {
    const { line, cum, length } = chain
    let i = 1
    for (let s = Math.min(40, length / 2); s < length; s += SIGN_POST_METERS) {
      while (i < line.length - 1 && cum[i] < s) i++
      const [lon0, lat0] = line[i - 1], [lon1, lat1] = line[i]
      const t = cum[i] > cum[i - 1] ? Math.min(1, Math.max(0, (s - cum[i - 1]) / (cum[i] - cum[i - 1]))) : 0
      const kx = 111320 * Math.cos(lat0 * RAD), ky = 110540
      const dx = (lon1 - lon0) * kx, dy = (lat1 - lat0) * ky, run = Math.hypot(dx, dy) || 1
      const road = { lon: lon0 + (lon1 - lon0) * t, lat: lat0 + (lat1 - lat0) * t }
      posts.push({ lon: road.lon + dy / run * SIGN_POST_OFFSET / kx, lat: road.lat - dx / run * SIGN_POST_OFFSET / ky, road, a: line[i - 1], b: line[i], heading: Math.atan2(dx, dy) / RAD })
    }
  }
  return posts
}
type NamePart = { chain: RouteChain; bbox: RoadRoute['bbox']; anchors: Anchor[] }
/** The ways of one road that carry one name. Their stretches and anchors are worked out the first
 * time the name can show (in view, close enough), so setRoutes stays cheap for the whole country. */
type NameGroup = { route: RoadRoute; text: string; minZoom: number; weight: number; lines: [number, number][][]; bbox: RoadRoute['bbox']; length: number; parts: NamePart[] | null }

function chainBox(chain: RouteChain): RoadRoute['bbox'] {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity
  for (const [lon, lat] of chain.line) { west = Math.min(west, lon); east = Math.max(east, lon); south = Math.min(south, lat); north = Math.max(north, lat) }
  return [west, south, east, north]
}
const inView = (box: RoadRoute['bbox'], f: RoadLabelFrame) => box[2] >= f.west && box[0] <= f.east && box[3] >= f.south && box[1] <= f.north
const overlaps = (box: number[], occupied: number[][]) => occupied.some(other => other[0] < box[2] && other[2] > box[0] && other[1] < box[3] && other[3] > box[1])

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/** A road sign (lib/road-sign.ts) w CSS pixels wide at (0, 0). `full` writes the road's kind on it. */
function paintSign(ctx: CanvasRenderingContext2D, text: string, kind: SignKind, w: number, full = false) {
  const sign = roadSign(kind, text)
  ctx.save()
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'
  if (!sign.shield) {
    // A plate 100 × 58: rounder or squarer with the kind, dashed for a number that is not official.
    ctx.scale(w / 100, w / 100)
    const radius = sign.round * 50
    ctx.fillStyle = '#8d97a1'; roundRect(ctx, 0, 0, 100, 58, radius + 4); ctx.fill()
    ctx.fillStyle = sign.dashed ? sign.color : '#fff'; roundRect(ctx, 1.5, 1.5, 97, 55, radius + 3); ctx.fill()
    ctx.fillStyle = sign.color; roundRect(ctx, 6, 6, 88, 46, radius); ctx.fill()
    if (sign.dashed) { ctx.strokeStyle = sign.ring; ctx.lineWidth = 3; ctx.setLineDash([8, 5]); ctx.stroke() }
    ctx.fillStyle = sign.text
    if (full) { ctx.font = '700 11px "Arial Narrow",Arial'; ctx.fillText(sign.label, 50, 18, 82) }
    ctx.font = `700 ${full ? 26 : 30}px "Arial Narrow",Arial`
    ctx.fillText(sign.plate, 50, full ? 44 : 40, 82)
    ctx.restore()
    return
  }
  const path = new Path2D(SIGN_PATH)
  ctx.scale(w / 100, w / 100)
  ctx.save(); ctx.translate(0, 3); ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.fill(path); ctx.restore()
  ctx.fillStyle = '#fff'; ctx.fill(path)
  ctx.strokeStyle = '#8d97a1'; ctx.lineWidth = 2; ctx.stroke(path)
  ctx.save()
  ctx.translate(50, 50); ctx.scale(0.9, 0.9); ctx.translate(-50, -50)
  ctx.clip(path)
  ctx.fillStyle = sign.color; ctx.fillRect(0, 0, 100, 102)
  ctx.fillStyle = SIGN_RED; ctx.fillRect(0, 0, 100, 34)
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 34, 100, 4)
  ctx.restore()
  ctx.fillStyle = '#fff'
  ctx.font = full ? '700 12px "Arial Narrow",Arial' : '700 27px "Arial Narrow",Arial'
  ctx.fillText(full ? sign.label : sign.code, 50, full ? 26 : 31, 76)
  ctx.font = `700 ${sign.number.length > 3 ? 34 : sign.number.length > 2 ? 40 : 48}px "Arial Narrow",Arial`
  ctx.fillText(sign.number, 50, 75, 76)
  ctx.restore()
}
/** A sign's height for its width. */
const signRatio = (kind: SignKind) => kind === 'rb' ? 1.02 : 0.58

/** White arrow of length `size` centred at (x, y): 0 up, 90 right, -90 left. */
function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, degrees: number) {
  ctx.save()
  ctx.translate(x, y); ctx.rotate(degrees * RAD)
  ctx.beginPath()
  ctx.moveTo(0, -size / 2); ctx.lineTo(size * 0.42, -size * 0.06); ctx.lineTo(size * 0.12, -size * 0.06); ctx.lineTo(size * 0.12, size / 2)
  ctx.lineTo(-size * 0.12, size / 2); ctx.lineTo(-size * 0.12, -size * 0.06); ctx.lineTo(-size * 0.42, -size * 0.06)
  ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill()
  ctx.restore()
}

const BOARD_W = 270, ROW_H = 44, BOARD_PAD = 10
type BoardTurn = { kind: SignKind; text: string } | null
function boardHeight(guide: Guide, turn: BoardTurn) {
  return BOARD_PAD * 2 + guide.towns.length * ROW_H + (turn ? ROW_H + 9 : 0)
}
/** The blue direction board at (0, 0), BOARD_W wide: the road's sign, the towns ahead, the turn off. */
function paintBoard(ctx: CanvasRenderingContext2D, guide: Guide, own: { kind: SignKind; text: string }, turn: BoardTurn) {
  const h = boardHeight(guide, turn), main = guide.towns.length * ROW_H
  ctx.fillStyle = '#fff'; roundRect(ctx, 0, 0, BOARD_W, h, 14); ctx.fill()
  ctx.fillStyle = '#0d3b75'; roundRect(ctx, 3, 3, BOARD_W - 6, h - 6, 11); ctx.fill()
  const sign = (kind: SignKind, text: string, centre: number, width: number) => {
    ctx.save(); ctx.translate(34 - width / 2, centre - width * signRatio(kind) / 2); paintSign(ctx, text, kind, width); ctx.restore()
  }
  const town = (row: GuideTownRow, top: number, way: number) => {
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
    ctx.font = '700 20px Arial'; ctx.fillText(row.name, 66, top + 21, 112)
    ctx.font = '400 13px Arial'; ctx.fillText(row.latin, 66, top + 37, 112)
    ctx.textAlign = 'right'
    ctx.font = '700 17px Arial'; ctx.fillText(`${row.km} км`, BOARD_W - 36, top + 28)
    arrow(ctx, BOARD_W - 20, top + 22, 20, way)
  }
  sign(own.kind, own.text, BOARD_PAD + Math.max(main, ROW_H) / 2, own.kind === 'rb' ? 44 : 48)
  guide.towns.forEach((row, i) => town(row, BOARD_PAD + i * ROW_H, 0))
  if (turn && guide.turn) {
    const top = BOARD_PAD + main + 9
    ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.fillRect(12, top - 5, BOARD_W - 24, 2)
    sign(turn.kind, turn.text, top + ROW_H / 2, turn.kind === 'rb' ? 36 : 46)
    town(guide.turn, top, guide.turn.side === 'right' ? 90 : -90)
  }
}
type GuideTownRow = Guide['towns'][number]

/** One shield in CSS pixels at (x, y) top-left; the caller scales for the device pixel ratio. */
function paintShield(ctx: CanvasRenderingContext2D, text: string, kind: Exclude<ShieldKind, SignKind>, x: number, y: number, w: number, h: number, font: number) {
  const style = SHIELD_STYLE[kind]
  const radius = 4.5
  ctx.fillStyle = style.edge
  roundRect(ctx, x, y, w, h, radius); ctx.fill()
  if (kind === 'project') {
    ctx.fillStyle = style.fill
    roundRect(ctx, x, y, w, h, radius); ctx.fill()
    ctx.save()
    ctx.strokeStyle = style.ring; ctx.lineWidth = 1.2; ctx.setLineDash([2.5, 1.8])
    roundRect(ctx, x + 0.6, y + 0.6, w - 1.2, h - 1.2, radius - 0.5); ctx.stroke()
    ctx.restore()
  } else {
    ctx.fillStyle = style.ring
    roundRect(ctx, x, y, w, h, radius); ctx.fill()
    ctx.fillStyle = style.fill
    roundRect(ctx, x + 1.2, y + 1.2, w - 2.4, h - 2.4, radius - 1); ctx.fill()
  }
  ctx.fillStyle = style.text
  ctx.font = `700 ${font}px Arial`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5)
}

export function createRoadLabels() {
  let shields: ShieldRoute[] = []
  let guider: ReturnType<typeof createRoadGuide> | null = null
  let names: NameGroup[] = []
  let covered = new Set<string>()
  const widths = new Map<string, number>()
  const advancesCache = new Map<string, number[]>()
  const bitmaps = new Map<string, { canvas: HTMLCanvasElement; w: number; h: number }>()

  function measure(ctx: CanvasRenderingContext2D, font: string, text: string) {
    const key = font + '|' + text
    let width = widths.get(key)
    if (width === undefined) { ctx.font = font; width = ctx.measureText(text).width; widths.set(key, width) }
    return width
  }
  function advances(ctx: CanvasRenderingContext2D, font: string, text: string) {
    const key = font + '|' + text
    let list = advancesCache.get(key)
    if (!list) { list = [...text].map(char => measure(ctx, font, char)); advancesCache.set(key, list) }
    return list
  }
  function shieldBitmap(ctx: CanvasRenderingContext2D, text: string, kind: ShieldKind, small: boolean, dpr: number) {
    const key = `${text}|${kind}|${small}|${dpr}`
    let bitmap = bitmaps.get(key)
    if (!bitmap) {
      const font = small ? 10.5 : 12, sign = isSignKind(kind)
      const w = sign ? (kind === 'rb' ? (small ? 28 : 34) : (small ? 36 : 44)) : Math.max(28, Math.ceil(measure(ctx, `800 ${font}px Arial`, text) + 14))
      const h = sign ? Math.ceil(w * signRatio(kind)) : small ? 17 : 20
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(w * dpr); canvas.height = Math.ceil(h * dpr)
      const paint = canvas.getContext('2d')
      if (paint) {
        paint.scale(dpr, dpr)
        if (isSignKind(kind)) paintSign(paint, text, kind, w)
        else paintShield(paint, text, kind, 0, 0, w, h, font)
      }
      bitmap = { canvas, w, h }
      if (bitmaps.size > 600) bitmaps.clear()
      bitmaps.set(key, bitmap)
    }
    return bitmap
  }

  /** Builds stretches and anchors for the routes to draw: numbered or named roads, and extra
   * strokes the admin labelled. Every way of every route passed hides its old per-way label. */
  function setRoutes(routes: RoadRoute[]) {
    covered = new Set<string>()
    for (const route of routes) for (const way of route.ways) covered.add(way.id)
    const drawn = routes.filter(route => isLabelled(route) && (!route.extra || route.edited))
    const nextShields: ShieldRoute[] = []
    const nextNames: NameGroup[] = []
    for (const route of drawn) {
      const shield = route.ref ? shieldOf(route) : null
      if (shield) {
        const chains = buildChains(route.ways.map(way => way.line)).filter(chain => chain.length >= MIN_CHAIN_METERS).sort((a, b) => b.length - a.length)
        const items = chains.flatMap(chain => anchorsAlong(chain, SHIELD_SPACING_PX, SHIELD_FINE_ZOOM, 6).map(anchor => ({ anchor })))
        const anchors = thinAnchors(items, SHIELD_SPACING_PX, SHIELD_FINE_ZOOM).map(item => item.anchor)
        if (anchors.length) nextShields.push({ route, shield, minZoom: shieldMinZoom(route), bbox: route.bbox, anchors, chains })
      }
      const byName = new Map<string, NameGroup>()
      const minZoom = nameMinZoom(route)
      for (const way of route.ways) {
        if (!way.name || way.line.length < 2) continue
        let group = byName.get(way.name)
        if (!group) {
          group = { route, text: way.name, minZoom, weight: HW_RANK[route.hw] ?? 5, lines: [], bbox: [Infinity, Infinity, -Infinity, -Infinity], length: 0, parts: null }
          byName.set(way.name, group)
          nextNames.push(group)
        }
        group.lines.push(way.line)
        const box = group.bbox, line = way.line, kx = 111320 * Math.cos(line[0][1] * RAD)
        let lastLon = line[0][0], lastLat = line[0][1], length = 0
        for (let i = 0; i < line.length; i++) {
          const lon = line[i][0], lat = line[i][1]
          if (lon < box[0]) box[0] = lon
          if (lat < box[1]) box[1] = lat
          if (lon > box[2]) box[2] = lon
          if (lat > box[3]) box[3] = lat
          const dx = (lon - lastLon) * kx, dy = (lat - lastLat) * 110540
          length += Math.sqrt(dx * dx + dy * dy)
          lastLon = lon; lastLat = lat
        }
        group.length += length
      }
    }
    nextShields.sort((a, b) => a.minZoom - b.minZoom || b.route.km - a.route.km)
    nextNames.sort((a, b) => a.weight - b.weight || b.length - a.length)
    shields = nextShields
    guider = null
    names = nextNames
  }

  function drawShields(frame: RoadLabelFrame) {
    const { ctx, map, zoom } = frame
    if (zoom < 6.5 || !shields.length) return
    const dpr = ctx.getTransform?.().a || 1
    const small = zoom < 10
    let drawn = 0
    ctx.save()
    for (const item of shields) {
      if (zoom < item.minZoom || !inView(item.bbox, frame)) continue
      // In the 3D view an official number stands by the road on its own post (drawSigns).
      if (frame.banners && isSignKind(item.shield.kind)) continue
      const { route } = item
      const shield = item.shield
      for (const anchor of item.anchors) {
        if (anchor.level > zoom) break
        if (anchor.lon < frame.west || anchor.lon > frame.east || anchor.lat < frame.south || anchor.lat > frame.north) continue
        const point = map.project([anchor.lon, anchor.lat])
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
        if (point.x < 20 || point.x > frame.width - 20 || point.y < frame.floor + 12 || point.y > frame.height - 12) continue
        const bitmap = shieldBitmap(ctx, shield.text, shield.kind, small, dpr)
        const x = Math.round(point.x - bitmap.w / 2), y = Math.round(point.y - bitmap.h / 2)
        const box = [x - 2, y - 2, x + bitmap.w + 2, y + bitmap.h + 2]
        if (overlaps(box, frame.occupied)) continue
        frame.occupied.push(box)
        frame.boxes.push({ box, label: { lon: anchor.lon, lat: anchor.lat, name: shield.text, kind: 'route', owner: route.id, minzoom: 0, maxzoom: null } })
        ctx.drawImage(bitmap.canvas, x, y, bitmap.w, bitmap.h)
        if (++drawn >= MAX_SHIELDS_PER_FRAME) { ctx.restore(); return }
      }
    }
    ctx.restore()
  }

  function nameParts(group: NameGroup): NamePart[] {
    if (group.parts) return group.parts
    const chains = buildChains(group.lines).filter(chain => chain.length >= MIN_CHAIN_METERS).sort((a, b) => b.length - a.length)
    const items = chains.flatMap(chain => anchorsAlong(chain, NAME_SPACING_PX, NAME_FINE_ZOOM, group.minZoom).map(anchor => ({ anchor, chain })))
    const perChain = new Map<RouteChain, Anchor[]>()
    for (const { anchor, chain } of thinAnchors(items, NAME_SPACING_PX, NAME_FINE_ZOOM)) {
      const list = perChain.get(chain)
      if (list) list.push(anchor)
      else perChain.set(chain, [anchor])
    }
    group.parts = chains.filter(chain => perChain.has(chain)).map(chain => ({ chain, bbox: chainBox(chain), anchors: perChain.get(chain)!.sort((a, b) => a.level - b.level) }))
    return group.parts
  }

  /** Window of the stretch around s, shifted to stay inside it, as projected points. */
  function project(frame: RoadLabelFrame, chain: RouteChain, s: number, meters: number) {
    const half = meters / 2
    let from = s - half, to = s + half
    if (from < 0) { to -= from; from = 0 }
    if (to > chain.length) { from -= to - chain.length; to = chain.length }
    from = Math.max(0, from)
    const points: [number, number][] = [pointAt(chain, from)]
    let lo = 0, hi = chain.cum.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (chain.cum[mid] <= from) lo = mid + 1; else hi = mid }
    for (let i = lo; i < chain.cum.length && chain.cum[i] < to; i++) points.push(chain.line[i])
    points.push(pointAt(chain, to))
    const projected: { x: number; y: number }[] = []
    let length = 0
    for (const point of points) {
      const p = frame.map.project(point)
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || p.y < frame.floor + 10 || p.x < 0 || p.x > frame.width || p.y > frame.height) return null
      if (projected.length) length += Math.hypot(p.x - projected[projected.length - 1].x, p.y - projected[projected.length - 1].y)
      projected.push({ x: p.x, y: p.y })
    }
    return { points: projected, length }
  }

  function drawNames(frame: RoadLabelFrame) {
    const { ctx, zoom } = frame
    if (zoom < 12.5 || !names.length) return
    const size = zoom < 15 ? 12 : zoom < 17 ? 13 : 14
    const half = (size + 2) / 2
    let drawn = 0
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (const group of names) {
      if (zoom < group.minZoom || !inView(group.bbox, frame)) continue
      const font = `${group.weight <= HW_RANK.primary ? 600 : 500} ${size}px Arial`
      const textWidth = measure(ctx, font, group.text)
      const glyphs = advances(ctx, font, group.text)
      const chars = [...group.text]
      for (const { chain, bbox, anchors } of nameParts(group)) {
        if (!inView(bbox, frame)) continue
        for (const anchor of anchors) {
          if (anchor.level > zoom) break
          if (anchor.lon < frame.west || anchor.lon > frame.east || anchor.lat < frame.south || anchor.lat > frame.north) continue
          let meters = (textWidth + 16) * metersPerPixel(zoom, anchor.lat)
          if (chain.length < 0.9 * meters) continue
          let window = project(frame, chain, anchor.s, meters)
          if (window && window.length < textWidth + 4 && window.length > 0) {
            // Tilted, the ground under the text is foreshortened: ask for a longer stretch once.
            meters *= (textWidth + 16) / window.length
            window = chain.length < 0.9 * meters ? null : project(frame, chain, anchor.s, meters)
          }
          if (!window) continue
          const placed = layoutAlong(window.points, glyphs)
          if (!placed) continue
          const glyphBoxes = placed.map(glyph => [glyph.x - half, glyph.y - half, glyph.x + half, glyph.y + half])
          if (glyphBoxes.some(box => overlaps(box, frame.occupied))) continue
          frame.occupied.push(...glyphBoxes)
          const union = [Infinity, Infinity, -Infinity, -Infinity]
          for (const box of glyphBoxes) { union[0] = Math.min(union[0], box[0]); union[1] = Math.min(union[1], box[1]); union[2] = Math.max(union[2], box[2]); union[3] = Math.max(union[3], box[3]) }
          frame.boxes.push({ box: union, label: { lon: anchor.lon, lat: anchor.lat, name: group.text, kind: 'route', owner: group.route.id, minzoom: 0, maxzoom: null } })
          ctx.font = font
          ctx.lineWidth = HALO_WIDTH
          ctx.lineJoin = 'round'
          ctx.strokeStyle = HALO
          ctx.fillStyle = NAME_FILL
          // Halo first for every glyph, so no halo covers a neighbour's letter.
          for (const fill of [false, true]) {
            placed.forEach((glyph, i) => {
              ctx.save()
              ctx.translate(glyph.x, glyph.y)
              ctx.rotate(glyph.angle)
              if (fill) ctx.fillText(chars[i], 0, 0)
              else ctx.strokeText(chars[i], 0, 0)
              ctx.restore()
            })
          }
          if (++drawn >= MAX_NAMES_PER_FRAME) { ctx.restore(); return }
        }
      }
    }
    ctx.restore()
  }

  function signBitmap(text: string, kind: SignKind, dpr: number) {
    const key = `post|${text}|${kind}|${dpr}`
    let bitmap = bitmaps.get(key)
    if (!bitmap) {
      // Painted once, large; drawn smaller the farther the post stands.
      const w = 128, h = Math.ceil(w * signRatio(kind))
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(w * dpr); canvas.height = Math.ceil(h * dpr)
      const paint = canvas.getContext('2d')
      if (paint) { paint.scale(dpr, dpr); paintSign(paint, text, kind, w, true) }
      bitmap = { canvas, w, h }
      if (bitmaps.size > 600) bitmaps.clear()
      bitmaps.set(key, bitmap)
    }
    return bitmap
  }

  /** Direction boards on one pole at the left of the road, for someone driving the way the camera
   * looks: up to MAX_BOARDS, the near one larger. Returns their screen boxes. */
  function drawBoards(frame: RoadLabelFrame, dpr: number) {
    const { ctx, map, width, height } = frame
    const bearing = map.getBearing?.() ?? 0, turn = bearing * RAD
    /** `metres` to the camera's right of a point on the ground (negative: to the left). */
    const beside = (at: { lon: number; lat: number }, metres: number): [number, number] =>
      [at.lon + metres * Math.cos(turn) / (111320 * Math.cos(at.lat * RAD)), at.lat - metres * Math.sin(turn) / 110540]
    const ahead: { item: ShieldRoute; post: SignPost; forward: boolean; x: number; y: number; w: number }[] = []
    for (const item of shields) {
      if (!isSignKind(item.shield.kind) || !inView(item.bbox, frame)) continue
      for (const post of item.posts ??= signPosts(item.chains)) {
        const { lon, lat } = post.road
        if (lon < frame.west || lon > frame.east || lat < frame.south || lat > frame.north) continue
        const angle = ((post.heading - bearing) % 360 + 540) % 360 - 180
        const forward = Math.abs(angle) <= 40
        if (!forward && Math.abs(angle) < 140) continue
        const point = map.project([lon, lat])
        if (point.x < 0 || point.x > width || point.y < height * 0.3 || point.y > height * 0.7) continue
        // Screen pixels of 10 m across the view: the perspective at this post.
        const side = map.project(beside(post.road, 10))
        const scale = Math.hypot(side.x - point.x, side.y - point.y) / 10
        const edge = map.project(beside(post.road, -8))
        ahead.push({ item, post, forward, x: edge.x, y: edge.y, w: Math.max(132, Math.min(width * 0.46, 210, scale * 55)) })
      }
    }
    ahead.sort((a, b) => b.y - a.y)
    const placed: { box: number[]; draw: () => void }[] = [], said = new Set<string>()
    for (const { item, post, forward, x, y, w } of ahead) {
      if (placed.length >= MAX_BOARDS) break
      post.guides ??= []
      guider ??= createRoadGuide(shields.map(entry => entry.route))
      const guide = post.guides[forward ? 1 : 0] ??= guider.guide(item.route.id, post.road, forward ? post.a : post.b, forward ? post.b : post.a)
      // The same words again a hundred metres on say nothing new: one board for each message.
      const message = item.shield.text + guide.towns.map(town => town.name).join() + (guide.turn?.name ?? '')
      if (!guide.towns.length || said.has(message)) continue
      const other = guide.turn ? shields.find(entry => entry.route.id === guide.turn!.route) : undefined
      const turnSign: BoardTurn = other && isSignKind(other.shield.kind) ? { kind: other.shield.kind, text: other.shield.text } : null
      const own = { kind: item.shield.kind as SignKind, text: item.shield.text }
      const tall = boardHeight(guide, turnSign), h = tall * w / BOARD_W
      const stem = Math.max(34, h * 0.9), left = Math.max(4, Math.min(width - w - 4, x - w)), top = y - stem - h
      const box = [left, top, left + w, y]
      if (top < 44 || overlaps(box, placed.map(board => board.box))) continue
      const draw = () => {
        const key = `board|${own.text}|${JSON.stringify(guide)}|${dpr}`
        let bitmap = bitmaps.get(key)
        if (!bitmap) {
          const canvas = document.createElement('canvas')
          canvas.width = Math.ceil(BOARD_W * dpr); canvas.height = Math.ceil(tall * dpr)
          const paint = canvas.getContext('2d')
          if (paint) { paint.scale(dpr, dpr); paintBoard(paint, guide, own, turnSign) }
          bitmap = { canvas, w: BOARD_W, h: tall }
          if (bitmaps.size > 600) bitmaps.clear()
          bitmaps.set(key, bitmap)
        }
        // One pole at the outer edge; the board reaches from it towards the road.
        const thick = Math.max(4, w * 0.035), pole = left + thick
        ctx.fillStyle = 'rgba(0,0,0,.22)'
        ctx.beginPath(); ctx.ellipse(pole + thick / 2, y, thick * 1.6, thick * 0.6, 0, 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = '#8d97a1'; ctx.fillRect(pole, top + h / 2, thick, y - top - h / 2)
        ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(pole, top + h / 2, thick * 0.35, y - top - h / 2)
        ctx.drawImage(bitmap.canvas, left, top, w, h)
        frame.boxes.push({ box, label: { lon: post.road.lon, lat: post.road.lat, name: item.shield.text, kind: 'route', owner: item.route.id, minzoom: 0, maxzoom: null } })
      }
      placed.push({ box, draw })
      said.add(message)
    }
    ctx.save()
    for (const board of [...placed].reverse()) board.draw()
    ctx.restore()
    return placed.map(board => board.box)
  }

  /** The 3D view's road signs: upright on a post, smaller the farther away, the near ones in front. */
  function drawSigns(frame: RoadLabelFrame) {
    const { ctx, map, width, height, floor } = frame
    const dpr = ctx.getTransform?.().a || 1
    const boards = drawBoards(frame, dpr)
    const turn = (map.getBearing?.() ?? 0) * RAD
    const found: { item: ShieldRoute; post: SignPost; x: number; y: number; w: number }[] = []
    for (const item of shields) {
      if (!isSignKind(item.shield.kind) || !inView(item.bbox, frame)) continue
      for (const post of item.posts ??= signPosts(item.chains)) {
        if (post.lon < frame.west || post.lon > frame.east || post.lat < frame.south || post.lat > frame.north) continue
        const point = map.project([post.lon, post.lat])
        if (!Number.isFinite(point.x) || point.x < -20 || point.x > width + 20 || point.y < floor + 40 || point.y > height + 40) continue
        // Screen pixels of 10 m across the view at the post: its perspective.
        const side = map.project([post.lon + 10 * Math.cos(turn) / (111320 * Math.cos(post.lat * RAD)), post.lat - 10 * Math.sin(turn) / 110540])
        const w = Math.min(96, Math.hypot(side.x - point.x, side.y - point.y) * 1.8)
        if (w >= 30) found.push({ item, post, x: point.x, y: point.y, w })
      }
    }
    // Near posts first, so a far one never hides behind them half seen.
    found.sort((a, b) => b.y - a.y)
    const taken: number[][] = [...boards], kept: typeof found = []
    for (const sign of found) {
      const tall = sign.w * 1.75
      const box = [sign.x - sign.w / 2 - 6, sign.y - tall - 4, sign.x + sign.w / 2 + 6, sign.y]
      if (overlaps(box, taken)) continue
      taken.push(box)
      kept.push(sign)
      if (kept.length >= MAX_SIGNS_PER_FRAME) break
    }
    ctx.save()
    for (const { item, post, x, y, w } of kept.reverse()) {
      const bitmap = signBitmap(item.shield.text, item.shield.kind as SignKind, dpr)
      const h = bitmap.h / bitmap.w * w, stem = w * 0.7, top = y - stem - h
      ctx.fillStyle = 'rgba(0,0,0,.22)'
      ctx.beginPath(); ctx.ellipse(x, y, w * 0.3, w * 0.09, 0, 0, Math.PI * 2); ctx.fill()
      const thick = Math.max(2, w * 0.07)
      ctx.fillStyle = '#8d97a1'; ctx.fillRect(x - thick / 2, top + h * 0.85, thick, y - top - h * 0.85)
      ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(x - thick / 2, top + h * 0.85, thick * 0.35, y - top - h * 0.85)
      ctx.drawImage(bitmap.canvas, x - w / 2, top, w, h)
      const box = [x - w / 2, top, x + w / 2, y]
      frame.occupied.push(box)
      frame.boxes.push({ box, label: { lon: post.lon, lat: post.lat, name: item.shield.text, kind: 'route', owner: item.route.id, minzoom: 0, maxzoom: null } })
    }
    ctx.restore()
  }

  return {
    setRoutes, drawShields, drawNames, drawSigns,
    covers(owner?: string) { return !!owner && covered.has(owner) },
  }
}

