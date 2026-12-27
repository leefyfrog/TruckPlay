import type { Strings } from '../state/text'
import type { Step } from './guidance'

/** What a step says: "Turn right", "At the roundabout, take the second exit". */
export function instructionFor(step: Step, text: Strings): string {
  if (step.kind === 'arrive') return text.arrive
  const { turn, exit } = step.maneuver
  return turn === 'roundabout' ? text.roundabout(exit ?? 1) : text.turns[turn]
}
