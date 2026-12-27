/**
 * The screen's power sequence, driven by the truck's electrics:
 *
 *   off ──electrics on──▶ splash ──SPLASH_MS──▶ connecting ──CONNECTING_MS──▶ on
 *    ▲                                                                       │
 *    └────────────────────────────── electrics off ◀─────────────────────────┘
 *
 * `splash` is the truck's own boot screen (brand logo); `connecting` is the phone connecting, like CarPlay
 * starting up. If TruckPlay first sees the truck with the electrics already on (the app or plugin started
 * mid-drive), it skips the brand splash and only reconnects. A screen that isn't the truck's own (TruckPlay's
 * tablet: owner 2026-10-24) skips it too: it boots no truck.
 *
 * The game itself hides the screen while the electrics are off, so `off` is mostly bookkeeping.
 * The pairing step ("Connect your phone?") will sit between `connecting` and `on` once there is input (M2).
 */
export type PowerPhase = 'off' | 'splash' | 'connecting' | 'on'

export interface PowerState {
  phase: PowerPhase
  /** When the current phase started (ms, from the caller's clock). */
  since: number
  /** Whether the electrics state has been observed yet. */
  observed: boolean
  /** The brand was skipped for the tablet, as the screen last known was: the truck's own may yet be told of. */
  forTablet?: boolean
}

/** The electrics switched (`truckScreen`: on a screen of the truck's own, which shows its brand as it boots;
 * not given, it is), or a tick of the clock. */
export type PowerEvent =
  | { type: 'electrics'; on: boolean; at: number; truckScreen?: boolean }
  | { type: 'tick'; at: number }
  /** The screen turned out to be the truck's own (told as it's first drawn, just after the electrics come on). */
  | { type: 'ownScreen'; at: number }

export const SPLASH_MS = 2400
export const CONNECTING_MS = 2600
/** How soon after the electrics come on the screen drawn is told of, at most. */
const OWN_SCREEN_MS = 1500

export const INITIAL_POWER: PowerState = { phase: 'off', since: 0, observed: false }

export function power(state: PowerState, event: PowerEvent): PowerState {
  switch (event.type) {
    case 'electrics': {
      if (!event.on) {
        return state.phase === 'off' && state.observed ? state : { phase: 'off', since: event.at, observed: true }
      }
      if (state.phase !== 'off') return state.observed ? state : { ...state, observed: true }
      const splash = state.observed && event.truckScreen !== false
      const forTablet = state.observed && !splash
      return {
        phase: splash ? 'splash' : 'connecting',
        since: event.at,
        observed: true,
        ...(forTablet && { forTablet }),
      }
    }
    case 'ownScreen':
      // After a truck with the tablet: its brand after all, unless it's been connecting too long to turn back.
      if (state.phase !== 'connecting' || !state.forTablet || event.at - state.since > OWN_SCREEN_MS) return state
      return { phase: 'splash', since: event.at, observed: true }
    case 'tick': {
      // Against the moment the phase is due (nextPhaseAt), computed the same way, so a tick sent for that
      // moment always advances it.
      const due = nextPhaseAt(state)
      if (due === null || event.at < due) return state
      return { ...state, phase: state.phase === 'splash' ? 'connecting' : 'on', since: event.at }
    }
  }
}

/** When (on the caller's clock) the current phase advances by itself, or `null` if it doesn't. */
export function nextPhaseAt(state: PowerState): number | null {
  if (state.phase === 'splash') return state.since + SPLASH_MS
  if (state.phase === 'connecting') return state.since + CONNECTING_MS
  return null
}
