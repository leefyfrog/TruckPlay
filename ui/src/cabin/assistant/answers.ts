import { type ClockStyle, formatGameTime, roadSpeed } from '../../shared/format'
import { cabClock, type GameWeather, type JobInfo, type Telemetry, type Vehicle } from '../../shared/host'
import { damages, money, type Totals, type Trip } from '../apps/truck/drive'
import { isNight, nextChange, roads } from '../dashboard/weather'

/** The assistant's answers, as it says them: whole words ("1 hour and 5 minutes"), from what the game tells. */

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** Game minutes: "25 minutes", "2 hours and 5 minutes". */
export function sayMinutes(minutes: number): string {
  const whole = Math.max(1, Math.round(minutes))
  const [hours, rest] = [Math.floor(whole / 60), whole % 60]
  if (hours === 0) return plural(rest, 'minute')
  return rest === 0 ? plural(hours, 'hour') : `${plural(hours, 'hour')} and ${plural(rest, 'minute')}`
}

/** Metres: "800 metres", "45 kilometers", or miles. */
export function sayDistance(metres: number, mph: boolean): string {
  const far = metres / (mph ? 1609.344 : 1000)
  if (far < 1) return mph ? 'less than a mile' : `${Math.max(1, Math.round(metres / 100)) * 100} meters`
  return plural(Math.round(far), mph ? 'mile' : 'kilometer')
}

const NO_ROUTE = "You don't have a route right now."
const NO_GAME = "I can't see the truck yet."

/** What the answers are made from. */
export interface Known {
  telemetry: Telemetry | null
  weather: GameWeather | null
  job: JobInfo | null
  mph: boolean
  clockShift: number
  clock: ClockStyle
  /** The city nearest the truck. */
  near: string | null
}

export function sayEta({ telemetry: t, mph, clockShift, clock }: Known): string {
  if (!t) return NO_GAME
  if (t.navigationDistance <= 0) return NO_ROUTE
  const minutes = t.navigationTime / 60
  const at = formatGameTime(Math.round(cabClock(t, clockShift) + minutes), clock)
  return `You'll arrive at ${at}, in ${sayMinutes(minutes)}. ${sayDistance(t.navigationDistance, mph)} to go.`
}

export function sayLeft({ telemetry: t, mph }: Known): string {
  if (!t) return NO_GAME
  if (t.navigationDistance <= 0) return NO_ROUTE
  return `${sayDistance(t.navigationDistance, mph)} to go.`
}

export function sayFuel({ telemetry: t, mph }: Known): string {
  if (!t) return NO_GAME
  if (t.fuelRange <= 0) return "I can't tell your range yet. Drive a little first."
  const range = `You can drive about ${sayDistance(t.fuelRange * 1000, mph)} more.`
  if (t.navigationDistance <= 0) return range
  return t.fuelRange * 1000 > t.navigationDistance * 1.1
    ? `${range} That's enough for this trip.`
    : `${range} That's not enough for this trip, so ask me to add a gas station.`
}

export function sayTime({ telemetry: t, clockShift, clock }: Known): string {
  return t ? `It's ${formatGameTime(cabClock(t, clockShift), clock)}.` : NO_GAME
}

export function sayLimit({ telemetry: t, mph }: Known): string {
  if (!t) return NO_GAME
  if (t.navigationSpeedLimit <= 0) return "I don't know the speed limit here."
  const limit = Math.round(t.navigationSpeedLimit * (mph ? 3600 / 1609.344 : 3.6))
  return `The limit here is ${limit} ${mph ? 'miles' : 'kilometers'} per hour.`
}

export function sayPlace({ near }: Known): string {
  return near ? `You're near ${near}.` : "I don't know where we are yet."
}

/** Whether the delivery will be in time, by the game's own time (a job's times are in it). */
export function sayDeadline({ telemetry: t, job }: Known): string {
  if (!t) return NO_GAME
  if (!job) return "You don't have a job right now."
  const left = job.deliveryTime - t.gameTime
  if (left <= 0) return `Your delivery is ${sayMinutes(-left)} late.`
  const due = `Your delivery is due in ${sayMinutes(left)}.`
  // On the way to the pickup the route ends there, not where it's delivered.
  if (!job.cargoLoaded || t.navigationDistance <= 0) return due
  const spare = left - t.navigationTime / 60
  return spare >= 0
    ? `${due} You should make it with ${sayMinutes(spare)} to spare, not counting rest.`
    : `${due} At this rate you'll be ${sayMinutes(-spare)} late.`
}

/** A radio's weather report, from the game's own weather. */
export function sayWeather({ telemetry: t, weather, near, clockShift, clock }: Known): string {
  if (!t || !weather) return "I can't read the weather right now."
  const now = cabClock(t, clockShift)
  const where = near ? `Here's the weather near ${near}. ` : ''
  const night = isNight(now)
  const sky =
    weather.now === weather.coming
      ? weather.now === 'rain'
        ? "It's raining."
        : night
          ? 'Clear skies tonight.'
          : 'Clear skies.'
      : weather.coming === 'rain'
        ? 'Rain is moving in.'
        : 'The rain is clearing up.'
  const parts = [sky]
  if (typeof weather.wetness === 'number') {
    const road = roads(weather.wetness, weather.now === 'rain')
    if (road.state !== 'dry') {
      const drying = road.trend === 'drying' && weather.coming === 'clear' ? ' but drying' : ''
      parts.push(`The roads are ${road.state}${drying}, so leave extra room to brake.`)
    } else if (weather.now === 'clear') parts.push('The roads are dry.')
  }
  const next = nextChange(now, weather.changeIn)
  if (next && next.in >= 1)
    parts.push(`The next change is expected around ${formatGameTime(Math.round(next.at), clock)}.`)
  return where + parts.join(' ')
}

export function sayTruck(vehicle: Vehicle | null, mph: boolean): string {
  if (!vehicle) return NO_GAME
  const parts: string[] = []
  const worn = damages(vehicle).filter(({ share }) => share >= 0.03)
  if (worn.length === 0) parts.push('Your truck is in good shape.')
  else {
    const named = worn.sort((a, b) => b.share - a.share).slice(0, 3)
    const list = named.map(({ part, share }) => `${part.toLowerCase()} ${Math.round(share * 100)} percent`).join(', ')
    parts.push(`There's some damage: ${list}.`)
    if (named[0].share >= 0.15) parts.push('Say, add a repair shop, to get it fixed.')
  }
  if (vehicle.waterTemperature > 105) {
    const degrees = Math.round(mph ? vehicle.waterTemperature * 1.8 + 32 : vehicle.waterTemperature)
    parts.push(`The engine is hot, at ${degrees} degrees.`)
  }
  if (vehicle.adBlueCapacity > 0 && vehicle.adBlue / vehicle.adBlueCapacity < 0.1) parts.push('Ad Blue is low.')
  return parts.join(' ')
}

export function sayRest(vehicle: Vehicle | null): string {
  if (!vehicle?.restKnown) return "I don't know when you need to rest."
  return vehicle.restIn <= 0
    ? 'You need to rest now.'
    : `You can drive ${sayMinutes(vehicle.restIn)} more before you need to rest.`
}

export function sayEarned(totals: Totals, game: 'ets2' | 'ats' | null): string {
  if (totals.deliveries === 0) return "I haven't seen you finish a delivery yet."
  const jobs = plural(totals.deliveries, 'deliver')
    .replace(/deliver$/, 'delivery')
    .replace(/delivers$/, 'deliveries')
  return `You've earned ${money(totals.earned, game)} from ${jobs}.`
}

export function sayTrip(trip: Trip, mph: boolean): string {
  if (trip.distance < 0.5) return 'This trip has only just started.'
  return `You've driven ${sayDistance(trip.distance * 1000, mph)} on this trip, in ${sayMinutes(trip.minutes)}.`
}

export function sayRealTime(now: Date, clock: ClockStyle): string {
  return `In real life it's ${formatGameTime(now.getHours() * 60 + now.getMinutes(), clock)}.`
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

export function sayDay({ telemetry: t, clockShift }: Known): string {
  return t ? `It's ${DAYS[Math.floor(cabClock(t, clockShift) / 1440) % 7]} in the game.` : NO_GAME
}

export function saySpeed({ telemetry: t, mph }: Known): string {
  if (!t) return NO_GAME
  return `You're going ${roadSpeed(t.speed, mph)} ${mph ? 'miles' : 'kilometers'} per hour.`
}

export function sayScore(score: number | null): string {
  if (score === null) return 'Drive a little further, then I can tell.'
  const word = score >= 95 ? 'Excellent.' : score >= 85 ? 'Nicely done.' : score >= 60 ? 'Not bad.' : 'Take it easier.'
  return `Your driving score is ${score} out of 100. ${word}`
}

const NO_JOB = "You don't have a job right now."

export function sayCargo({ job, mph }: Known): string {
  if (!job) return NO_JOB
  const tons = job.cargoMass / 1000
  const weight = mph
    ? `${Math.round(job.cargoMass * 2.204623).toLocaleString('en-US')} pounds`
    : `${Math.round(tons)} tons`
  const heavy = job.cargoMass > 0 ? `, ${weight}` : ''
  return `${job.cargo}${heavy}, from ${job.sourceCity} to ${job.destinationCity}.`
}

export function sayPay(job: JobInfo | null, game: 'ets2' | 'ats' | null): string {
  return job ? `This job pays ${money(job.income, game)}.` : NO_JOB
}

/** The plan ahead in a few sentences: the arrival, the rest due, the fuel, the weather. */
export function sayBriefing(known: Known, vehicle: Vehicle | null): string {
  const { telemetry: t, weather, mph } = known
  if (!t) return NO_GAME
  const parts = [sayTime(known)]
  if (t.navigationDistance > 0) parts.push(sayEta(known))
  if (vehicle?.restKnown) parts.push(sayRest(vehicle))
  if (t.fuelRange > 0) parts.push(`You have fuel for ${sayDistance(t.fuelRange * 1000, mph)}.`)
  if (weather)
    parts.push(
      weather.now === 'rain'
        ? "It's raining."
        : weather.coming === 'rain'
          ? 'Rain is on the way.'
          : 'The sky is clear.',
    )
  return parts.join(' ')
}

const TOLD = {
  joke: [
    'Why did the truck driver take a nap? He was two tired.',
    'What do you call a truck full of cats? A purr hauler.',
    'I used to haul mirrors. It was a job I could really see myself in.',
    'My truck and I have a lot in common. We both run on hot liquid in the morning.',
    'Why are roundabouts so friendly? They always let you come around.',
    'I told my trailer a secret. Now it is following me everywhere.',
    "What is a truck's favorite meal? Brake-fast.",
    'Why did the load of clocks arrive late? It kept stopping to wind down.',
    'I tried to haul a load of boomerangs. I had to deliver it twice.',
    'Why did the map go to school? It wanted a better sense of direction.',
  ],
  fact: [
    'The word trucking is older than trucks. It once meant bartering goods.',
    'A loaded truck needs a far longer distance to stop than a car does.',
    'Most trucks brake with air. When the air is gone, springs push the brakes on.',
    'Scania is named after a region in the south of Sweden.',
    'AdBlue is about two thirds water. The rest is urea.',
    'The diesel engine is named after its inventor, Rudolf Diesel.',
    'Kilometers go by faster than miles. There are about 1.6 of them in each mile.',
    'Roundabouts have far fewer places where cars can meet than crossroads do.',
  ],
}
const lastTold = { joke: -1, fact: -1 }

/** Another joke or fact, not the one told last. */
export function another(kind: keyof typeof TOLD, random = Math.random): string {
  const all = TOLD[kind]
  const step = 1 + Math.floor(random() * (all.length - 1))
  lastTold[kind] = (Math.max(0, lastTold[kind]) + step) % all.length
  return all[lastTold[kind]]
}

export const HELP =
  "Try: add a gas station to my route. What's my E T A? What's the weather? Set a timer for ten minutes. How's my driving? Give me a briefing. Or, take me to a city."
