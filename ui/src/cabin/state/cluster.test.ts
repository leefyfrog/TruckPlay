import { describe, expect, it } from 'vitest'
import { STRINGS } from './strings'
import { NO_TRIP } from '../apps/truck/drive'
import { clusterRoute, clusterTold, tripRows } from './cluster'
import type { LiveState } from './store'

const text = STRINGS.now('en')
const clock = { hours24: true, period: null }

function live(over: object): LiveState {
  return {
    mph: false,
    clockShift: 0,
    routeNext: 1,
    route: null,
    telemetry: { x: 0, z: 0, gameTime: 20 * 60 + 43, multiplayerTimeOffset: 0, navigationDistance: 0, navigationTime: 0 },
    ...over,
  } as unknown as LiveState
}

describe('the route on the cluster’s map', () => {
  const node = (x: number) => ({ position: [x, 0], forward: [1, 0] })
  const route = {
    id: 1,
    nodes: Array.from({ length: 200 }, (_, i) => node(i * 100)),
    paths: new Map([[51, [[5100, 0], [5150, 40], [5200, 0]]]]),
    shifts: new Map(),
  } as unknown as LiveState['route']

  it('runs from behind the truck to as far as the map shows, through the junctions', () => {
    expect(clusterRoute(null, 0)).toEqual([])
    const line = clusterRoute(route, 50)
    expect(line.slice(0, 2)).toEqual([4800, 0])
    const far = line[line.length - 2]
    expect(far).toBeGreaterThanOrEqual(8300)
    expect(far).toBeLessThan(8600)
    expect(line.join()).toContain('5100,0,5150,40,5200,0')
    expect(clusterRoute(route, 199).slice(-2)).toEqual([19900, 0])
    expect(clusterRoute(route, 0).slice(0, 2)).toEqual([0, 0])
  })
})

describe('the cluster’s trip computer', () => {
  const vehicle = { restKnown: true, restIn: 190 } as Parameters<typeof tripRows>[0]['vehicle']

  it('says what there is to say, in the units chosen', () => {
    const trip = { ...NO_TRIP, distance: 342, minutes: 285, fuel: 100, seconds: 900 }
    expect(tripRows({ trip, vehicle }, false, text)).toEqual([
      ['Trip', '342 km'],
      ['Driving', '4:45 hrs'],
      ['Average', '72 km/h'],
      ['Fuel use', '29.2 L/100 km'],
      ['Rest in', '3:10 hrs'],
      ['Score', '100'],
    ])
    const miles = Object.fromEntries(tripRows({ trip, vehicle }, true, text))
    expect(miles).toMatchObject({ Trip: '213 mi', Average: '45 mph', 'Fuel use': '8.0 mpg' })
    expect(tripRows({ trip: NO_TRIP, vehicle: null }, false, text).map(([name]) => name)).toEqual(['Trip', 'Driving'])
  })
})

describe('what the instrument cluster is told', () => {
  it('has the clock and the music with no route', () => {
    expect(clusterTold(live({}), text, clock, 'Song – Band')).toEqual({
      mph: false,
      clock: '20:43',
      next: null,
      arrival: '',
      remaining: '',
      media: 'Song – Band',
    })
    expect(clusterTold(live({ telemetry: null }), text, clock, '').clock).toBe('')
  })

  it('has the next turn as the screen words it, and the arrival', () => {
    const node = (x: number) => ({ position: [x, 0], forward: [1, 0] })
    const told = clusterTold(
      live({
        telemetry: { x: 0, z: 0, gameTime: 20 * 60 + 43, multiplayerTimeOffset: 0, navigationDistance: 9000, navigationTime: 3600 },
        route: {
          id: 1,
          nodes: [node(0), node(4000), node(9000)],
          distances: [9000, 5000, 0],
          maneuvers: [{ node: 1, turn: 'exit-right', angle: 30, exit: null }],
        },
      }),
      text,
      clock,
      '',
    )
    expect(told.next).toMatchObject({ turn: 'exit-right', angle: 30, distance: '4.0 km' })
    expect(told.next?.words).toBe(text.turns['exit-right'])
    expect(told.arrival).toMatch(/^21:43 /)
  })
})
