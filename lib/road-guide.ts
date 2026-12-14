/**
 * What a direction sign over the road says: the towns ahead and how far they are along the numbered
 * roads, and the next numbered road that turns off. Everything comes from the road data itself.
 */
import { CITIES } from './cities.mjs'
import type { RoadRoute } from './road-routes'

export type GuideTown = { name: string; latin: string; km: number; at: [number, number]; way?: 'ahead' | 'left' | 'right' }
export type Guide = { towns: GuideTown[]; turn: (GuideTown & { route: string; side: 'left' | 'right' }) | null }

const TAJIK: Record<string, string> = {
  Вахдат: 'Ваҳдат', Гиссар: 'Ҳисор', Турсунзаде: 'Турсунзода', Рогун: 'Роғун', Гарм: 'Ғарм', Худжанд: 'Хуҷанд',
  Канибадам: 'Конибодом', Пенджикент: 'Панҷакент', Гафуров: 'Ғафуров', Истиклол: 'Истиқлол', Нау: 'Нов',
  Куляб: 'Кӯлоб', Нурек: 'Норак', Дангара: 'Данғара', Яван: 'Ёвон', Пяндж: 'Панҷ', Шаартуз: 'Шаҳритус',
  Кабадиян: 'Қубодиён', Хорог: 'Хоруғ', Мургаб: 'Мурғоб',
}
/** The towns a far destination is chosen from, the most wanted first. */
const MAJOR = ['Душанбе', 'Худжанд', 'Бохтар', 'Куляб', 'Хорог', 'Пенджикент', 'Истаравшан', 'Исфара', 'Канибадам', 'Мургаб']
const TOWN_REACH = 3000
const BRIDGE = 5000
const LOOSE_END = 600
/** A side road is announced this far ahead at most. */
const TURN_REACH = 3000
const RAD = Math.PI / 180

type Node = { lon: number; lat: number; next: number[]; far: number[]; routes: string[] }

function meters(a: { lon: number; lat: number }, b: { lon: number; lat: number }) {
  return Math.hypot((b.lon - a.lon) * 111320 * Math.cos(a.lat * RAD), (b.lat - a.lat) * 110540)
}

export function createRoadGuide(routes: RoadRoute[]) {
  const ids = new Map<string, number>()
  const nodes: Node[] = []
  const at = (lon: number, lat: number) => {
    const key = `${Math.round(lon * 1e5)},${Math.round(lat * 1e5)}`
    let id = ids.get(key)
    if (id === undefined) { id = nodes.length; ids.set(key, id); nodes.push({ lon, lat, next: [], far: [], routes: [] }) }
    return id
  }
  for (const route of routes) for (const way of route.ways) {
    let last = -1
    for (const [lon, lat] of way.line) {
      const id = at(lon, lat)
      if (!nodes[id].routes.includes(route.id)) nodes[id].routes.push(route.id)
      if (last >= 0 && last !== id) {
        const length = meters(nodes[last], nodes[id])
        nodes[last].next.push(id); nodes[last].far.push(length)
        nodes[id].next.push(last); nodes[id].far.push(length)
      }
      last = id
    }
  }
  // The number is often missing through a town or a tunnel: join the pieces across short gaps, or
  // most towns would look unreachable.
  const piece = nodes.map((_, i) => i)
  const root = (i: number) => { while (piece[i] !== i) i = piece[i] = piece[piece[i]]; return i }
  nodes.forEach((node, i) => { for (const next of node.next) piece[root(i)] = root(next) })
  const ends = nodes.map((node, i) => node.next.length === 1 ? i : -1).filter(i => i >= 0)
  const gaps: [number, number, number][] = []
  for (const end of ends) {
    const k = 111320 * Math.cos(nodes[end].lat * RAD)
    for (let i = 0; i < nodes.length; i++) {
      const dx = (nodes[i].lon - nodes[end].lon) * k, dy = (nodes[i].lat - nodes[end].lat) * 110540
      if (Math.abs(dx) < BRIDGE && Math.abs(dy) < BRIDGE && root(i) !== root(end)) gaps.push([Math.hypot(dx, dy), end, i])
    }
  }
  for (const [length, a, b] of gaps.sort((x, y) => x[0] - y[0])) {
    if (length > BRIDGE || root(a) === root(b)) continue
    piece[root(a)] = root(b)
    nodes[a].next.push(b); nodes[a].far.push(length)
    nodes[b].next.push(a); nodes[b].far.push(length)
  }
  // A roundabout or junction without the number leaves two loose ends facing each other: join those
  // even when the road is connected some longer way round.
  for (const end of ends) for (const other of ends) {
    if (other <= end || nodes[end].next.includes(other)) continue
    const length = meters(nodes[end], nodes[other])
    if (length > LOOSE_END) continue
    nodes[end].next.push(other); nodes[end].far.push(length)
    nodes[other].next.push(end); nodes[other].far.push(length)
  }
  const towns = CITIES.filter(city => city.r !== null).map(city => {
    let node = -1, best = TOWN_REACH
    const k = 111320 * Math.cos(city.lat * RAD)
    for (let i = 0; i < nodes.length; i++) {
      const dx = (nodes[i].lon - city.lon) * k, dy = (nodes[i].lat - city.lat) * 110540
      if (Math.abs(dx) < best && Math.abs(dy) < best && Math.hypot(dx, dy) < best) { best = Math.hypot(dx, dy); node = i }
    }
    return { node, lon: city.lon, lat: city.lat, name: TAJIK[city.name] ?? city.name, latin: city.aliases[0] ?? city.name, rank: MAJOR.indexOf(city.name) }
  }).filter(town => town.node >= 0)

  /** Road distances from `start` without ever going back through `blocked`. */
  function spread(start: number, offset: number, blocked: number) {
    const dist = new Float64Array(nodes.length).fill(Infinity)
    dist[start] = offset
    const heap: [number, number][] = [[offset, start]]
    const push = (item: [number, number]) => {
      let i = heap.push(item) - 1
      while (i > 0) { const up = (i - 1) >> 1; if (heap[up][0] <= item[0]) break; heap[i] = heap[up]; i = up }
      heap[i] = item
    }
    const pop = () => {
      const top = heap[0], end = heap.pop()!
      if (heap.length) {
        let i = 0
        for (;;) {
          let child = i * 2 + 1
          if (child >= heap.length) break
          if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child++
          if (heap[child][0] >= end[0]) break
          heap[i] = heap[child]; i = child
        }
        heap[i] = end
      }
      return top
    }
    while (heap.length) {
      const [d, id] = pop()
      if (d > dist[id]) continue
      const node = nodes[id]
      for (let i = 0; i < node.next.length; i++) {
        const to = node.next[i], far = d + node.far[i]
        if (to !== blocked && far < dist[to]) { dist[to] = far; push([far, to]) }
      }
    }
    return dist
  }

  /** The next node along `route` where another numbered road leaves, walking from `to` away from `from`. */
  function nextTurn(route: string, from: number, to: number, offset: number) {
    let last = from, id = to, gone = offset
    for (let step = 0; step < 600 && gone <= TURN_REACH; step++) {
      const node = nodes[id]
      const other = node.routes.find(name => name !== route)
      const heading = Math.atan2((node.lon - nodes[last].lon) * Math.cos(node.lat * RAD), node.lat - nodes[last].lat)
      if (other) for (const branch of node.next) {
        if (branch === last || nodes[branch].routes.includes(route)) continue
        const out = Math.atan2((nodes[branch].lon - node.lon) * Math.cos(node.lat * RAD), nodes[branch].lat - node.lat)
        const turn = Math.atan2(Math.sin(out - heading), Math.cos(out - heading))
        return { node: id, branch, route: other, gone, side: turn > 0 ? 'right' as const : 'left' as const }
      }
      // Straight on: the neighbour of the same road that bends least.
      let best = -1, bend = Infinity
      for (const next of node.next) {
        if (next === last || !nodes[next].routes.includes(route)) continue
        const out = Math.atan2((nodes[next].lon - node.lon) * Math.cos(node.lat * RAD), nodes[next].lat - node.lat)
        const turn = Math.abs(Math.atan2(Math.sin(out - heading), Math.cos(out - heading)))
        if (turn < bend) { bend = turn; best = next }
      }
      if (best < 0) return null
      gone += meters(node, nodes[best]); last = id; id = best
    }
    return null
  }

  /**
   * The sign at `here` on the segment from `behind` to `ahead` (both points of `route`'s line),
   * read by someone driving towards `ahead`.
   */
  function guide(route: string, here: { lon: number; lat: number }, behind: [number, number], ahead: [number, number]): Guide {
    const from = ids.get(`${Math.round(behind[0] * 1e5)},${Math.round(behind[1] * 1e5)}`)
    const to = ids.get(`${Math.round(ahead[0] * 1e5)},${Math.round(ahead[1] * 1e5)}`)
    if (from === undefined || to === undefined) return { towns: [], turn: null }
    const offset = meters(here, nodes[to])
    const reach = (dist: Float64Array) => towns.filter(town => Number.isFinite(dist[town.node]) && meters(here, town) > 2000)
      .map(town => ({ ...town, far: dist[town.node] })).sort((a, b) => a.far - b.far)
    // A town belongs on the sign only if carrying on is the shorter way there: not one you would have
    // to loop all the way round for.
    const back = spread(from, meters(here, nodes[from]), to)
    const shorter = (town: { node: number; far: number }) => town.far <= back[town.node]
    const found = reach(spread(to, offset, from)).filter(shorter)
    const near = found[0]
    const main = found.filter(town => town !== near && town.rank >= 0).sort((a, b) => a.rank - b.rank)[0] ?? found[1]
    const out = (town: typeof found[number]) => ({ name: town.name, latin: town.latin, km: Math.max(1, Math.round(town.far / 1000)), at: [town.lat, town.lon] as [number, number] })
    const shown = [near, main].filter((town): town is typeof found[number] => !!town).sort((a, b) => a.far - b.far)
    let turn: Guide['turn'] = null
    const side = nextTurn(route, from, to, offset)
    if (side) {
      const branch = reach(spread(side.branch, side.gone + meters(nodes[side.node], nodes[side.branch]), side.node)).filter(shorter)[0]
      if (branch && !shown.includes(found.find(town => town.node === branch.node)!)) turn = { ...out(branch), route: side.route, side: side.side }
    }
    return { towns: shown.map(out), turn }
  }
  return { guide }
}
