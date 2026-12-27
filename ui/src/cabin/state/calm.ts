/** How long nothing happens before the screen rests, ms. */
export const REST_AFTER_MS = 5000
/** From one of the resting screen's pictures to the next, ms: 2 a second (crates/host light.rs has the same). */
export const FRAME_MS = 500
/** Faster than this (m/s) the truck moves. */
export const MOVING = 0.3

/** Whether the screen rests: `on` in the settings, nothing going on, for `since` ms. */
export function calmOf({ on, busy, since }: { on: boolean; busy: boolean; since: number }): boolean {
  return on && !busy && since >= REST_AFTER_MS
}
