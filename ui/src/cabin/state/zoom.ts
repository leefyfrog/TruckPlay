import type { ScreenProfile } from './screen'

/**
 * How large everything on the truck's screen is (Settings › Appearance › Zoom, and the companion's Truck Screen page),
 * percent of the size made for that truck's screen: for a wide field of view, or a seat far back, where the screen is
 * small in the game's picture. Icons, text, the map and web pages alike; Text Size goes on top of it.
 */
export const ZOOMS = [80, 90, 100, 110, 120, 130, 145, 160] as const

/** The cursor's sizes, percent. */
export const CURSOR_SIZES = [75, 100, 125, 150, 200] as const

/** Under this height in the UI's own units a screen is laid out small (shell.css and the rest: `max-height: 520px`), its
 * parts smaller to fit: zoomed in past it, everything went smaller again. */
const SMALL = 520
/** The largest a screen laid out small already is drawn at, and the smallest any is. */
const MOST = 1.85
const LEAST = 0.6

/** A percentage kept or sent, as one of `steps` (the nearest; not a number: 100). */
export function toStep(steps: readonly number[], value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 100
  return steps.reduce((best, step) => (Math.abs(step - value) < Math.abs(best - value) ? step : best))
}

/** The step after `value` that way, or `null` at the end. */
export function nextStep(steps: readonly number[], value: number, way: 1 | -1): number | null {
  return steps[steps.indexOf(toStep(steps, value)) + way] ?? null
}

/** A screen's own `scale` (its page `height` tall) with the player's zoom, as far as its layout goes. */
export function zoomedScale(scale: number, zoom: number, height: number): number {
  const wanted = scale * (zoom / 100)
  if (zoom <= 100) return Math.min(scale, Math.max(wanted, LEAST))
  const most = height / scale > SMALL ? height / (SMALL + 4) : MOST
  return Math.max(scale, Math.min(wanted, most))
}

/** Zoomed in until less than this is left of the screen's height (the UI's own units), the sidebar has room for two apps
 * between its clock and its buttons. */
const THREE_APPS = 660

/** How a screen (its page `height` tall) fits TruckPlay with the player's zoom. */
export function zoomed(profile: ScreenProfile, zoom: number, height: number): ScreenProfile {
  const scale = zoomedScale(profile.scale, zoom, height)
  const crowded = scale > profile.scale && height / scale < THREE_APPS && height / profile.scale > SMALL
  return crowded
    ? { ...profile, scale, recents: Math.min(profile.recents ?? 3, 2), sidebarGaps: { homeBottom: 44, ...profile.sidebarGaps } }
    : { ...profile, scale }
}
