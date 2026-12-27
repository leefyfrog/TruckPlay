import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Happened, JobInfo, Vehicle } from '../../../shared/host'
import type { Guidance } from '../../maps/guidance'
import { direction } from './directions'
import {
  clearDeliveries,
  inConsumption,
  inDistance,
  KEPT,
  measure,
  money,
  NO_TRIP,
  receiveHappened,
  useDrive,
  achievements,
  manners,
  newlyDone,
  scoreOf,
} from './drive'
import { type Condition, greeting, passed, reminder, warning } from './helpers'
import { sayRest, sayTruck } from '../../assistant/answers'

// The helpers' stores look for the host as they load.
vi.hoisted(() => {
  vi.stubGlobal('window', {})
  vi.stubGlobal('location', { search: '' })
})

const at = (odometer: number, gameTime: number, fuel: number) => ({ odometer, gameTime, fuel })

describe('the trip', () => {
  it('adds what was driven', () => {
    const trip = measure(NO_TRIP, at(1000, 600, 500), at(1002, 603, 499), 22)
    expect(trip).toEqual({ ...NO_TRIP, distance: 2, minutes: 3, topSpeed: 22, fuel: 1 })
  })
  it("leaves out a sleep, a fill-up and another truck's odometer", () => {
    expect(measure(NO_TRIP, at(1000, 600, 100), at(1000, 1140, 700), 0)).toEqual(NO_TRIP)
    expect(measure(NO_TRIP, at(1000, 600, 100), at(90000, 601, 100), 10)).toEqual(NO_TRIP)
    expect(measure(NO_TRIP, at(1000, 600, 100), at(5, 601, 100), 10)).toEqual(NO_TRIP)
  })
})

describe('what happened', () => {
  beforeEach(clearDeliveries)
  const happened = (kind: Happened['kind'], amount: number): Happened => ({
    kind,
    game: 'ets2',
    amount,
    distance: 640,
    xp: 900,
    damage: 0.01,
    offence: '',
  })
  const job = { cargo: 'Tyres', sourceCity: 'Kiel', destinationCity: 'Bern' } as JobInfo
  it('totals deliveries, fines and tolls', () => {
    receiveHappened(happened('delivered', 12000), job, 5000)
    receiveHappened(happened('fined', 400), null, 5001)
    receiveHappened(happened('toll', 30), null, 5002)
    const { deliveries, totals } = useDrive.getState()
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]).toMatchObject({ cargo: 'Tyres', from: 'Kiel', to: 'Bern', amount: 12000 })
    expect(totals).toEqual({ deliveries: 1, earned: 12000, distance: 640, fines: 1, fined: 400, tolls: 30 })
  })
  it('keeps the newest', () => {
    for (let i = 0; i < KEPT + 5; i++) receiveHappened(happened('delivered', i), job, i)
    expect(useDrive.getState().deliveries).toHaveLength(KEPT)
    expect(useDrive.getState().deliveries[0].amount).toBe(KEPT + 4)
    expect(useDrive.getState().totals.deliveries).toBe(KEPT + 5)
  })
})

describe('figures', () => {
  it('are in the units of the player', () => {
    expect(money(12340, 'ets2')).toBe('€12,340')
    expect(money(12340, 'ats')).toBe('$12,340')
    expect(inDistance(1609.344, true)).toBe('1,000 mi')
    expect(inConsumption(30, 100, false)).toBe('30.0 L/100 km')
    expect(inConsumption(0, 100, false)).toBeNull()
  })
})

describe('spoken directions', () => {
  const turn = (distance: number, node = 7): Guidance =>
    ({ distance, step: { kind: 'turn', maneuver: { node, turn: 'right' } } }) as unknown as Guidance
  it('says a turn early, then as it comes, once each', () => {
    let said = direction(turn(5000), 20, 1, null, false).said
    const early = direction(turn(280), 20, 1, said, false)
    expect(early.text).toMatch(/^In .*, turn right\.$/)
    said = early.said
    expect(direction(turn(260), 20, 1, said, false).text).toBeNull()
    const soon = direction(turn(90), 20, 1, said, false)
    expect(soon.text).toBe('Turn right.')
    expect(direction(turn(40), 20, 1, soon.said, false).text).toBeNull()
    expect(direction(turn(90, 8), 20, 1, soon.said, false).text).toBe('Turn right.')
  })
  it("goes by the game's scale, and says nothing standing still", () => {
    expect(direction(turn(1500), 20, 19, null, false).text).toBe('Turn right.')
    expect(direction(turn(50), 0, 1, null, false).text).toBeNull()
  })
})

describe('reminders', () => {
  it('come as a mark is passed, once', () => {
    expect(passed([90, 30], 95, 90)).toBe(90)
    expect(passed([90, 30], 90, 80)).toBeNull()
    expect(passed([90, 30], 35, 29)).toBe(30)
    expect(passed([90, 30], 20, 600)).toBeNull()
    expect(passed([90, 30], null, 80)).toBeNull()
    expect(passed([90, 30], null, 10)).toBe(30)
  })
  it('say the rest first, then the fuel', () => {
    const before = { rest: 100, fuel: 200 }
    const now = { rest: 88, fuel: 140 }
    expect(reminder(before, now, false)?.of).toBe('rest')
    expect(reminder({ ...before, rest: 88 }, now, false)?.of).toBe('fuel')
    expect(reminder(now, now, false)).toBeNull()
  })
})

describe('the truck, asked', () => {
  const vehicle = {
    waterTemperature: 80,
    adBlue: 50,
    adBlueCapacity: 80,
    engineDamage: 0.2,
    transmissionDamage: 0,
    cabinDamage: 0.04,
    chassisDamage: 0,
    wheelsDamage: 0,
    trailerChassisDamage: 0,
    trailerBodyDamage: 0,
    trailerWheelsDamage: 0,
    cargoDamage: 0,
    restIn: 125,
    restKnown: true,
  } as Vehicle
  it('says the worst first', () => {
    expect(sayTruck(vehicle, false)).toBe(
      "There's some damage: engine 20 percent, cabin 4 percent. Say, add a repair shop, to get it fixed.",
    )
    expect(sayTruck({ ...vehicle, engineDamage: 0, cabinDamage: 0 }, false)).toBe('Your truck is in good shape.')
  })
  it('says when to rest', () => {
    expect(sayRest(vehicle)).toMatch(/^You can drive .* more before you need to rest\.$/)
    expect(sayRest({ ...vehicle, restKnown: false })).toBe("I don't know when you need to rest.")
  })
})

describe('how it is driven', () => {
  const limit = 25
  it('counts braking hard once, and time over the limit', () => {
    const first = manners({ at: 0, speed: 27, braked: -Infinity }, { at: 0.5, speed: 27 }, limit, 1.4)
    expect(first).toMatchObject({ seconds: 0.5, speeding: 0.5, hardBrakes: 0 })
    const braked = manners({ at: 0.5, speed: 20, braked: -Infinity }, { at: 1, speed: 17 }, limit, 1.4)
    expect(braked).toMatchObject({ hardBrakes: 1, speeding: 0 })
    expect(manners({ at: 1, speed: 17, braked: braked.braked }, { at: 1.5, speed: 14 }, limit, 1.4).hardBrakes).toBe(0)
    expect(manners({ at: 0, speed: 20, braked: -Infinity }, { at: 0.5, speed: 19 }, limit, 1.4).hardBrakes).toBe(0)
  })
  it('scores it once there is enough', () => {
    expect(scoreOf(NO_TRIP)).toBeNull()
    const trip = { ...NO_TRIP, distance: 200, seconds: 900 }
    expect(scoreOf(trip)).toBe(100)
    expect(scoreOf({ ...trip, hardBrakes: 4 })).toBe(90)
    expect(scoreOf({ ...trip, hardBrakes: 99, speeding: 900, damage: 1 })).toBe(0)
  })
})

it('an achievement is told of as it is done, once', () => {
  const at = (deliveries: number) => ({
    totals: { deliveries, earned: 0, distance: 0, fines: 0, fined: 0, tolls: 0 },
    records: useDrive.getState().records,
  })
  expect(newlyDone(at(0), at(1)).map(({ name }) => name)).toEqual(['First load'])
  expect(newlyDone(at(1), at(2))).toEqual([])
  expect(new Set(achievements(at(0)).map(({ name }) => name)).size).toBe(achievements(at(0)).length)
})

describe('warnings', () => {
  const fine: Condition = { damage: 0.1, worst: 'Engine', hot: false, air: false, brake: false, dark: false }
  it('are of what is new', () => {
    expect(warning(null, { ...fine, brake: true })).toBeNull()
    expect(warning(fine, fine)).toBeNull()
    expect(warning(fine, { ...fine, brake: true })).toBe('Your parking brake is on.')
    expect(warning({ ...fine, dark: true }, { ...fine, dark: true })).toBeNull()
    expect(warning(fine, { ...fine, damage: 0.15 })).toContain('engine')
    // Another truck, not a crash; a repair.
    expect(warning(fine, { ...fine, damage: 1.2 })).toBeNull()
    expect(warning(fine, { ...fine, damage: 0 })).toBeNull()
    // The truck told of for the first time.
    expect(warning({ ...fine, damage: null }, { ...fine, damage: 0.4 })).toBeNull()
  })
  it('greets by the time of day', () => {
    expect(greeting(8, null, false, 600)).toBe('Good morning.')
    expect(greeting(20, null, true, 60)).toBe("Good evening. It's raining, so take care. You need to rest in 1 hour.")
  })
})
