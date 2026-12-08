// Text that lies along the streets: street names turn with their street, and unpaved
// neighbourhood streets carry the name of the mahalla or village they belong to. The names are the
// map's own (districts, neighbourhoods, villages): where it has none, nothing is written.
import type { Map as GLMap } from 'maplibre-gl'

type Area = { lon: number; lat: number; name: string; kind: string }
type Line = { points: number[][]; lane: boolean }
export type Spot = { x: number; y: number; angle: number; name: string }

/** How far from an area's label its streets still carry the name, metres. */
const REACH: Record<string, number> = { district: 900, neighbourhood: 900, hamlet: 900, village: 1500 }
const FROM_ZOOM = 14

const upright = (angle: number) => angle > Math.PI / 2 ? angle - Math.PI : angle <= -Math.PI / 2 ? angle + Math.PI : angle

export function roadText(map: GLMap) {
  let lines: Line[] = []

  /** Reads the streets on screen; call when the map has settled. */
  function refresh() {
    lines = []
    if (map.getZoom() < FROM_ZOOM) return
    const layers = map.getStyle().layers.map(layer => layer.id).filter(id => /^(road|asphalt)-surface/.test(id))
    for (const feature of map.queryRenderedFeatures({ layers })) {
      const { geometry, properties } = feature
      const parts = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : []
      const lane = properties.kind === 'road-local' && !properties.asphalt && /^road-/.test(feature.layer.id)
      for (const points of parts) lines.push({ points, lane })
    }
  }

  /** The direction on screen of the street under a screen point, or 0 where there is none. */
  function angleAt(x: number, y: number) {
    let best = 14, angle = 0
    for (const { points } of lines) {
      let a = map.project(points[0] as [number, number])
      for (let i = 1; i < points.length; i++) {
        const b = map.project(points[i] as [number, number]), dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy
        const t = length ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length)) : 0
        const gap = Math.hypot(x - a.x - t * dx, y - a.y - t * dy)
        if (gap < best && length > 4) { best = gap; angle = upright(Math.atan2(dy, dx)) }
        a = b
      }
    }
    return angle
  }

  function areaOf(lon: number, lat: number, areas: Area[]) {
    const east = Math.cos(lat * Math.PI / 180) * 111_320
    let found = '', score = 1
    for (const area of areas) {
      const share = Math.hypot((area.lon - lon) * east, (area.lat - lat) * 111_320) / REACH[area.kind]
      if (share < score) { score = share; found = area.name }
    }
    return found
  }

  /** Where mahalla names fit: the middle of straight enough stretches of unpaved streets, longest first. */
  function mahallaSpots(labels: Area[], width: (name: string) => number): Spot[] {
    const areas = labels.filter(label => label.kind in REACH)
    if (!areas.length || map.getZoom() < 15) return []
    const stretches: (Spot & { length: number })[] = []
    for (const line of lines) {
      if (!line.lane) continue
      for (let i = 1; i < line.points.length; i++) {
        const from = line.points[i - 1], to = line.points[i]
        const a = map.project(from as [number, number]), b = map.project(to as [number, number])
        const length = Math.hypot(b.x - a.x, b.y - a.y)
        if (length < 60) continue
        const name = areaOf((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, areas)
        if (name && length >= width(name) + 12) stretches.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, angle: upright(Math.atan2(b.y - a.y, b.x - a.x)), name, length })
      }
    }
    return stretches.sort((a, b) => b.length - a.length)
  }

  return { refresh, angleAt, mahallaSpots }
}
