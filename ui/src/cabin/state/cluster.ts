import { cabClock, type ClusterTold } from '../../shared/host'
import { formatGameTime, formatTripDistance, formatTripTime } from '../../shared/format'
import { type DriveState, inConsumption, inDistance, scoreOf } from '../apps/truck/drive'
import { guidanceOf, NOW_WITHIN } from '../maps/guidance'
import { instructionFor } from '../maps/instruction'
import { legLeftOf } from '../maps/routeDistance'
import { type Point, routeSpans } from '../maps/route'
import type { LiveState } from './store'
import type { Strings } from './text'

/** How far ahead the cluster's map can show, metres, and some. */
const REACH = 3500

/** The route's stretch ahead of the node before `next`, for the cluster's map: x and z in turn, metres to a tenth. */
export function clusterRoute(route: LiveState['route'], next: number): number[] {
  if (!route) return []
  const from = Math.max(next - 2, 0)
  let to = from + 1
  // By the nodes themselves: no shorter along the road.
  for (let length = 0; to < route.nodes.length && length < REACH; to++) length += apart(route.nodes[to - 1].position, route.nodes[to].position)
  const here = <T,>(all: ReadonlyMap<number, T>) =>
    new Map([...all].filter(([node]) => node >= from && node < to).map(([node, held]) => [node - from, held]))
  const spans = routeSpans(route.nodes.slice(from, to), here(route.paths), here(route.shifts))
  return spans.flatMap((points, i) => (i === 0 ? points : points.slice(1))).flatMap((point) => point.map((at) => Math.round(at * 10) / 10))
}

const apart = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])

/** What the trip has come to, for the cluster's trip computer: the most telling first, those there's nothing of yet left
 * out. */
export function tripRows({ trip, vehicle }: Pick<DriveState, 'trip' | 'vehicle'>, mph: boolean, text: Strings): [string, string][] {
  const score = scoreOf(trip)
  const consumption = trip.distance >= 1 ? inConsumption(trip.fuel, trip.distance, mph) : null
  const average = trip.minutes >= 1 ? trip.distance / (trip.minutes / 60) : 0
  const rows: [string, string | null][] = [
    ['Trip', inDistance(trip.distance, mph)],
    ['Driving', formatTripTime(trip.minutes, text)],
    ['Average', average >= 1 ? `${inDistance(average, mph)}/h`.replace('mi/h', 'mph') : null],
    ['Fuel use', consumption],
    ['Rest in', vehicle?.restKnown ? (vehicle.restIn > 0 ? formatTripTime(vehicle.restIn, text) : 'Now') : null],
    ['Score', score === null ? null : `${score}`],
  ]
  return rows.filter((row): row is [string, string] => row[1] !== null)
}

type Clock = Parameters<typeof formatGameTime>[1]

/**
 * What the page says for TruckPlay's instrument cluster (the truck's dashboard display: `truckplay_host::cluster`): the
 * route's next turn, the arrival, the clock and the music, worded as they are here. The truck itself (its speed, its
 * lamps) the host has from the game.
 */
export function clusterTold(state: LiveState, text: Strings, clock: Clock, media: string): Omit<ClusterTold, 'trip' | 'light' | 'notice'> {
  const { telemetry, route, routeNext, mph } = state
  const time = telemetry ? cabClock(telemetry, state.clockShift) : 0
  const left = telemetry?.navigationDistance ?? 0
  const guidance =
    route && telemetry
      ? guidanceOf(route.distances, route.maneuvers, routeNext, left, legLeftOf(route.nodes, routeNext, [telemetry.x, telemetry.z]))
      : null
  const minutes = (telemetry?.navigationTime ?? 0) / 60
  return {
    mph: mph ?? false,
    clock: telemetry ? formatGameTime(time, clock) : '',
    next: guidance && {
      turn: guidance.step.kind === 'arrive' ? 'arrive' : guidance.step.maneuver.turn,
      angle: guidance.step.kind === 'arrive' ? 0 : guidance.step.maneuver.angle,
      distance: guidance.distance < NOW_WITHIN ? text.now : formatTripDistance(guidance.distance, text.decimal, mph),
      words: instructionFor(guidance.step, text),
      metres: Math.round(guidance.distance / 10) * 10,
    },
    arrival: left > 0 ? `${formatGameTime(Math.round(time + minutes), clock)} ${text.arrival}` : '',
    remaining: left > 0 ? formatTripTime(minutes, text) : '',
    media,
  }
}
