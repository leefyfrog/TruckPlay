import { describe, expect, it } from 'vitest'
import type { Telemetry } from '../../shared/host'
import type { Destination } from '../maps/places'
import { toLngLat } from '../maps/projection'
import { type Known, sayDeadline, sayDistance, sayEta, sayFuel, sayMinutes, sayWeather } from './answers'
import { CITY_PHRASES, citiesSaid, ownSaid, PHRASES, understand } from './commands'
import { pick, placesFor, stopsAhead } from './stops'

const cities = citiesSaid(['Berlin', 'Köln', 'Frankfurt am Main', 'Łódź', 'София', "L'Aquila"])

describe('what it understands', () => {
  it.each([
    ['Add a gas station onto my route', { do: 'stop', kind: 'fuel' }],
    ['service area onto my route', { do: 'stop', kind: 'area' }],
    ['add the nearest hotel to my route', { do: 'stop', kind: 'hotel' }],
    ["what's my E T A", { do: 'ask', question: 'eta' }],
    ["What's the weather", { do: 'ask', question: 'weather' }],
    ['open YouTube music', { do: 'open', app: 'youtubeMusic' }],
    ['open youtube', { do: 'open', app: 'youtube' }],
    ['take me to koln', { do: 'city', city: 'Köln', stop: false }],
    ['add frankfurt am main to my route', { do: 'city', city: 'Frankfurt am Main', stop: true }],
    ["how's my truck", { do: 'ask', question: 'truck' }],
    ['take me home', { do: 'garage' }],
    ['turn on directions', { do: 'helper', helper: 'directions', on: true }],
    ['set a timer for ten minutes', { do: 'timer', minutes: 10 }],
    ['stop the music in one hour', { do: 'sleep', minutes: 60 }],
    ['how far is the next gas station', { do: 'far', kind: 'fuel' }],
    ['turn off all helpers', { do: 'helper', helper: null, on: false }],
    ['open truck', { do: 'open', app: 'truck' }],
    ['switch to miles', { do: 'units', units: 'mph' }],
    ['trip computer', { do: 'cluster', view: 'trip' }],
    ['neon theme', { do: 'theme', theme: 'neon' }],
    ['switch to the black gold theme', { do: 'theme', theme: 'gold' }],
    ['next theme', { do: 'theme', theme: null }],
    ['next cluster view', { do: 'cluster', view: null }],
    ['navigate to the nearest gas station', { do: 'stop', kind: 'fuel' }],
  ])('%s', (said, intent) => expect(understand(said, cities)).toEqual(intent))

  it('nothing it has no sentence for', () => {
    expect(understand('sing me a song', cities)).toBeNull()
    expect(understand('take me to atlantis', cities)).toBeNull()
  })

  it('every sentence the recogniser is told, in plain letters', () => {
    for (const phrase of PHRASES) {
      expect(phrase).toMatch(/^[a-z' ]+$/)
      expect(understand(phrase, cities), phrase).not.toBeNull()
    }
    for (const phrase of CITY_PHRASES) expect(understand(phrase.replace('{city}', 'lodz'), cities)).not.toBeNull()
    expect(new Set(PHRASES).size).toBe(PHRASES.length)
    // Few enough for a weak PC to tell apart at once.
    expect(PHRASES.length).toBeLessThan(1100)
  })

  it("a favourite station by its name, but for one that's a sentence already", () => {
    const stations = ownSaid(['Music', 'Rock Antenne', 'Радио'], ['The Depot'])
    expect([...stations.keys()]).toEqual(['play rock antenne', 'take me to the depot', 'add the depot to my route'])
    expect(understand('Play Rock Antenne', cities, stations)).toEqual({ do: 'station', index: 1 })
    expect(understand('take me to the depot', cities, stations)).toEqual({ do: 'saved', index: 0, stop: false })
    expect(understand('play music', cities, stations)).toEqual({ do: 'music', action: 'play' })
  })

  it('leaves out a city with no letters it reads', () => expect([...cities.values()]).not.toContain('София'))
})

const telemetry = (more: Partial<Telemetry> = {}) =>
  ({
    gameTime: 600,
    multiplayerTimeOffset: 0,
    navigationDistance: 120_000,
    navigationTime: 5400,
    fuelRange: 300,
    ...more,
  }) as Telemetry
const known = (more: Partial<Known> = {}): Known => ({
  telemetry: telemetry(),
  weather: { now: 'clear', coming: 'clear', changeIn: 95, wetness: 0 },
  job: null,
  mph: false,
  clockShift: 0,
  clock: { hours24: true, period: null },
  near: 'Berlin',
  ...more,
})

describe('what it answers', () => {
  it('in whole words', () => {
    expect(sayMinutes(65)).toBe('1 hour and 5 minutes')
    expect(sayMinutes(120)).toBe('2 hours')
    expect(sayDistance(45_300, false)).toBe('45 kilometers')
    expect(sayDistance(1700, true)).toBe('1 mile')
  })
  it('the arrival', () => {
    expect(sayEta(known())).toBe("You'll arrive at 11:30, in 1 hour and 30 minutes. 120 kilometers to go.")
    expect(sayEta(known({ telemetry: telemetry({ navigationDistance: 0 }) }))).toContain("don't have a route")
  })
  it('whether the fuel does for the trip', () => {
    expect(sayFuel(known())).toContain("That's enough")
    expect(sayFuel(known({ telemetry: telemetry({ fuelRange: 90 }) }))).toContain('not enough')
  })
  it("the game's own weather", () => {
    expect(sayWeather(known())).toBe(
      "Here's the weather near Berlin. Clear skies. The roads are dry. The next change is expected around 11:35.",
    )
    expect(sayWeather(known({ weather: { now: 'clear', coming: 'rain', wetness: 12 } }))).toContain(
      'Rain is moving in.',
    )
    expect(sayWeather(known({ weather: null }))).toContain("can't read")
  })
  it('the delivery', () => {
    const job = { cargoLoaded: true, deliveryTime: 720 } as Known['job']
    expect(sayDeadline(known({ job }))).toContain('30 minutes to spare')
    expect(sayDeadline(known({ job: { ...job!, deliveryTime: 660 } }))).toContain("you'll be 30 minutes late")
  })
})

describe('the stop it takes', () => {
  const at = (kind: Destination['kind'], x: number, z: number): Destination => ({
    kind,
    at: toLngLat(x, z),
    node: `${x}`,
  })
  const nodes = [0, 1000, 2000, 3000, 4000].map((x) => ({ position: [x, 0] as [number, number] }))

  it('is ahead on the route, not behind and not right at the truck', () => {
    const places = [at('fuel', 500, 50), at('fuel', 1550, 50), at('fuel', 3200, 50), at('fuel', 2500, 9000)]
    const ahead = stopsAhead(places, 'fuel', nodes, 2, [1500, 0])
    expect(ahead.map(({ place }) => place.node)).toEqual(['3200'])
    expect(ahead[0].along).toBeCloseTo(1700, 0)
  })
  it('a service area has fuel beside its parking', () => {
    const places = [at('parking', 1000, 0), at('parking', 3000, 0), at('fuel', 3100, 0)]
    expect(placesFor(places, 'area').map(({ node }) => node)).toEqual(['3000'])
    expect(placesFor(places.slice(0, 1), 'area')).toHaveLength(1)
  })
  it('is the soonest that adds little', () => {
    expect(pick([240, 12, 5])).toBe(1)
    expect(pick([10, 5])).toBe(0)
    expect(pick([null, null])).toBe(0)
  })
})
