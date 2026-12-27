import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { sayAloud } from '../../assistant/voice'
import { cabClock } from '../../../shared/host'
import { keptStorage } from '../../state/keptStorage'
import { useLive } from '../../state/store'
import { pauseMusic } from '../loudness'

/**
 * Clock: timers and a stopwatch by the real time, alarms by the real time or the game's, and the sleep timer that
 * stops the music. They run on with the app closed, and through a restart.
 */

export interface Timer {
  id: number
  minutes: number
  /** When it's done (ms since 1970); `null` while paused. */
  endsAt: number | null
  /** What was left as it was paused, ms. */
  left: number
}

export interface Alarm {
  id: number
  /** Minutes into the day. */
  at: number
  clock: 'real' | 'game'
  on: boolean
}

export interface ClockState {
  timers: Timer[]
  alarms: Alarm[]
  /** The stopwatch: started at (`null`: stopped), what it ran before that, and its laps' ends, ms. */
  stopwatch: { startedAt: number | null; ran: number; laps: number[] }
  /** When the music stops (ms since 1970). */
  sleepAt: number | null
}

export const MOST_TIMERS = 6
export const MOST_ALARMS = 6
const NO_STOPWATCH = { startedAt: null, ran: 0, laps: [] }

const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function sanitize(stored: unknown): Partial<ClockState> {
  const { timers, alarms, stopwatch, sleepAt } = (stored ?? {}) as Partial<ClockState>
  const watch = stopwatch as Partial<ClockState['stopwatch']> | undefined
  return {
    timers: (Array.isArray(timers) ? timers : [])
      .filter(
        (t) => t && number(t.id) && number(t.minutes) && number(t.left) && (t.endsAt === null || number(t.endsAt)),
      )
      .slice(0, MOST_TIMERS),
    alarms: (Array.isArray(alarms) ? alarms : [])
      .filter((a) => a && number(a.id) && number(a.at) && (a.clock === 'real' || a.clock === 'game'))
      .slice(0, MOST_ALARMS),
    sleepAt: number(sleepAt) ? sleepAt : null,
    stopwatch:
      watch && number(watch.ran) && Array.isArray(watch.laps) && (watch.startedAt === null || number(watch.startedAt))
        ? { startedAt: watch.startedAt ?? null, ran: watch.ran, laps: watch.laps.filter(number) }
        : NO_STOPWATCH,
  }
}

export const useClock = create<ClockState>()(
  persist((): ClockState => ({ timers: [], alarms: [], stopwatch: NO_STOPWATCH, sleepAt: null }), {
    name: 'truckplay.clock',
    version: 1,
    storage: keptStorage<ClockState>(),
    merge: (stored, current) => ({ ...current, ...sanitize(stored) }),
  }),
)

const nextId = (all: { id: number }[]) => all.reduce((most, { id }) => Math.max(most, id), 0) + 1

/** Starts a timer: `false` with as many as there may be. */
export function startTimer(minutes: number, now = Date.now()): boolean {
  const { timers } = useClock.getState()
  if (timers.length >= MOST_TIMERS) return false
  const left = minutes * 60_000
  useClock.setState({ timers: [...timers, { id: nextId(timers), minutes, endsAt: now + left, left }] })
  return true
}

/** Pauses it, or goes on with it. */
export function toggleTimer(id: number, now = Date.now()): void {
  useClock.setState(({ timers }) => ({
    timers: timers.map((timer) => {
      if (timer.id !== id) return timer
      return timer.endsAt === null
        ? { ...timer, endsAt: now + timer.left }
        : { ...timer, endsAt: null, left: Math.max(0, timer.endsAt - now) }
    }),
  }))
}

export function removeTimer(id: number): void {
  useClock.setState(({ timers }) => ({ timers: timers.filter((timer) => timer.id !== id) }))
}

export function clearTimers(): void {
  useClock.setState({ timers: [] })
}

export const leftOf = (timer: Timer, now: number) =>
  Math.max(0, timer.endsAt === null ? timer.left : timer.endsAt - now)

export function addAlarm(at: number, clock: Alarm['clock']): void {
  const { alarms } = useClock.getState()
  if (alarms.length >= MOST_ALARMS) return
  useClock.setState({ alarms: [...alarms, { id: nextId(alarms), at, clock, on: true }] })
}

export function toggleAlarm(id: number): void {
  useClock.setState(({ alarms }) => ({
    alarms: alarms.map((alarm) => (alarm.id === id ? { ...alarm, on: !alarm.on } : alarm)),
  }))
}

export function removeAlarm(id: number): void {
  useClock.setState(({ alarms }) => ({ alarms: alarms.filter((alarm) => alarm.id !== id) }))
}

/** The music stops in `minutes`; `null`: it doesn't after all. */
export function sleepIn(minutes: number | null, now = Date.now()): void {
  useClock.setState({ sleepAt: minutes === null ? null : now + minutes * 60_000 })
}

export const ranFor = ({ startedAt, ran }: ClockState['stopwatch'], now: number) =>
  ran + (startedAt === null ? 0 : Math.max(0, now - startedAt))

export function toggleStopwatch(now = Date.now()): void {
  useClock.setState(({ stopwatch }) => ({
    stopwatch: { ...stopwatch, ran: ranFor(stopwatch, now), startedAt: stopwatch.startedAt === null ? now : null },
  }))
}

/** A lap while it runs; stopped, back to nothing. */
export function lapOrReset(now = Date.now()): void {
  useClock.setState(({ stopwatch }) => ({
    stopwatch:
      stopwatch.startedAt === null
        ? NO_STOPWATCH
        : { ...stopwatch, laps: [ranFor(stopwatch, now), ...stopwatch.laps].slice(0, 30) },
  }))
}

/** Whether the time of day went over `at` from `before` to `now` (minutes on end, past midnight too). A leap of hours
 * (a sleep in the game, the PC's own) counts: it's rung late rather than never. */
export function crossed(at: number, before: number, now: number): boolean {
  if (now <= before) return false
  const next = before + ((((at - before) % 1440) + 1440) % 1440 || 1440)
  return next <= now
}

const realMinutes = (now: Date) => Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 60_000)

/** "5 minutes", "1 hour". */
export const minutesInWords = (minutes: number) =>
  minutes % 60 === 0
    ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}`
    : `${minutes} minute${minutes === 1 ? '' : 's'}`

/** Watches them once a second; returns how to stop. Costs nothing with none set. */
export function startClock(): () => void {
  let real = realMinutes(new Date())
  let game: number | null = null
  /** What's still to say: the assistant was talking. */
  let waiting: string[] = []
  const timer = window.setInterval(() => {
    const now = Date.now()
    const { timers, alarms, sleepAt } = useClock.getState()
    const done = timers.filter((each) => each.endsAt !== null && each.endsAt <= now)
    if (done.length > 0) {
      useClock.setState({ timers: timers.filter((each) => !done.includes(each)) })
      for (const { minutes } of done) waiting.push(`Your ${minutesInWords(minutes).replace(/s$/, '')} timer is done.`)
    }
    if (sleepAt !== null && sleepAt <= now) {
      useClock.setState({ sleepAt: null })
      pauseMusic()
    }
    const { telemetry, clockShift } = useLive.getState()
    const nowReal = realMinutes(new Date(now))
    const nowGame = telemetry ? cabClock(telemetry, clockShift) : null
    const rings = alarms.filter(
      (alarm) =>
        alarm.on &&
        (alarm.clock === 'real'
          ? crossed(alarm.at, real, nowReal)
          : game !== null && nowGame !== null && crossed(alarm.at, game, nowGame)),
    )
    real = nowReal
    game = nowGame
    if (rings.length > 0) {
      useClock.setState({ alarms: alarms.map((alarm) => (rings.includes(alarm) ? { ...alarm, on: false } : alarm)) })
      for (const { at, clock } of rings) {
        const time = `${Math.floor(at / 60)}:${String(at % 60).padStart(2, '0')}`
        waiting.push(`Alarm. It's ${time}${clock === 'game' ? ' in the game' : ''}.`)
      }
    }
    if (waiting.length > 0 && sayAloud(waiting[0])) waiting = waiting.slice(1)
  }, 1000)
  return () => window.clearInterval(timer)
}
