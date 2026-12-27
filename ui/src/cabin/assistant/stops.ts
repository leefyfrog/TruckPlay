import { placesAhead } from '../maps/alongRoute'
import { type Destination, type DestinationKind, distanceTo, nearestOfKind } from '../maps/places'
import type { Point } from '../maps/route'
import type { StopKind } from './commands'

/** How far a filling station may be from a place to park for both to be one service area (metres of the game's ground). */
const TOGETHER = 400
/** A stop nearer than this along the route is passed before the truck could turn into it. */
const TOO_NEAR = 150
/** How many stops ahead are compared by what they add to the trip. */
export const COMPARED = 5
/** What a stop may add over the least one and still be taken for being sooner (seconds on the map's ground). */
const WORTH_IT = 20

const KIND: Record<StopKind, DestinationKind> = {
  fuel: 'fuel',
  area: 'parking',
  parking: 'parking',
  service: 'service',
  hotel: 'hotel',
  dealer: 'dealer',
}

/** The places for `kind`: for a service area, those to park with fuel beside them (any to park, with none on the map). */
export function placesFor(places: readonly Destination[], kind: StopKind): Destination[] {
  const all = places.filter((place) => place.kind === KIND[kind])
  if (kind !== 'area') return all
  const fuel = places.filter((place) => place.kind === 'fuel')
  const both = all.filter((place) => fuel.some((station) => distanceTo(station, place.at) <= TOGETHER))
  return both.length > 0 ? both : all
}

/** The stops of `kind` along the rest of the route, soonest first, at most `COMPARED`: from the truck through the
 * route's map nodes still ahead (`next` on). As the host says it, so it holds with no map on the screen. */
export function stopsAhead(
  places: readonly Destination[],
  kind: StopKind,
  nodes: readonly { position: Point }[],
  next: number,
  truck: Point,
): { place: Destination; along: number }[] {
  const line = [truck, ...nodes.slice(Math.max(0, next)).map((node) => node.position)]
  if (line.length < 2) return []
  const ahead = placesAhead(placesFor(places, kind), [line], { span: 0, index: 0, at: truck, distance: 0 })
  return ahead.filter(({ along }) => along >= TOO_NEAR).slice(0, COMPARED)
}

/** The nearest place of `kind`, with no route. */
export function nearestStop(
  places: readonly Destination[],
  kind: StopKind,
  from: [number, number],
): Destination | undefined {
  return nearestOfKind(placesFor(places, kind), KIND[kind], from, 1)[0]
}

/** Of stops soonest first, the one to take by what each adds (`null`: not known): the soonest that adds about as little
 * as any. One across the motorway adds a drive to the next exit and back. */
export function pick(added: readonly (number | null)[]): number {
  const known = added.filter((seconds): seconds is number => seconds !== null)
  if (known.length === 0) return 0
  const least = Math.min(...known)
  return added.findIndex((seconds) => seconds !== null && seconds <= least + WORTH_IT)
}
