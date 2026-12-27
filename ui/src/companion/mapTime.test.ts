import { describe, expect, it } from 'vitest'
import { type Sample, sampled, timeLeft, timeWords } from './mapTime'

const run = (steps: [number, number][]) => steps.reduce<Sample[]>((all, [at, shown]) => sampled(all, at, shown), [])

describe('the time a map still takes', () => {
  it('says nothing from the first seconds', () => {
    expect(timeLeft([])).toBeNull()
    expect(timeLeft(run([[0, 0]]))).toBeNull()
    expect(timeLeft(run([[0, 0], [5000, 0.1]]))).toBeNull()
    expect(timeLeft(run([[0, 0], [60_000, 0.01]]))).toBeNull()
  })

  it('goes by the pace of the last while, not of the whole build', () => {
    // A quick start, then a tenth in a hundred seconds.
    const samples = run([[0, 0], [10_000, 0.4], [60_000, 0.45], [110_000, 0.5]])
    expect(samples[0].at).toBe(10_000)
    expect(timeLeft(samples)).toBeCloseTo((0.5 / 0.1) * 100_000)
  })

  it('begins again with another round, not for the bar settling', () => {
    expect(run([[0, 0.8], [1000, 0.1]])).toEqual([{ at: 1000, shown: 0.1 }])
    expect(run([[0, 0.8], [1000, 0.79]])).toHaveLength(2)
  })

  it('is said in minutes, then in tens of seconds', () => {
    expect(timeWords('en-GB', 200_000)).toMatch(/^≈ 4\smins?$/)
    expect(timeWords('en-GB', 34_000)).toMatch(/^≈ 40\ssecs?$/)
    expect(timeWords('en-GB', 0)).toMatch(/^≈ 10\ssecs?$/)
  })
})
