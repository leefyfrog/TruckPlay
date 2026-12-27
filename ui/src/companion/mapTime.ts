import { useEffect, useState } from 'react'

/**
 * How long the maps being prepared still take, about: from how fast the bar went over the last while. Kept outside the
 * page, so coming back to it finds the time again at once.
 */

/** The pace is taken over at most this long, ms: the build's steps aren't all as quick as their share of the bar. */
const OVER_MS = 90_000
/** Nothing's said before this long and this much of the bar, ms: a guess from the first seconds is a wild one. */
const LEAST_MS = 8_000
const LEAST_SHARE = 0.015

export interface Sample {
  at: number
  shown: number
}

/** `samples` with the bar at `shown` now; begun again when the bar went back (another round). */
export function sampled(samples: Sample[], at: number, shown: number): Sample[] {
  const last = samples.at(-1)
  if (last && shown < last.shown - 0.02) return [{ at, shown }]
  // The one just past the window stays: the pace is taken from there.
  const from = samples.findLastIndex((sample) => at - sample.at >= OVER_MS)
  return [...samples.slice(Math.max(from, 0)), { at, shown }]
}

/** How long is left, ms; `null` while it can't be said. */
export function timeLeft(samples: Sample[]): number | null {
  const [first, last] = [samples[0], samples.at(-1)]
  if (!first || !last) return null
  const [took, went] = [last.at - first.at, last.shown - first.shown]
  if (took < LEAST_MS || went < LEAST_SHARE) return null
  return ((1 - last.shown) / went) * took
}

/** `ms` as said: whole minutes, or tens of seconds under a minute and a half, in the player's language. */
export function timeWords(locale: string, ms: number): string {
  const seconds = Math.max(Math.ceil(ms / 10_000) * 10, 10)
  const [amount, unit] = seconds > 90 ? [Math.ceil(ms / 60_000), 'minute'] : [seconds, 'second']
  return `≈ ${new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(amount)}`
}

let samples: Sample[] = []

/** The time left with the bar at `shown`, looked at each second; `null` when nothing's being made. */
export function useTimeLeft(shown: number, making: boolean): number | null {
  const [left, setLeft] = useState<number | null>(null)
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (!making) return
    const timer = window.setInterval(() => setNow((n) => n + 1), 1000)
    return () => window.clearInterval(timer)
  }, [making])
  useEffect(() => {
    if (!making) {
      samples = []
      setLeft(null)
      return
    }
    samples = sampled(samples, performance.now(), shown)
    const next = timeLeft(samples)
    // Eased, so it counts down rather than jumping about.
    setLeft((before) => (next === null || before === null ? next : before + (next - before) * 0.2))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once a second, at wherever the bar is then
  }, [now, making])
  return left
}
