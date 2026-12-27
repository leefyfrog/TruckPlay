import { describe, expect, it } from 'vitest'
import { FOLLOW_DELAY_MS, smoothTruck, truckAt, type TruckSample } from './camera'

/** The host's reports of a truck going north at `speed`, the game at `fps`: each has the last frame's place, and comes a
 * little late now and then. */
function reports(speed: (ms: number) => number, fps: number, until: number): TruckSample[] {
  const place = (ms: number) => {
    let z = 0
    for (let at = 0; at < ms; at++) z -= speed(at) / 1000
    return z
  }
  const all: TruckSample[] = []
  for (let k = 0; k * 50 < until; k++) {
    const frame = Math.floor(k * 50 / (1000 / fps)) * (1000 / fps)
    const late = [0, 6, 1, 14, 3, 9, 0, 11][k % 8]
    all.push({ time: k * 50 + late, x: 0, y: 0, z: place(frame), heading: 0, speed: speed(frame) })
  }
  return all
}

/** The truck's steps from one shown picture to the next, once it has settled. */
function steps(show: (now: number, kept: TruckSample[]) => TruckSample | null, all: TruckSample[], until: number) {
  const out: number[] = []
  let last: number | null = null
  for (let now = 100; now < until; now += 1000 / 30) {
    const kept = all.filter((sample) => sample.time <= now).slice(-8)
    const z = show(now, kept)?.z ?? 0
    if (last !== null && now > 2500) out.push(last - z)
    last = z
  }
  return out
}

const spread = (values: number[]) => (Math.max(...values) - Math.min(...values)) / (values.reduce((a, b) => a + b, 0) / values.length)

describe('the truck shown', () => {
  it('goes evenly though the reports don’t', () => {
    const all = reports(() => 25, 33, 6000)
    const smooth = smoothTruck()
    const [before, now] = [
      steps((at, kept) => truckAt(kept, at - FOLLOW_DELAY_MS), all, 6000),
      steps((at, kept) => smooth(kept, at), all, 6000),
    ]
    expect(spread(before)).toBeGreaterThan(0.4)
    expect(spread(now)).toBeLessThan(0.12)
  })

  it('is where the game has it, braking too', () => {
    const speed = (ms: number) => Math.max(0, 25 - Math.max(0, ms - 3000) * 0.007)
    const all = reports(speed, 40, 8000)
    const smooth = smoothTruck()
    let worst = 0
    for (let now = 100; now < 8000; now += 1000 / 30) {
      const kept = all.filter((sample) => sample.time <= now).slice(-8)
      const [shown, told] = [smooth(kept, now), truckAt(kept, now - FOLLOW_DELAY_MS)]
      if (shown && told && now > 1500) worst = Math.max(worst, Math.abs(shown.z - told.z))
    }
    expect(worst).toBeLessThan(0.9)
  })

  it('stands exactly where the truck does, and goes straight to where it is put', () => {
    const smooth = smoothTruck()
    const moving = reports(() => 20, 60, 2000)
    for (let now = 100; now < 2000; now += 33) smooth(moving.filter(({ time }) => time <= now).slice(-8), now)
    // The game paused: the speed as it was, nothing more told.
    const last = moving[moving.length - 1]
    let shown = null
    for (let now = 2000; now < 6000; now += 33) shown = smooth(moving.slice(-8), now)
    expect(shown?.z).toBe(last.z)
    const put = { ...last, time: 6000, x: 5000, speed: 0 }
    expect(smooth([...moving.slice(-7), put], 6090)?.x).toBe(5000)
  })

  it('turns the short way round', () => {
    const smooth = smoothTruck()
    const at = (time: number, heading: number): TruckSample => ({ time, x: 0, y: 0, z: 0, heading, speed: 0 })
    smooth([at(0, 0.98)], 100)
    const heading = smooth([at(0, 0.98), at(150, 0.02)], 250)?.heading ?? 0.5
    expect(heading > 0.98 || heading < 0.02).toBe(true)
  })
})
