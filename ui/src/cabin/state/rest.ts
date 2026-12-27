import { isInHost, postToHost } from '../../shared/host'
import { useFpsTest } from '../apps/tools/fpsTest'
import { usePageHole } from '../apps/safari/hole'
import { useYouTube } from '../apps/youtube/youtube'
import { useYouTubeMusic } from '../apps/youtubeMusic/youtubeMusic'
import { useAssistant } from '../assistant/assistant'
import { calmOf, FRAME_MS, MOVING } from './calm'
import { useNotice } from './notice'
import { useCabin, useLive } from './store'
import { stir, tick, useRest } from './stir'

/** Apps that move by themselves, or that a player only opens to play with. */
const LIVELY = ['games', 'clock', 'safari']

/** Whether something on the screen moves, or is about to be used. */
function busy(): boolean {
  const { power, navigation } = useCabin.getState()
  const { watched, telemetry, nearby } = useLive.getState()
  if (useRest.getState().using || power.phase !== 'on' || useFpsTest.getState().running) return true
  // Nobody can see it: nothing to draw smoothly for.
  if (!watched) return false
  if (useNotice.getState().notices.length > 0 || useAssistant.getState().shown) return true
  // A video, or a website, through the page.
  if (useYouTube.getState().open || useYouTube.getState().hole) return true
  if (useYouTubeMusic.getState().hole || usePageHole.getState().hole) return true
  const { route } = navigation
  if (route.kind === 'app' && LIVELY.includes(route.app)) return true
  if (document.querySelector('.lyrics')) return true
  const map = document.querySelector('.road-map') !== null
  if (map && (nearby?.players.length ?? 0) > 0) return true
  const moving = Math.abs(telemetry?.speed ?? 0) > MOVING
  return moving && (map || (route.kind === 'app' && route.app === 'truck'))
}

/** The animations that never end (the bars beside the song playing), held still between two of the resting screen's
 * pictures. */
const held = new Set<Animation>()

function stepEndless(): void {
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().iterations !== Infinity) continue
    // Held by the page itself already (the screen out of sight): left to it.
    if (!held.has(animation) && animation.playState !== 'running') continue
    held.add(animation)
    animation.pause()
    if (typeof animation.currentTime === 'number') animation.currentTime += FRAME_MS
  }
}

function letGo(): void {
  for (const animation of held) {
    if (animation.playState === 'paused') animation.play()
  }
  held.clear()
}

/**
 * Lets the screen rest while nothing happens on it (owner 2026-12-25: 2 frames a second then, and all of them again as
 * the key is pressed): after [`REST_AFTER_MS`] with nothing used and nothing moving, endless animations and the map's loop
 * go on twice a second, and the host is told, to send, look and tell less. Anything at all wakes it at once. Returns the
 * function that stops it.
 */
export function followRest(): () => void {
  const rest = (calm: boolean) => {
    if (useRest.getState().calm !== calm) useRest.setState({ calm })
  }
  const look = () => {
    const now = performance.now()
    const lively = busy()
    if (lively) stir()
    rest(calmOf({ on: useCabin.getState().rest, busy: lively, since: now - useRest.getState().at }))
    if (!useRest.getState().calm || !useLive.getState().watched) return
    stepEndless()
    tick()
  }
  const timer = setInterval(look, FRAME_MS)
  const wake = () => {
    if (useRest.getState().calm && busy()) stir()
  }
  const input = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const
  for (const type of input) window.addEventListener(type, stir, { capture: true, passive: true })
  const stops = [
    useRest.subscribe(({ calm }, before) => {
      if (calm === before.calm) return
      if (!calm) letGo()
      if (isInHost()) postToHost({ type: 'calm', on: calm })
    }),
    // Where it is, how it looks, its power: whatever changes there was asked for.
    useCabin.subscribe(stir),
    useLive.subscribe((state, before) => {
      if (state.keybind !== before.keybind || state.watched !== before.watched) stir()
      else wake()
    }),
    useNotice.subscribe(wake),
    useAssistant.subscribe(wake),
    useYouTube.subscribe(wake),
    usePageHole.subscribe(wake),
  ]
  return () => {
    clearInterval(timer)
    for (const type of input) window.removeEventListener(type, stir, { capture: true })
    rest(false)
    for (const stop of stops) stop()
  }
}
