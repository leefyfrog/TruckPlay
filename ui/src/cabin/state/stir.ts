import { create } from 'zustand'

/** Whether the screen rests (rest.ts), the interaction key is held (the host's word), and when something last
 * happened (page clock, ms); and whether nobody can see it (the host's: the player in another window, say). */
export const useRest = create<{ calm: boolean; using: boolean; at: number; unseen: boolean }>()(() => ({
  calm: false,
  using: false,
  at: 0,
  unseen: false,
}))

/** Nobody can see the screen: nothing's to be worked out for it alone. */
export const unseen = () => useRest.getState().unseen

/** The host's word whether anybody can see it: as it is now, seen again. */
export function setSeen(seen: boolean): void {
  if (unseen() === !seen) return
  useRest.setState({ unseen: !seen })
  if (seen) tick()
}

/** Something happens on the screen, or is about to: awake, for a while at least. */
export function stir(): void {
  useRest.setState({ calm: false, at: performance.now() })
}

/** How often what runs on by the clock (a song's place) is worked out again, ms. */
const TICK_MS = 250
const ticking = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined

/** Calls `listener` four times a second; while the screen rests, with each of its pictures ([`tick`]) and no other time, so
 * that all there is to change shares them. Returns the function that stops it. */
export function onTick(listener: () => void): () => void {
  ticking.add(listener)
  timer ??= setInterval(() => {
    if (!useRest.getState().calm && !unseen()) tick()
  }, TICK_MS)
  return () => {
    ticking.delete(listener)
    if (ticking.size > 0) return
    clearInterval(timer)
    timer = undefined
  }
}

export function tick(): void {
  for (const listener of [...ticking]) listener()
}
