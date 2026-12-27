import { cabClock, isInHost, type JobInfo, postToHost, type Telemetry, type Vehicle } from '../../../shared/host'
import { sayDistance, sayMinutes } from '../../assistant/answers'
import { sayAloud } from '../../assistant/voice'
import { isNight } from '../../dashboard/weather'
import { guidanceOf } from '../../maps/guidance'
import { legLeftOf } from '../../maps/routeDistance'
import { dimmed, setDim } from '../../state/nightDim'
import { useCabin, useLive } from '../../state/store'
import { direction, type Said } from './directions'
import { musicPlays, setSpeedShare, speedShare } from '../loudness'
import { resumeNow as resumeRadio } from '../radio/radio'
import { damages, look, money, onHappened, useDrive, watchManners } from './drive'

/**
 * The driving's helpers (the Truck app's Helpers): the turns said aloud, a word when speeding, before a rest's due and
 * as fuel runs low, and the screen darker at night; and the trip measured. Looked at twice a second, not with every
 * word of the game's.
 */

const LOOK_EVERY = 500
/** The trip, every this many looks: it's written down each time. */
const TRIP_EVERY = 8

/** Over the limit for this long (ms) is speeding; said again only after a while. */
const OVER_FOR = 3000
const AGAIN_AFTER = 60_000
/** Minutes before a rest's due that it's said, and kilometres of fuel left. */
const REST_AT = [90, 30]
const FUEL_AT = [150, 50]
/** How dark the screen goes at night: this share of the brightness chosen. */
const NIGHT = 0.55

/** The marks of `marks` (highest first) that `value` is under now but wasn't at the last look: the lowest, or none.
 * The first look says nothing of what's been so for long, but for the lowest mark. */
export function passed(marks: readonly number[], before: number | null, value: number): number | null {
  const under = (at: number) => marks.filter((mark) => at <= mark).at(-1) ?? null
  const now = under(value)
  if (now === null) return null
  if (before === null) return now === marks.at(-1) ? now : null
  const then = under(before)
  return then === null || now < then ? now : null
}

/** What the reminders say of a rest and the fuel; `null`: nothing now. */
export function reminder(
  before: { rest: number | null; fuel: number | null },
  now: { rest: number | null; fuel: number | null },
  mph: boolean,
): { text: string; of: 'rest' | 'fuel' } | null {
  if (now.rest !== null && passed(REST_AT, before.rest, now.rest) !== null) {
    const text =
      now.rest <= 0
        ? 'You need to rest now. Find a rest area.'
        : `You need to rest in about ${sayMinutes(Math.max(5, Math.round(now.rest / 5) * 5))}. Say, add a rest area, to stop on the way.`
    return { text, of: 'rest' }
  }
  if (now.fuel !== null && passed(FUEL_AT, before.fuel, now.fuel) !== null) {
    const text = `Fuel is low. You can drive about ${sayDistance(now.fuel * 1000, mph)}. Say, add a gas station.`
    return { text, of: 'fuel' }
  }
  return null
}

const restOf = (vehicle: Vehicle | null) => (vehicle?.restKnown ? vehicle.restIn : null)
const fuelOf = (telemetry: Telemetry) => (telemetry.fuelRange > 0 ? telemetry.fuelRange : null)

/** The share of its brightness the screen is to have now: less at night with the helper on. */
function dimNow(): number {
  const { telemetry, clockShift } = useLive.getState()
  const dark = useDrive.getState().helpers.nightDim && telemetry !== null && isNight(cabClock(telemetry, clockShift))
  return dark ? NIGHT : 1
}

/** What the warnings look at. */
export interface Condition {
  /** Damage by part (0 to 1), hot, low on air, driven with the parking brake on or without lights at night. */
  damage: number | null
  worst: string
  hot: boolean
  air: boolean
  brake: boolean
  dark: boolean
}

export function conditionOf(telemetry: Telemetry, vehicle: Vehicle | null, night: boolean): Condition {
  const parts = vehicle ? damages(vehicle) : []
  const worst = parts.reduce((most, part) => (part.share > most.share ? part : most), { part: '', share: 0 })
  const driving = Math.abs(telemetry.speed) > 2
  return {
    // Not told yet: nothing to tell a new one by.
    damage: vehicle && parts.reduce((sum, { share }) => sum + share, 0),
    worst: worst.part,
    hot: vehicle !== null && vehicle.waterTemperature > 105,
    // Zero is a game that doesn't say.
    air: vehicle !== null && vehicle.airPressure > 0 && vehicle.airPressure < 65 && telemetry.engineEnabled,
    brake: driving && telemetry.parkingBrake,
    dark: driving && night && !telemetry.lowBeam,
  }
}

/** The warning of what's newly wrong; `null`: nothing. */
export function warning(before: Condition | null, now: Condition): string | null {
  if (!before) return null
  if (now.brake && !before.brake) return 'Your parking brake is on.'
  if (now.dark && !before.dark) return "It's dark. Turn your headlights on."
  if (now.hot && !before.hot) return 'The engine is too hot. Take it easy for a while.'
  if (now.air && !before.air) return 'Air pressure is low. The brakes may lock.'
  const hurt = now.damage !== null && before.damage !== null ? now.damage - before.damage : 0
  // A leap is another truck or trailer.
  if (hurt >= 0.01 && hurt < 0.5) return `That did some damage. The worst is now the ${now.worst.toLowerCase()}.`
  return null
}

/** The greeting as the truck's started. */
export function greeting(hour: number, job: JobInfo | null, rain: boolean, rest: number | null): string {
  const hello = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const parts = [`${hello}.`]
  if (job) {
    parts.push(
      job.cargoLoaded
        ? `You're taking ${job.cargo} to ${job.destinationCity}.`
        : `Pick up ${job.cargo} in ${job.sourceCity}.`,
    )
  }
  if (rain) parts.push("It's raining, so take care.")
  if (rest !== null && rest < 180) parts.push(`You need to rest in ${sayMinutes(Math.max(5, rest))}.`)
  return parts.join(' ')
}

/** A turn signal on this long at this speed (m/s) or more has been forgotten, ms. */
const SIGNAL_FOR = 25_000
const SIGNAL_SPEED = 40 / 3.6
/** Between two things said, ms. */
const SPACED = 5000
/** Time for a break after this much play, ms. */
const BREAK_EVERY = 2 * 3600_000

/** Starts them; returns how to stop. */
export function startHelpers(): () => void {
  let said: Said | null = null
  let route: number | null = null
  let overSince: number | null = null
  let saidOver = -Infinity
  let before: { rest: number | null; fuel: number | null } = { rest: null, fuel: null }
  let condition: Condition | null = null
  let signalSince: number | null = null
  let signalSaid = false
  let lastBlink: number | null = null
  let job: JobInfo | null = null
  let jobKnown = false
  let late = false
  let rain: boolean | null = null
  let welcomed = false
  let played = 0
  let looks = 0
  /** What's to be said once there's room. */
  let waiting: string[] = []
  let lastSaid = -Infinity

  const dim = () => {
    if (setDim(dimNow()) && isInHost())
      postToHost({ type: 'brightness', level: dimmed(useCabin.getState().brightness) })
  }

  const stopHappened = onHappened((happened) => {
    if (!useDrive.getState().helpers.jobs) return
    const amount = money(happened.amount, happened.game)
    if (happened.kind === 'delivered') {
      const clean =
        happened.damage < 0.005
          ? ' No damage, well done.'
          : ` The cargo has ${Math.round(happened.damage * 100)} percent damage.`
      waiting.push(`Delivered. You earned ${amount}.${clean}`)
    } else if (happened.kind === 'fined') waiting.push(`You got a fine of ${amount}.`)
  })

  const step = () => {
    const live = useLive.getState()
    const { telemetry, mph } = live
    const { helpers, vehicle, over } = useDrive.getState()
    const driving = telemetry !== null && !telemetry.paused && telemetry.electricEnabled
    const now = performance.now()
    watchManners(driving ? telemetry : null, now / 1000)
    if (looks++ % TRIP_EVERY === 0) look(telemetry, live.job)
    dim()
    if (looks % 4 === 0) setSpeedShare(helpers.louder && driving ? speedShare(telemetry.speed) : 1)
    if (!telemetry?.electricEnabled) welcomed = false
    if (!driving || !live.gameShown) {
      overSince = null
      signalSince = null
      // Whatever changes in the menu (a repair, another truck, a quick job) isn't news.
      condition = null
      return
    }
    played += LOOK_EVERY

    const clock = cabClock(telemetry, live.clockShift)
    const raining = live.weather ? live.weather.now === 'rain' || live.weather.coming === 'rain' : null
    if (!welcomed && telemetry.engineEnabled) {
      welcomed = true
      if (helpers.welcome) {
        waiting.push(
          greeting(Math.floor((((clock % 1440) + 1440) % 1440) / 60), live.job, raining === true, restOf(vehicle)),
        )
      }
      if (helpers.radioOn && !musicPlays()) resumeRadio()
    }

    if (live.route?.id !== route) {
      route = live.route?.id ?? null
      said = null
    }
    if (helpers.directions && live.route) {
      const guidance = guidanceOf(
        live.route.distances,
        live.route.maneuvers,
        live.routeNext,
        telemetry.navigationDistance,
        legLeftOf(live.route.nodes, live.routeNext, [telemetry.x, telemetry.z]),
      )
      const next = direction(guidance, Math.abs(telemetry.speed), telemetry.localScale, said, mph)
      // The map shows the turn already.
      if (next.text === null || sayAloud(next.text, false)) said = next.said
      // One word at a time.
      if (next.text !== null) return
    }

    const limit = telemetry.navigationSpeedLimit
    if (limit > 0 && telemetry.speed > limit + over / 3.6) overSince ??= now
    else overSince = null
    if (helpers.speeding && overSince !== null && now - overSince >= OVER_FOR && now - saidOver >= AGAIN_AFTER) {
      const shown = Math.round(limit * (mph ? 3600 / 1609.344 : 3.6))
      if (sayAloud(`Slow down. The limit is ${shown}.`)) saidOver = now
      return
    }

    // The truck and the driving.
    const state = conditionOf(telemetry, vehicle, isNight(clock))
    const wrong = helpers.warnings ? warning(condition, state) : null
    condition = state
    if (wrong) waiting.push(wrong)
    if ((telemetry.leftBlinker || telemetry.rightBlinker) && telemetry.speed > SIGNAL_SPEED) signalSince ??= now
    // They blink: off for a moment isn't off.
    else if (telemetry.speed <= SIGNAL_SPEED || now - (lastBlink ?? 0) > 1500) [signalSince, signalSaid] = [null, false]
    if (telemetry.leftBlinker || telemetry.rightBlinker) lastBlink = now
    if (helpers.signals && signalSince !== null && !signalSaid && now - signalSince > SIGNAL_FOR) {
      signalSaid = true
      waiting.push('Your turn signal is still on.')
    }

    // The job.
    if (live.job !== job) {
      const another =
        live.job && (!job || live.job.cargo !== job.cargo || live.job.destinationCity !== job.destinationCity)
      if (another) late = false
      if (another && jobKnown && helpers.jobs && live.job) {
        const { cargo, sourceCity, destinationCity, income } = live.job
        const pay = income > 0 ? `, for ${money(income, useDrive.getState().game)}` : ''
        waiting.push(`New job. ${cargo}, from ${sourceCity} to ${destinationCity}${pay}.`)
      }
      job = live.job
    }
    jobKnown = true
    if (helpers.jobs && job?.cargoLoaded && !late && telemetry.navigationTime > 0) {
      const spare = job.deliveryTime - telemetry.gameTime - telemetry.navigationTime / 60
      if (spare < 0) {
        late = true
        waiting.push(`At this rate your delivery will be ${sayMinutes(-spare)} late.`)
      }
    }

    if (raining !== null) {
      if (helpers.weather && rain !== null && raining !== rain) {
        waiting.push(raining ? 'Rain is on the way. Leave more room to brake.' : 'The rain is clearing up.')
      }
      rain = raining
    }

    if (played >= BREAK_EVERY) {
      played = 0
      if (helpers.breaks) waiting.push("You've been playing for 2 hours. Time to stretch your legs.")
    }

    const at = { rest: restOf(vehicle), fuel: fuelOf(telemetry) }
    const due = helpers.reminders ? reminder(before, at, mph) : null
    if (!due) before = at
    // The other, if it's due too, at the next look.
    else {
      before = { ...before, [due.of]: at[due.of] }
      waiting.push(due.text)
    }
    if (waiting.length > 0 && now - lastSaid > SPACED && sayAloud(waiting[0])) {
      lastSaid = now
      // Said late, most of it's no news any more.
      waiting = waiting.slice(1, 4)
    }
  }
  step()
  const timer = window.setInterval(step, LOOK_EVERY)
  return () => {
    stopHappened()
    window.clearInterval(timer)
  }
}
