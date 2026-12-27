import { describe, expect, it } from 'vitest'
import { CONNECTING_MS, INITIAL_POWER, nextPhaseAt, power, type PowerState, SPLASH_MS } from './power'

function run(events: Parameters<typeof power>[1][], start: PowerState = INITIAL_POWER): PowerState {
  return events.reduce(power, start)
}

describe('power', () => {
  it('only reconnects when first seen with the electrics already on', () => {
    const state = run([{ type: 'electrics', on: true, at: 100 }])
    expect(state).toEqual({ phase: 'connecting', since: 100, observed: true })
  })

  it('boots with the brand splash when the electrics come on', () => {
    const state = run([
      { type: 'electrics', on: false, at: 0 },
      { type: 'electrics', on: true, at: 1000 },
    ])
    expect(state).toEqual({ phase: 'splash', since: 1000, observed: true })
  })

  it('boots without the brand splash on a screen that is not the truck’s own (the tablet)', () => {
    const state = run([
      { type: 'electrics', on: false, at: 0 },
      { type: 'electrics', on: true, at: 1000, truckScreen: false },
    ])
    expect(state).toMatchObject({ phase: 'connecting', since: 1000, observed: true })
  })

  it('advances splash → connecting → on with time', () => {
    const splash = run([
      { type: 'electrics', on: false, at: 0 },
      { type: 'electrics', on: true, at: 1000 },
    ])
    expect(power(splash, { type: 'tick', at: 1000 + SPLASH_MS - 1 }).phase).toBe('splash')
    const connecting = power(splash, { type: 'tick', at: 1000 + SPLASH_MS })
    expect(connecting).toMatchObject({ phase: 'connecting', since: 1000 + SPLASH_MS })
    expect(power(connecting, { type: 'tick', at: 1000 + SPLASH_MS + CONNECTING_MS }).phase).toBe('on')
  })

  it('turns off from any phase when the electrics go off', () => {
    for (const phase of ['splash', 'connecting', 'on'] as const) {
      const state = power({ phase, since: 0, observed: true }, { type: 'electrics', on: false, at: 50 })
      expect(state).toEqual({ phase: 'off', since: 50, observed: true })
    }
  })

  it('ignores repeated electrics events', () => {
    const on: PowerState = { phase: 'on', since: 10, observed: true }
    expect(power(on, { type: 'electrics', on: true, at: 99 })).toBe(on)
    const off: PowerState = { phase: 'off', since: 10, observed: true }
    expect(power(off, { type: 'electrics', on: false, at: 99 })).toBe(off)
  })

  it('does not advance while off or on', () => {
    const off: PowerState = { phase: 'off', since: 0, observed: true }
    expect(power(off, { type: 'tick', at: 1e9 })).toBe(off)
    const on: PowerState = { phase: 'on', since: 0, observed: true }
    expect(power(on, { type: 'tick', at: 1e9 })).toBe(on)
  })
})

describe('nextPhaseAt', () => {
  it('is when splash and connecting end, and null otherwise', () => {
    expect(nextPhaseAt({ phase: 'splash', since: 400, observed: true })).toBe(400 + SPLASH_MS)
    expect(nextPhaseAt({ phase: 'connecting', since: 400, observed: true })).toBe(400 + CONNECTING_MS)
    expect(nextPhaseAt({ phase: 'on', since: 0, observed: true })).toBeNull()
    expect(nextPhaseAt(INITIAL_POWER)).toBeNull()
  })

  it('advances on a tick for the moment it names, whatever the fractions of the clock', () => {
    // performance.now() times have fractions; a tick sent for the due moment must never fall short of it.
    for (const since of [0.1, 1000.3, 123456.789, 98765.4321]) {
      const splash: PowerState = { phase: 'splash', since, observed: true }
      const connecting = power(splash, { type: 'tick', at: nextPhaseAt(splash) ?? 0 })
      expect(connecting.phase).toBe('connecting')
      expect(power(connecting, { type: 'tick', at: nextPhaseAt(connecting) ?? 0 }).phase).toBe('on')
    }
  })
})

it("shows the truck's brand after all as its own screen is told of, after a truck with the tablet", () => {
  const off = { phase: 'off', since: 0, observed: true } as const
  const on = power(off, { type: 'electrics', on: true, at: 1000, truckScreen: false })
  expect(on.phase).toBe('connecting')
  expect(power(on, { type: 'ownScreen', at: 1300 })).toMatchObject({ phase: 'splash', since: 1300 })
  // Too late, or a truck whose screen came on mid-drive: as it is.
  expect(power(on, { type: 'ownScreen', at: 3000 }).phase).toBe('connecting')
  const first = power({ ...off, observed: false }, { type: 'electrics', on: true, at: 0 })
  expect(power(first, { type: 'ownScreen', at: 100 }).phase).toBe('connecting')
})
