import type { Guidance, Step, TurnKind } from '../../maps/guidance'
import { sayDistance } from '../../assistant/answers'

/**
 * The turns said aloud. The game's distances run up to some twenty times faster than the road goes by, so when to speak
 * goes by the time left to the turn at the speed driven, not by the distance: once early, once as it comes.
 */

/** Seconds before a step it's first said, and said again. */
const EARLY = 16
const SOON = 5
/** An early word this close to the last one would run into it. */
const TOO_LATE_FOR_EARLY = 8

const TURNS: Record<Exclude<TurnKind, 'roundabout'>, string> = {
  'slight-left': 'bear left',
  left: 'turn left',
  'sharp-left': 'turn sharp left',
  'slight-right': 'bear right',
  right: 'turn right',
  'sharp-right': 'turn sharp right',
  'u-turn': 'make a U-turn',
  'keep-left': 'keep left',
  'keep-right': 'keep right',
  'exit-left': 'take the exit on the left',
  'exit-right': 'take the exit on the right',
}
const EXITS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth']

function instruction(step: Step): string {
  if (step.kind === 'arrive') return "you'll arrive"
  const { turn, exit } = step.maneuver
  if (turn !== 'roundabout') return TURNS[turn]
  return `at the roundabout, take the ${EXITS[Math.max(1, exit ?? 1) - 1] ?? 'next'} exit`
}

const sentence = (text: string) => `${text[0].toUpperCase()}${text.slice(1)}.`

/** What's been said of the step ahead. */
export interface Said {
  key: string
  early: boolean
  soon: boolean
}

const keyOf = (step: Step) => (step.kind === 'arrive' ? 'arrive' : `${step.maneuver.node}:${step.maneuver.turn}`)

/**
 * What to say now, and what's been said after it: `guidance` ahead, the truck at `speed` (m/s) where the game's distances
 * run `scale` times the road's.
 */
export function direction(
  guidance: Guidance | null,
  speed: number,
  scale: number,
  said: Said | null,
  mph: boolean,
): { text: string | null; said: Said | null } {
  if (!guidance) return { text: null, said: null }
  const key = keyOf(guidance.step)
  const so = said?.key === key ? said : { key, early: false, soon: false }
  // Standing still (a red light at the turn), it's said once it goes on.
  if (speed < 1.5) return { text: null, said: so }
  const seconds = guidance.distance / (speed * Math.max(1, scale))
  if (seconds <= SOON) {
    if (so.soon) return { text: null, said: so }
    const then = guidance.then && guidance.then.kind === 'turn' ? `, then ${instruction(guidance.then)}` : ''
    const text = guidance.step.kind === 'arrive' ? "you're arriving" : instruction(guidance.step) + then
    return { text: sentence(text), said: { ...so, early: true, soon: true } }
  }
  if (seconds <= EARLY && seconds >= TOO_LATE_FOR_EARLY && !so.early) {
    // To a round figure: "in 800 meters", "in 2 kilometers".
    const text = `in ${sayDistance(guidance.distance, mph)}, ${instruction(guidance.step)}`
    return { text: sentence(text), said: { ...so, early: true } }
  }
  return { text: null, said: so }
}
