import { describe, expect, it, vi } from 'vitest'
import { calmOf, REST_AFTER_MS } from './calm'
import { onTick, stir, tick, useRest } from './stir'

describe('the resting screen', () => {
  it('rests only after a while with nothing going on, and only if it may', () => {
    expect(calmOf({ on: true, busy: false, since: REST_AFTER_MS })).toBe(true)
    expect(calmOf({ on: true, busy: false, since: REST_AFTER_MS - 1 })).toBe(false)
    expect(calmOf({ on: true, busy: true, since: 60_000 })).toBe(false)
    expect(calmOf({ on: false, busy: false, since: 60_000 })).toBe(false)
  })

  it('wakes at once', () => {
    useRest.setState({ calm: true, at: 0 })
    const heard: boolean[] = []
    const stop = useRest.subscribe(({ calm }) => heard.push(calm))
    stir()
    stop()
    expect(heard).toEqual([false])
    expect(useRest.getState().at).toBeGreaterThan(0)
  })

  it('has its clocks go on with its own pictures alone', () => {
    vi.useFakeTimers()
    const heard = vi.fn()
    const stop = onTick(heard)
    vi.advanceTimersByTime(1000)
    expect(heard).toHaveBeenCalledTimes(4)
    useRest.setState({ calm: true })
    vi.advanceTimersByTime(1000)
    expect(heard).toHaveBeenCalledTimes(4)
    tick()
    expect(heard).toHaveBeenCalledTimes(5)
    stop()
    useRest.setState({ calm: false })
    vi.advanceTimersByTime(1000)
    expect(heard).toHaveBeenCalledTimes(5)
    vi.useRealTimers()
  })
})
