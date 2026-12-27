import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Happened, JobInfo, Telemetry, Vehicle } from '../../../shared/host'
import { keptStorage } from '../../state/keptStorage'
import { notify } from '../../state/notice'

/**
 * The truck and the driving (the Truck app): how the truck is, as the game's own gauges have it; the trip since it was
 * last set to nothing; the deliveries made; and which of the driving's helpers are on (helpers.ts). Kept but for the
 * truck itself, which the game says again.
 */

/** The trip, in the game's own figures: its kilometres and its minutes. */
export interface Trip {
  /** km, driven. */
  distance: number
  /** In-game minutes, moving. */
  minutes: number
  /** m/s. */
  topSpeed: number
  /** Litres. */
  fuel: number
  /** Real seconds driven, and over the speed limit. */
  seconds: number
  speeding: number
  /** Times the brakes were stamped on. */
  hardBrakes: number
  /** Damage taken, all parts together (0 to 1 each). */
  damage: number
}

/** The best there's been. */
export interface Records {
  bestPay: number
  /** Pay a kilometre. */
  bestRate: number
  longest: number
  topSpeed: number
  /** The best driving score of a trip of 100 km or more. */
  bestScore: number
  /** Deliveries without damage, and those made at night. */
  flawless: number
  night: number
  /** The cities delivered to. */
  cities: string[]
}

export interface Delivery {
  cargo: string
  from: string
  to: string
  /** The day and time it was made, the game's (minutes since day 0). */
  at: number
  amount: number
  distance: number
  xp: number
  damage: number
  game: 'ets2' | 'ats' | null
}

export interface Totals {
  deliveries: number
  earned: number
  distance: number
  fines: number
  fined: number
  tolls: number
}

/** The helpers, on or off. */
export interface Helpers {
  /** The turns said aloud. */
  directions: boolean
  /** Said once when over the limit for a while. */
  speeding: boolean
  /** Said when the driver must rest soon, and when fuel runs low. */
  reminders: boolean
  /** The screen darker at night. */
  nightDim: boolean
  /** Said of new damage, a hot engine, low air, the parking brake left on, no lights at night. */
  warnings: boolean
  /** Said when a turn signal's been left on. */
  signals: boolean
  /** Said of a new job, a delivery, a fine, and once a delivery will be late. */
  jobs: boolean
  /** Said as rain comes and goes. */
  weather: boolean
  /** A greeting with the plan ahead as the truck's started. */
  welcome: boolean
  /** Said every two hours played (real ones): time for a break. */
  breaks: boolean
  /** The radio on with the truck. */
  radioOn: boolean
  /** The music a little louder at speed. */
  louder: boolean
  /** The truck's card on the Dashboard. */
  widget: boolean
}

export interface DriveState {
  vehicle: Vehicle | null
  /** The game played, for its money. */
  game: 'ets2' | 'ats' | null
  trip: Trip
  deliveries: Delivery[]
  totals: Totals
  records: Records
  helpers: Helpers
  /** How far over the limit counts as speeding, km/h. */
  over: number
}

export const NO_TRIP: Trip = {
  distance: 0,
  minutes: 0,
  topSpeed: 0,
  fuel: 0,
  seconds: 0,
  speeding: 0,
  hardBrakes: 0,
  damage: 0,
}
const NO_RECORDS: Records = {
  bestPay: 0,
  bestRate: 0,
  longest: 0,
  topSpeed: 0,
  bestScore: 0,
  flawless: 0,
  night: 0,
  cities: [],
}
const NO_TOTALS: Totals = { deliveries: 0, earned: 0, distance: 0, fines: 0, fined: 0, tolls: 0 }
const HELPERS: Helpers = {
  directions: false,
  speeding: false,
  reminders: true,
  nightDim: false,
  warnings: false,
  signals: false,
  jobs: false,
  weather: false,
  welcome: false,
  breaks: false,
  radioOn: false,
  louder: false,
  widget: false,
}
/** What speeding may be over the limit by, km/h. */
export const OVERS = [0, 5, 10, 15] as const

/** The most deliveries kept, the newest. */
export const KEPT = 50

type Kept = Pick<DriveState, 'trip' | 'deliveries' | 'totals' | 'records' | 'helpers' | 'over'>

// Above the store: what's kept is read as it's made.
const NO_DELIVERY: Omit<Delivery, 'game'> = {
  cargo: '',
  from: '',
  to: '',
  at: 0,
  amount: 0,
  distance: 0,
  xp: 0,
  damage: 0,
}
const names = (list: unknown) => (Array.isArray(list) ? list.filter((name) => typeof name === 'string') : [])

export const useDrive = create<DriveState>()(
  persist(
    (): DriveState => ({
      vehicle: null,
      game: null,
      trip: NO_TRIP,
      deliveries: [],
      totals: NO_TOTALS,
      records: NO_RECORDS,
      helpers: HELPERS,
      over: 5,
    }),
    {
      name: 'truckplay.drive',
      version: 1,
      storage: keptStorage<Kept>(),
      partialize: ({ trip, deliveries, totals, records, helpers, over }): Kept => ({
        trip,
        deliveries,
        totals,
        records,
        helpers,
        over,
      }),
      merge: (stored, current) => ({ ...current, ...sanitize(stored) }),
    },
  ),
)

/** `stored`'s fields of `whole`'s kinds, `whole`'s for the rest. */
function like<T extends object>(whole: T, stored: unknown): T {
  const given = (stored ?? {}) as Record<string, unknown>
  const entries = Object.entries(whole).map(([key, value]) => {
    const there = given[key]
    const fits = typeof there === typeof value && (typeof there !== 'number' || Number.isFinite(there))
    return [key, fits ? there : value]
  })
  return Object.fromEntries(entries) as T
}

function sanitize(stored: unknown): Kept {
  const { trip, deliveries, totals, records, helpers, over } = (stored ?? {}) as Partial<Record<keyof Kept, unknown>>
  return {
    trip: like(NO_TRIP, trip),
    totals: like(NO_TOTALS, totals),
    helpers: like(HELPERS, helpers),
    over: OVERS.find((each) => each === over) ?? 5,
    records: { ...like(NO_RECORDS, records), cities: names((records as Partial<Records> | null)?.cities) },
    deliveries: (Array.isArray(deliveries) ? deliveries : []).slice(0, KEPT).map((each) => {
      const game = (each as Partial<Delivery> | null)?.game
      return { ...like(NO_DELIVERY, each), game: game === 'ets2' || game === 'ats' ? game : null }
    }),
  }
}

export function receiveVehicle(vehicle: Vehicle, game: DriveState['game']): void {
  useDrive.setState({ vehicle, game })
}

export function setHelper(helper: keyof Helpers, on: boolean): void {
  useDrive.setState(({ helpers }) => ({ helpers: { ...helpers, [helper]: on } }))
}

/** Every helper that speaks, on or off. */
const SPOKEN = [
  'directions',
  'speeding',
  'reminders',
  'warnings',
  'signals',
  'jobs',
  'weather',
  'welcome',
  'breaks',
] as const

export function setSpoken(on: boolean): void {
  const all = Object.fromEntries(SPOKEN.map((helper) => [helper, on])) as Partial<Helpers>
  useDrive.setState(({ helpers }) => ({ helpers: { ...helpers, ...all } }))
}

export function setOver(over: number): void {
  useDrive.setState({ over })
}

export function resetTrip(): void {
  meter = null
  seen = { seconds: 0, speeding: 0, hardBrakes: 0 }
  useDrive.setState({ trip: NO_TRIP })
}

// ---------- The trip ----------

/** What the trip was last measured at. */
interface Meter {
  odometer: number | null
  gameTime: number
  fuel: number
}

/** Moving, from this speed (m/s): a truck standing still wavers. */
const MOVING = 0.5
/** A step further than this isn't driven (km): another truck, a ferry, a tow. */
const LEAP = 60

/**
 * The trip after another look at the truck: what the odometer went on, the minutes gone by while it moved, the fuel gone
 * (filling up isn't the trip's). Pure: `before` is what the last look had.
 */
export function measure(trip: Trip, before: Meter | null, now: Meter, speed: number): Trip {
  const topSpeed = Math.max(trip.topSpeed, Math.abs(speed))
  if (!before) return { ...trip, topSpeed }
  const driven = now.odometer !== null && before.odometer !== null ? now.odometer - before.odometer : 0
  if (driven < 0 || driven > LEAP) return trip
  const passed = now.gameTime - before.gameTime
  const used = before.fuel - now.fuel
  return {
    ...trip,
    distance: trip.distance + driven,
    // A sleep or a ferry skips hours: not driven.
    minutes: trip.minutes + (Math.abs(speed) > MOVING && passed > 0 && passed < 30 ? passed : 0),
    topSpeed,
    fuel: trip.fuel + (used > 0 && used < 50 ? used : 0),
  }
}

/** The longest between two looks at how it's driven that's still one drive, s. */
const LOOK_GAP = 3
/** Braking harder than this is stamping on it (m/s²), counted again only after this long, s. */
const HARD = 4.2
const HARD_AGAIN = 4

/** How it's driven, between two looks (seconds, m/s): the seconds driven and over the limit, and hard braking. */
export function manners(
  before: { at: number; speed: number; braked: number } | null,
  now: { at: number; speed: number },
  limit: number,
  over: number,
): { seconds: number; speeding: number; hardBrakes: number; braked: number } {
  const none = { seconds: 0, speeding: 0, hardBrakes: 0, braked: before?.braked ?? -Infinity }
  if (!before) return none
  const passed = now.at - before.at
  if (passed <= 0 || passed > LOOK_GAP || (now.speed <= MOVING && before.speed <= MOVING)) return none
  const slowed = (before.speed - now.speed) / passed
  // Coming down from nothing much is parking, and a stop dead is a crash (its damage counts).
  const hard = slowed > HARD && slowed < 25 && before.speed > 5 && now.at - before.braked > HARD_AGAIN
  return {
    seconds: passed,
    speeding: limit > 0 && now.speed > limit + over ? passed : 0,
    hardBrakes: hard ? 1 : 0,
    braked: hard ? now.at : before.braked,
  }
}

/** How well it's been driven, 0 to 100; `null` before there's enough to tell. */
export function scoreOf(trip: Trip): number | null {
  if (trip.distance < 10 || trip.seconds < 60) return null
  const braking = Math.min(35, (trip.hardBrakes / Math.max(1, trip.distance / 100)) * 5)
  const speeding = Math.min(35, (trip.speeding / trip.seconds) * 90)
  const damage = Math.min(40, trip.damage * 250)
  return Math.max(0, Math.round(100 - braking - speeding - damage))
}

/** What's been seen since the trip was last written down. */
let seen = { seconds: 0, speeding: 0, hardBrakes: 0 }
let manner: { at: number; speed: number; braked: number } | null = null

/** Looks at how it's driven (twice a second, helpers.ts); `null`: it isn't. */
export function watchManners(telemetry: Telemetry | null, at: number): void {
  if (!telemetry) {
    manner = null
    return
  }
  const speed = Math.abs(telemetry.speed)
  const next = manners(manner, { at, speed }, telemetry.navigationSpeedLimit, useDrive.getState().over / 3.6)
  manner = { at, speed, braked: next.braked }
  seen = {
    seconds: seen.seconds + next.seconds,
    speeding: seen.speeding + next.speeding,
    hardBrakes: seen.hardBrakes + next.hardBrakes,
  }
}

/** The truck's and the load's damage, all parts together. */
const damageOf = (vehicle: Vehicle | null) =>
  vehicle ? damages(vehicle).reduce((sum, { share }) => sum + share, 0) : null

let meter: Meter | null = null
let lastDamage: number | null = null
let lastJob: JobInfo | null = null

/** Looks at the truck again (every few seconds, helpers.ts). */
export function look(telemetry: Telemetry | null, job: JobInfo | null): void {
  if (job) lastJob = job
  // Paused, or no truck: nothing's driven, and the next look starts from there.
  if (!telemetry || telemetry.paused || !telemetry.electricEnabled) {
    meter = null
    lastDamage = null
    return
  }
  const { vehicle, trip } = useDrive.getState()
  const now = { odometer: vehicle?.odometer || null, gameTime: telemetry.gameTime, fuel: telemetry.fuel }
  const damage = damageOf(vehicle)
  // One leap up isn't driving: another truck, another trailer.
  const hurt = damage !== null && lastDamage !== null ? damage - lastDamage : 0
  lastDamage = damage
  const measured = measure(trip, meter, now, telemetry.speed)
  const next = {
    ...measured,
    seconds: measured.seconds + seen.seconds,
    speeding: measured.speeding + seen.speeding,
    hardBrakes: measured.hardBrakes + seen.hardBrakes,
    damage: measured.damage + (hurt > 0.0005 && hurt < 0.5 ? hurt : 0),
  }
  seen = { seconds: 0, speeding: 0, hardBrakes: 0 }
  meter = now
  best(next)
  if (JSON.stringify(next) !== JSON.stringify(trip)) useDrive.setState({ trip: next })
}

/** The trip's records. */
function best(trip: Trip): void {
  const { records } = useDrive.getState()
  const score = trip.distance >= 100 ? (scoreOf(trip) ?? 0) : 0
  if (trip.topSpeed <= records.topSpeed && score <= records.bestScore) return
  useDrive.setState({
    records: {
      ...records,
      topSpeed: Math.max(records.topSpeed, trip.topSpeed),
      bestScore: Math.max(records.bestScore, score),
    },
  })
}

// ---------- What happened ----------

/** The game's word of a delivery, a fine or a toll, into the totals. A delivery's job may be gone from the game by
 * then: the last one there was (`look`). */
const told = new Set<(happened: Happened) => void>()

/** Tells `tell` of each thing that happens; returns how to stop. */
export function onHappened(tell: (happened: Happened) => void): () => void {
  told.add(tell)
  return () => told.delete(tell)
}

export function receiveHappened(happened: Happened, job: JobInfo | null, gameTime: number): void {
  const before = useDrive.getState()
  const { totals, deliveries, records } = before
  const amount = Math.max(0, happened.amount)
  for (const tell of told) tell(happened)
  switch (happened.kind) {
    case 'delivered': {
      const done = job ?? lastJob
      lastJob = null
      const delivery: Delivery = {
        cargo: done?.cargo ?? '',
        from: done?.sourceCity ?? '',
        to: done?.destinationCity ?? '',
        at: gameTime,
        amount,
        distance: happened.distance,
        xp: happened.xp,
        damage: happened.damage,
        game: happened.game,
      }
      useDrive.setState({
        deliveries: [delivery, ...deliveries].slice(0, KEPT),
        totals: {
          ...totals,
          deliveries: totals.deliveries + 1,
          earned: totals.earned + amount,
          distance: totals.distance + happened.distance,
        },
        records: withDelivery(records, delivery),
      })
      for (const { name } of newlyDone(before, useDrive.getState())) notify(`Achievement: ${name}`)
      break
    }
    case 'fined':
      useDrive.setState({ totals: { ...totals, fines: totals.fines + 1, fined: totals.fined + amount } })
      break
    case 'toll':
      useDrive.setState({ totals: { ...totals, tolls: totals.tolls + amount } })
      break
    case 'cancelled':
      lastJob = null
      break
  }
}

/** The records after another delivery. */
export function withDelivery(records: Records, delivery: Delivery): Records {
  const { amount, distance, damage, to, at } = delivery
  const hour = Math.floor((at % 1440) / 60)
  return {
    ...records,
    bestPay: Math.max(records.bestPay, amount),
    // A job round the corner pays any amount a kilometre.
    bestRate: distance >= 50 ? Math.max(records.bestRate, amount / distance) : records.bestRate,
    longest: Math.max(records.longest, distance),
    flawless: records.flawless + (damage < 0.0005 ? 1 : 0),
    night: records.night + (hour < 5 ? 1 : 0),
    cities: to && !records.cities.includes(to) ? [...records.cities, to] : records.cities,
  }
}

type Achieving = Pick<DriveState, 'totals' | 'records'>

/** An achievement: how far along it is (`have` of `need`). */
export interface Achievement {
  name: string
  detail: string
  have: number
  need: number
}

export function achievements({ totals, records }: Achieving): Achievement[] {
  const one = (name: string, detail: string, have: number, need: number) => ({ name, detail, have, need })
  return [
    one('First load', 'Finish a delivery', totals.deliveries, 1),
    one('Regular', 'Finish 10 deliveries', totals.deliveries, 10),
    one('Professional', 'Finish 50 deliveries', totals.deliveries, 50),
    one('Legend', 'Finish 200 deliveries', totals.deliveries, 200),
    one('Six figures', 'Earn 100,000', totals.earned, 100_000),
    one('Millionaire', 'Earn 1,000,000', totals.earned, 1_000_000),
    one('Warmed up', 'Drive 1,000 km on jobs', totals.distance, 1000),
    one('Cross country', 'Drive 10,000 km on jobs', totals.distance, 10_000),
    one('Around the world', 'Drive 40,075 km on jobs', totals.distance, 40_075),
    one('Long haul', 'Finish a 1,500 km job', records.longest, 1500),
    one('Big payday', 'Earn 50,000 from one job', records.bestPay, 50_000),
    one('Careful hands', 'Deliver 1 load with no damage', records.flawless, 1),
    one('Spotless', 'Deliver 25 loads with no damage', records.flawless, 25),
    one('Night owl', 'Deliver 5 loads between 0:00 and 5:00', records.night, 5),
    one('Explorer', 'Deliver to 10 cities', records.cities.length, 10),
    one('Globetrotter', 'Deliver to 40 cities', records.cities.length, 40),
    one('Smooth driver', 'Score 95 on a trip of 100 km or more', records.bestScore, 95),
  ]
}

/** Those done in `after` that weren't in `before`. */
export function newlyDone(before: Achieving, after: Achieving): Achievement[] {
  const was = achievements(before)
  return achievements(after).filter(({ have, need }, i) => have >= need && was[i].have < need)
}

export function clearDeliveries(): void {
  useDrive.setState({ deliveries: [], totals: NO_TOTALS, records: NO_RECORDS })
}

// ---------- In words ----------

/** "€12,340": the games' own currencies. */
export function money(amount: number, game: 'ets2' | 'ats' | null): string {
  return `${game === 'ats' ? '$' : '€'}${Math.round(amount).toLocaleString('en-US')}`
}

const MILES = 1 / 1.609344
export const inDistance = (km: number, mph: boolean) =>
  `${Math.round(mph ? km * MILES : km).toLocaleString('en-US')} ${mph ? 'mi' : 'km'}`
export const inTemperature = (celsius: number, mph: boolean) =>
  mph ? `${Math.round(celsius * 1.8 + 32)} °F` : `${Math.round(celsius)} °C`
/** From the game's psi. */
export const inPressure = (psi: number, mph: boolean) =>
  mph ? `${Math.round(psi)} psi` : `${(psi * 0.0689476).toFixed(1)} bar`
/** From litres and kilometres: litres a 100 km, or miles a (US) gallon; `null` before there's any to tell. */
export function inConsumption(litres: number, km: number, mph: boolean): string | null {
  if (km <= 0 || litres <= 0) return null
  return mph ? `${((km * MILES) / (litres / 3.785412)).toFixed(1)} mpg` : `${((litres / km) * 100).toFixed(1)} L/100 km`
}

/** The worst damage of the truck and its trailer, by part, worst first (0 to 1). */
export function damages(vehicle: Vehicle): { part: string; share: number }[] {
  const trailer = Math.max(vehicle.trailerChassisDamage, vehicle.trailerBodyDamage, vehicle.trailerWheelsDamage)
  return [
    { part: 'Engine', share: vehicle.engineDamage },
    { part: 'Transmission', share: vehicle.transmissionDamage },
    { part: 'Cabin', share: vehicle.cabinDamage },
    { part: 'Chassis', share: vehicle.chassisDamage },
    { part: 'Tires', share: vehicle.wheelsDamage },
    { part: 'Trailer', share: trailer },
    { part: 'Cargo', share: vehicle.cargoDamage },
  ]
}
