import { type Graphics, type Level, LEVELS, levelOf, nextLevel } from '../../../shared/performance'

/**
 * What TruckPlay costs the game, measured in the game itself: while the player drives, its frame rate with the map shown
 * and with TruckPlay's screen resting (black, nothing drawn or sent), by turns, so that a town or some traffic falls on
 * both alike. Started standing still (Tools › FPS test); it waits for the truck to drive.
 */

/** Seconds counted of each turn, and those before them, while the game settles after the change. */
export const COUNTED = 8
export const SETTLING = 3
/** Turns with TruckPlay shown, each followed by one with it resting. */
export const ROUNDS = 5
/** Slower than this (m/s) doesn't count: the scenery stands still, and the map with it. */
export const DRIVING = 6

/** A turn's seconds: the game's frames in each. */
export interface Turn {
  resting: boolean
  seconds: number[]
}

export interface Result {
  /** Frames a second with TruckPlay shown, and with it resting. */
  shown: number
  resting: number
  /** The worst second of each. */
  shownLeast: number
  restingLeast: number
  /** Whether the two differ by more than the drive itself makes them. */
  sure: boolean
  at: number
  /** The settings it was measured with (none in the first version's results). */
  graphics?: Graphics
}

export interface Running {
  turns: Turn[]
  /** Seconds of this turn gone by before counting. */
  settled: number
  /** Not driving: nothing's counted. */
  held: boolean
}

export const START: Running = { turns: [{ resting: false, seconds: [] }], settled: 0, held: true }

/** Another second at `rate` frames. The same `running` with its last turn full means it's all done. */
export function second(running: Running, rate: number, speed: number): Running {
  const turn = running.turns.at(-1)!
  // Slowed down or paused: this turn's seconds stay, and it settles again as the truck drives on.
  if (Math.abs(speed) < DRIVING) return running.held ? running : { ...running, settled: 0, held: true }
  if (running.settled < SETTLING) return { ...running, settled: running.settled + 1, held: false }
  const seconds = [...turn.seconds, rate]
  const turns = [...running.turns.slice(0, -1), { ...turn, seconds }]
  if (seconds.length >= COUNTED && turns.length < ROUNDS * 2) {
    return { turns: [...turns, { resting: !turn.resting, seconds: [] }], settled: 0, held: false }
  }
  return { ...running, turns, held: false }
}

/** How much of the test is done, 0 to 1. */
export function doneShare({ turns }: Running): number {
  return ((turns.length - 1) * COUNTED + turns.at(-1)!.seconds.length) / (ROUNDS * 2 * COUNTED)
}

const mean = (all: number[]) => all.reduce((sum, each) => sum + each, 0) / Math.max(all.length, 1)

/** What the turns come to. */
export function resultOf(turns: readonly Turn[], at: number): Result {
  const of = (resting: boolean) => turns.filter((turn) => turn.resting === resting)
  const rates = (resting: boolean) => of(resting).flatMap((turn) => turn.seconds)
  // Each turn against the one after it: how much the differences vary says how much the drive alone makes.
  const [shown, resting] = [of(false), of(true)]
  const gains = resting.map((turn, i) => mean(turn.seconds) - mean(shown[i].seconds))
  const gain = mean(gains)
  const spread = Math.sqrt(mean(gains.map((each) => (each - gain) ** 2)) / Math.max(gains.length - 1, 1))
  return {
    shown: mean(rates(false)),
    resting: mean(rates(true)),
    shownLeast: Math.min(...rates(false)),
    restingLeast: Math.min(...rates(true)),
    sure: Math.abs(gain) >= 1 && Math.abs(gain) > spread * 2,
    at,
  }
}

/** The result in a sentence. */
export function resultWords({ shown, resting, sure }: Result): string {
  const [a, b] = [Math.round(shown), Math.round(resting)]
  if (!sure) return `TruckPlay makes no clear difference: ${a} FPS with it, ${b} without.`
  const lost = Math.round(resting - shown)
  return lost > 0
    ? `TruckPlay costs about ${lost} FPS: ${a} with it, ${b} without.`
    : `The game ran no slower with TruckPlay: ${a} FPS with it, ${b} without.`
}

/** What to try after `result`: a lighter level where TruckPlay takes a twentieth of the game's frames or more, a better
 * looking one where it takes nothing and the game has frames to spare. Nothing between, or once `now` isn't what was
 * measured any more. */
export function advice(result: Result, now: Graphics): { level: Level; lighter: boolean } | null {
  const { shown, resting, sure, graphics } = result
  if (!graphics || (['light', 'fps', 'mapSharpness'] as const).some((key) => graphics[key] !== now[key])) return null
  const lost = (resting - shown) / Math.max(resting, 1)
  const way = sure && lost >= 0.05 ? -1 : (!sure || lost < 0.02) && shown >= 50 ? 1 : null
  const level = way && nextLevel(now, way)
  return level ? { level, lighter: way === -1 } : null
}

/** The level `graphics` are, by name. */
export function levelName(graphics: Graphics): string {
  return LEVELS[levelOf(graphics)]?.name ?? 'your own mix'
}
