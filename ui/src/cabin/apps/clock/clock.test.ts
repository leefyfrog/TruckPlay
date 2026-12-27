import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  vi.stubGlobal('window', {})
  vi.stubGlobal('location', { search: '' })
})
import {
  crossed,
  lapOrReset,
  leftOf,
  minutesInWords,
  MOST_TIMERS,
  ranFor,
  startTimer,
  toggleStopwatch,
  toggleTimer,
  useClock,
} from './clock'
import { speedShare } from '../loudness'
import { convert, CLEARED, figures, pressKey } from '../tools/tools'

beforeEach(() => useClock.setState({ timers: [], stopwatch: { startedAt: null, ran: 0, laps: [] } }))

describe('timers', () => {
  it('run, pause and go on', () => {
    startTimer(5, 1000)
    const { id } = useClock.getState().timers[0]
    toggleTimer(id, 61_000)
    expect(leftOf(useClock.getState().timers[0], 999_999)).toBe(240_000)
    toggleTimer(id, 500_000)
    expect(leftOf(useClock.getState().timers[0], 501_000)).toBe(239_000)
  })
  it('are only so many', () => {
    for (let i = 0; i < MOST_TIMERS; i++) expect(startTimer(1)).toBe(true)
    expect(startTimer(1)).toBe(false)
  })
  it('are said as they are', () =>
    expect([1, 5, 60, 120].map(minutesInWords)).toEqual(['1 minute', '5 minutes', '1 hour', '2 hours']))
})

it('a stopwatch stops, goes on and keeps its laps', () => {
  toggleStopwatch(0)
  lapOrReset(3000)
  toggleStopwatch(5000)
  toggleStopwatch(9000)
  expect(ranFor(useClock.getState().stopwatch, 10_000)).toBe(6000)
  expect(useClock.getState().stopwatch.laps).toEqual([3000])
  toggleStopwatch(10_000)
  lapOrReset()
  expect(useClock.getState().stopwatch.ran).toBe(0)
})

it('an alarm rings as its time goes by, past midnight and after a sleep too', () => {
  expect(crossed(420, 419, 420)).toBe(true)
  expect(crossed(420, 420, 421)).toBe(false)
  expect(crossed(0, 1439, 1440)).toBe(true)
  expect(crossed(420, 1300, 1440 + 500)).toBe(true)
  expect(crossed(420, 500, 499)).toBe(false)
})

it('the music is louder at speed, a little', () => {
  expect(speedShare(0)).toBe(1)
  expect(speedShare(25)).toBeCloseTo(1.3)
  expect(speedShare(100)).toBeCloseTo(1.3)
})

describe('the calculator', () => {
  const type = (keys: string) => [...keys].reduce(pressKey, CLEARED).shown
  it('works', () => {
    expect(type('12+3=')).toBe('15')
    expect(type('2+3×4=')).toBe('20')
    expect(type('.1+.2=')).toBe('0.3')
    expect(type('9÷0=')).toBe('Error')
    expect(type('9÷0=7')).toBe('7')
    expect(type('5+×3=')).toBe('15')
    expect(type('007')).toBe('7')
    expect(type('50%')).toBe('0.5')
    expect(type('8−10=')).toBe('-2')
  })
  it('converts both ways', () => {
    expect(figures(Number(convert(100, 0, false).toFixed(2)))).toBe('62.14')
    expect(convert(212, 5, true)).toBeCloseTo(100)
  })
})
