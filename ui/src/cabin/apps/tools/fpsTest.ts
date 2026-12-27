import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { postToHost } from '../../../shared/host'
import type { Graphics } from '../../../shared/performance'
import { notify } from '../../state/notice'
import { useCabin, useLive } from '../../state/store'
import { doneShare, levelName, type Result, resultOf, resultWords, type Running, second, START } from './fpsMeasure'

/** The results kept, newest first, and the most of them. */
const KEPT = 6
export const useFpsResults = create<{ results: Result[] }>()(
  persist(() => ({ results: [] as Result[] }), {
    name: 'truckplay.fpsTests',
    merge: (stored, current) => {
      const results = (stored as { results?: unknown } | undefined)?.results
      const whole = (each: Partial<Result> | null) =>
        [each?.shown, each?.resting, each?.shownLeast, each?.restingLeast, each?.at].every(Number.isFinite)
      return { ...current, results: Array.isArray(results) ? results.filter(whole).slice(0, KEPT) : [] }
    },
  }),
)

export const useFpsTest = create<{ running: Running | null }>()(() => ({ running: null }))

/** Begins the test, with the map up: what's measured is the map being drawn. */
export function startFpsTest(): void {
  postToHost({ type: 'gameRate', on: true })
  useFpsTest.setState({ running: START })
  useCabin.getState().navigate({ type: 'openApp', app: 'maps' })
}

export function stopFpsTest(): void {
  clearTimeout(silence)
  postToHost({ type: 'gameRate', on: false })
  useFpsTest.setState({ running: null })
  useLive.setState({ resting: false })
}

/** One of the levels, chosen here: shown at once, and kept by the host. */
export function chooseLevel({ light, fps, mapSharpness }: Graphics): void {
  useCabin.setState({ light, fps, mapSharpness })
  postToHost({ type: 'performance', light, fps, mapSharpness })
}

/** No word from the game for this long (paused, or gone), ms: the screen isn't left black for it. */
const SILENT_MS = 3000
let silence: ReturnType<typeof setTimeout> | undefined

function wait(): void {
  const { running } = useFpsTest.getState()
  if (running) useFpsTest.setState({ running: { ...running, settled: 0, held: true } })
  useLive.setState({ resting: false })
}

/** The game's frames in the last second, as the host says them while the test runs. */
export function receiveGameRate(rate: number): void {
  const { running } = useFpsTest.getState()
  if (!running) return
  clearTimeout(silence)
  silence = setTimeout(wait, SILENT_MS)
  const next = second(running, rate, useLive.getState().telemetry?.speed ?? 0)
  if (doneShare(next) < 1) {
    useFpsTest.setState({ running: next })
    // Not left black at a red light.
    const resting = next.turns.at(-1)!.resting && !next.held
    if (useLive.getState().resting !== resting) useLive.setState({ resting })
    return
  }
  const { light, fps, mapSharpness } = useCabin.getState()
  const result = { ...resultOf(next.turns, Date.now()), graphics: { light, fps, mapSharpness } }
  stopFpsTest()
  useFpsResults.setState(({ results }) => ({ results: [result, ...results].slice(0, KEPT) }))
  const line = `${resultWords(result)} Worst second ${Math.round(result.shownLeast)} and ${Math.round(result.restingLeast)}.`
  postToHost({ type: 'guidance', line: `FPS test (${levelName(result.graphics)}): ${line}` })
  notify(resultWords(result))
}
