import { flushSync } from 'react-dom'
import { IS_DEMO, isInHost, postToHost } from '../../shared/host'
import type { AppId } from './apps'
import type { Route } from './navigation'

/**
 * App launch and close animations, like iOS: an app grows out of the icon that opened it, over the screen it was
 * opened from, and shrinks back into its icon when it closes. The two screens are both there meanwhile (CabinApp's
 * `Screens`), the app's window alone moving: scaled and faded, one picture the graphics card moves by itself.
 *
 * (Until 2026-12-26 with the View Transitions API: two pictures of the whole screen and one of the window blended over
 * each other, frosted glass over them, in every frame. On a card busy with the game that was a third of the frames the
 * map has, in the half second an app opens: the stutter seen as any app opened.) The change between light and dark is
 * still one (`animateAppearance`): it's seldom, and everything changes.
 */

/**
 * Whether screen changes animate. Not in the companion's demo (a small copy of the screen in setup and the companion's
 * pages).
 */
const ANIMATES = !IS_DEMO && typeof document !== 'undefined' && typeof Element.prototype.animate === 'function'
/** Whether a change of appearance is a crossfade: where the browser can take pictures of the page. */
const CROSSFADES = !IS_DEMO && typeof document !== 'undefined' && typeof document.startViewTransition === 'function'

/** Where the player clicked to open an app. */
export type LaunchOrigin = 'home' | 'sidebar'

/** An app window animating between an icon and its full size. */
export interface Launch {
  app: AppId
  /** The icon it grows out of (`open`) or shrinks into (`close`). */
  origin: LaunchOrigin
  direction: 'open' | 'close'
}

/** What a navigation animates; `null` for a plain crossfade (Home and Dashboard, for one). */
export function launchFor(before: Route, after: Route, origin: LaunchOrigin | null): Launch | null {
  if (after.kind === 'app' && origin !== null && !(before.kind === 'app' && before.app === after.app)) {
    return { app: after.app, origin, direction: 'open' }
  }
  // Closing to Home, the app shrinks into its Home icon; to the Dashboard, into its sidebar icon.
  if (before.kind === 'app' && after.kind !== 'app') {
    return { app: before.app, origin: after.kind === 'home' ? 'home' : 'sidebar', direction: 'close' }
  }
  return null
}

/**
 * The kind of screen change, for its motion (`html[data-transition]` in shell/transitions.css): an app
 * opening or closing, or a crossfade. (Home and the Dashboard trade places without one: CabinApp's
 * `Screens`.)
 */
export type TransitionKind = 'open' | 'close' | 'switch'

export function transitionKind(launch: Launch | null): TransitionKind {
  return launch?.direction ?? 'switch'
}

/** How long an app takes to open and to close, ms, and any other change of screen. */
const OPEN_MS = 340
const CLOSE_MS = 260
const FADE_MS = 200
/** Quick off the icon, settling gently. */
const OPEN_EASE = 'cubic-bezier(0.22, 0.9, 0.3, 1)'
const CLOSE_EASE = 'cubic-bezier(0.4, 0, 0.6, 1)'

/** A screen change animating. */
interface Running {
  /** Its end, at once. */
  skip(): void
  /** The new screen is there. */
  applied: Promise<unknown>
  finished: Promise<unknown>
}

let running: Running | null = null

/**
 * Calls `next` once no screen change is animating any more: a running one is finished at once (it jumps to
 * its end), and `next` runs after its navigation has been applied, so it sees the current screen. Several
 * calls run in order.
 */
export function afterRunningTransition(next: () => void): void {
  if (!running) {
    next()
    return
  }
  running.skip()
  running.applied.catch(() => {}).finally(next)
}

/** Calls `next` once the screen change animating now (if any) has finished, without hurrying it. */
export function whenTransitionEnds(next: () => void): void {
  if (!running) {
    next()
    return
  }
  running.finished.catch(() => {}).finally(next)
}

/** Whether a screen change is animating: the map keeps its picture meanwhile (maps/liveMap.ts). */
export function transitionStarted(): number | null {
  return running ? startedAt : null
}
let startedAt = 0

/** The middle of `app`'s icon on `origin`'s screen, and its width (px of the page); `null` where it doesn't show. */
function iconAt(app: AppId, origin: LaunchOrigin): { x: number; y: number; width: number } | null {
  const icon = document.querySelector(
    origin === 'home' ? `.home-grid .app[data-app='${app}'] img` : `.sidebar [data-app='${app}'] img`,
  )
  const at = icon?.getBoundingClientRect()
  if (!at || at.width === 0 || at.right < 0 || at.left > window.innerWidth) return null
  return { x: at.left + at.width / 2, y: at.top + at.height / 2, width: at.width }
}

/** How an app's window goes to or from its icon: where it's scaled about, and how small (`transform-origin` and
 * `scale`). Never smaller than it can be told from a dot. */
export function windowAt(
  window: { left: number; top: number; width: number; height: number },
  icon: { x: number; y: number; width: number } | null,
  zoom: number,
): { origin: string; scale: number } {
  if (!icon || window.width <= 0) return { origin: '50% 50%', scale: 0.9 }
  return {
    origin: `${((icon.x - window.left) / zoom).toFixed(1)}px ${((icon.y - window.top) / zoom).toFixed(1)}px`,
    scale: Math.max(0.12, icon.width / window.width),
  }
}

/**
 * Runs `update` (a navigation) and animates the change. `update` must change the screen synchronously; the screen left
 * stays under (or, closing, over) the new one until the end (`whenTransitionEnds`: CabinApp's `Screens`). Start it from
 * `afterRunningTransition`, so it begins from the current screen.
 */
export function animateNavigation(launch: Launch | null, update: () => void): void {
  if (!ANIMATES) {
    update()
    return
  }
  running?.skip()

  const root = document.documentElement
  // The icon as it is before the change: opening from Home, Home may be gone after it.
  const from = launch?.direction === 'open' ? iconAt(launch.app, launch.origin) : null
  let animation: Animation | null = null
  let end = () => {}
  const finished = new Promise<void>((resolve) => (end = resolve))
  const transition: Running = {
    skip: () => (animation ? animation.finish() : end()),
    applied: Promise.resolve(),
    finished,
  }
  // Said to run before the change, for the screen left to stay.
  running = transition
  startedAt = performance.now()
  root.dataset.transition = transitionKind(launch)
  moving(true)
  finished.finally(() => {
    if (running !== transition) return
    running = null
    delete root.dataset.transition
    moving(false)
  })
  flushSync(update)

  const closing = launch?.direction === 'close'
  const target = document.querySelector<HTMLElement>(
    closing ? '.screen-slot.left-over > .screen' : '.screen-slot:not(.leaving) > .screen',
  )
  if (!target) {
    // Closed with nothing to keep of it (its page shows through the screen), or straight on (the map to itself).
    end()
    return
  }
  const box = target.getBoundingClientRect()
  const zoom = target.offsetWidth > 0 ? box.width / target.offsetWidth : 1
  const icon = closing && launch ? iconAt(launch.app, launch.origin) : from
  const { origin, scale } = windowAt(box, icon, zoom)
  target.style.transformOrigin = origin
  const small = { transform: `scale(${scale.toFixed(4)})`, opacity: 0 }
  const full = { transform: 'scale(1)', opacity: 1 }
  animation = !launch
    ? target.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out', fill: 'both' })
    : closing
      ? target.animate([full, { opacity: 1, offset: 0.35 }, small], { duration: CLOSE_MS, easing: CLOSE_EASE, fill: 'both' })
      : target.animate([small, { opacity: 1, offset: 0.3 }, full], { duration: OPEN_MS, easing: OPEN_EASE, fill: 'both' })
  animation.finished
    .catch(() => {})
    .finally(() => {
      end()
      // Closed, it's taken away as it is; opened, it's a screen as any.
      if (!closing) {
        animation?.cancel()
        target.style.transformOrigin = ''
      }
    })
}

/** Tells the host the screen moves: every frame of it goes to the game, however few do otherwise. */
function moving(on: boolean): void {
  if (isInHost()) postToHost({ type: 'moving', on })
}

/**
 * Runs `update` (a change of appearance) as one crossfade of the whole screen, the way iOS changes it: every
 * colour, the map and the wallpaper fade together, on Apple's curve (shell/transitions.css). A screen
 * change already animating keeps going, and the appearance just changes under it.
 */
export function animateAppearance(update: () => void): void {
  const root = document.documentElement
  if (!CROSSFADES || (running && root.dataset.transition !== 'appearance')) {
    update()
    return
  }
  running?.skip()

  root.dataset.transition = 'appearance'
  const pictures = document.startViewTransition(() => flushSync(update))
  const transition: Running = {
    skip: () => pictures.skipTransition(),
    applied: pictures.updateCallbackDone,
    finished: pictures.finished,
  }
  running = transition
  startedAt = performance.now()
  transition.finished.finally(() => {
    if (running !== transition) return
    running = null
    delete root.dataset.transition
  })
}
