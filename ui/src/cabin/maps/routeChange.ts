import { isInHost, type PlannedRoute, postToHost, type RouteAction, type RouteAnswer } from '../../shared/host'

/**
 * Changes the game's own GPS route (Maps' search): the host passes the request to the game plugin, which
 * gives the game's navigator its new waypoints as the game's map does (crates/plugin/src/navigation.rs), and
 * the game's answer comes back. Outside the host (a browser preview) there is no game: `noAnswer`.
 */

/** How long a change of route waits for its answer, ms: its button is greyed out meanwhile. */
const ANSWER_WAIT = 15_000

let nextId = 1
const waiting = new Map<number, (answer: RouteAnswer) => void>()

/** Asks the game to change its route: at `node` (a map node's uid, hex) to go there or add a stop. */
export function changeRoute(action: RouteAction, node?: string): Promise<RouteAnswer> {
  if (!isInHost()) return Promise.resolve('noAnswer')
  const id = nextId++
  postToHost({ type: 'route', id, action, node })
  return new Promise((resolve) => {
    waiting.set(id, resolve)
    // The host answers in a few seconds even when the game doesn't (`noAnswer`): past this, none ever comes.
    setTimeout(() => receiveRouteAnswer(id, 'noAnswer'), ANSWER_WAIT)
  })
}

/** The host's `routeAnswer`: settles the request it answers. */
export function receiveRouteAnswer(id: number, answer: RouteAnswer): void {
  waiting.get(id)?.(answer)
  waiting.delete(id)
}

const planning = new Map<number, (routes: PlannedRoute[]) => void>()
const following = new Map<number, (followed: { follows: boolean; answer: string }) => void>()

/**
 * TruckPlay's own routes to `node` (a map node's uid, hex; or to `also`, if a route comes to that last) from where
 * the truck is (crates/host planner.rs), to offer before Go, with the request's `id` for following one. None
 * outside the host, or where the map has no road graph (built by an older TruckPlay): then Go goes straight to
 * the game.
 */
export function planRoutes(node: string, also?: string): Promise<{ id: number; routes: PlannedRoute[] }> {
  if (!isInHost()) return Promise.resolve({ id: 0, routes: [] })
  const id = nextId++
  postToHost({ type: 'routes', id, node, also })
  return new Promise((resolve) => {
    planning.set(id, (routes) => resolve({ id, routes }))
    // No answer in time (no map, the host busy): none offered.
    setTimeout(() => planning.get(id)?.([]), 8000)
  })
}

/** Hands route `index` of request `id` to the game's GPS: whether the game follows it. */
export function followRoute(id: number, index: number): Promise<{ follows: boolean; answer: string }> {
  if (!isInHost()) return Promise.resolve({ follows: false, answer: 'noAnswer' })
  postToHost({ type: 'follow', id, index })
  return new Promise((resolve) => {
    following.set(id, resolve)
    setTimeout(() => following.get(id)?.({ follows: false, answer: 'noAnswer' }), 30_000)
  })
}

/** The host's `routes`: settles the request it answers. */
export function receiveRoutes(id: number, routes: PlannedRoute[]): void {
  planning.get(id)?.(routes)
  planning.delete(id)
}

/** The host's `followed`: settles the hand-over it answers. */
export function receiveFollowed(id: number, follows: boolean, answer: string): void {
  following.get(id)?.({ follows, answer })
  following.delete(id)
}

const detouring = new Map<number, (seconds: (number | null)[]) => void>()

/** What stopping at each of `nodes` (map node uids, hex) adds to the trip the game's route makes (seconds on
 * the map's ground; `null`: not known). None outside the host. */
export function askDetours(nodes: string[]): Promise<(number | null)[]> {
  if (!isInHost() || nodes.length === 0) return Promise.resolve(nodes.map(() => null))
  const id = nextId++
  postToHost({ type: 'detours', id, nodes })
  return new Promise((resolve) => {
    detouring.set(id, resolve)
    setTimeout(() => detouring.get(id)?.(nodes.map(() => null)), 6000)
  })
}

/** The host's `detours`: settles the request it answers. */
export function receiveDetours(id: number, seconds: (number | null)[]): void {
  detouring.get(id)?.(seconds)
  detouring.delete(id)
}

const seeking = new Map<number, (road: { node: string; at: [number, number] } | null) => void>()

/** The road nearest the point `x`, `z` of the map (metres): its map node (uid, hex) and where it is; `null` without one
 * (no map read, or no game's screen to ask: a preview). */
export function nearestRoad(x: number, z: number): Promise<{ node: string; at: [number, number] } | null> {
  if (!isInHost()) return Promise.resolve(null)
  const id = nextId++
  postToHost({ type: 'near', id, x, z })
  return new Promise((resolve) => {
    seeking.set(id, resolve)
    setTimeout(() => receiveNear(id, null, 0, 0), 6000)
  })
}

/** The host's `near`: settles the request it answers. */
export function receiveNear(id: number, node: string | null, x: number, z: number): void {
  seeking.get(id)?.(node === null ? null : { node, at: [x, z] })
  seeking.delete(id)
}

/**
 * Takes the stop `gone` (its place among `stops`, map nodes in route order) off the route to `end`. The game takes only
 * whole changes: the route is set again without its stops (on a `job`, whose destination stays, by taking them all off;
 * else to its end alone), then the others added back. The game's answer that wasn't done, if one wasn't.
 */
export async function removeStop(
  stops: readonly (string | null)[],
  gone: number,
  end: string | null,
  job: boolean,
  change: typeof changeRoute = changeRoute,
): Promise<RouteAnswer> {
  const kept = stops.filter((_, index) => index !== gone)
  // One it can't name would be lost with the one taken off.
  if (kept.includes(null) || (!job && !end)) return 'unexpected'
  const cleared = job ? await change('end') : await change('go', end ?? undefined)
  if (cleared !== 'done') return cleared
  for (const node of kept) {
    const answer = await change('addStop', node ?? undefined)
    if (answer !== 'done' && answer !== 'alreadyThere') return answer
  }
  return 'done'
}
