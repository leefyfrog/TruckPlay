import { describe, expect, it } from 'vitest'
import { LEVELS } from '../../../shared/performance'
import {
  advice,
  COUNTED,
  doneShare,
  resultOf,
  resultWords,
  ROUNDS,
  type Running,
  second,
  SETTLING,
  START,
} from './fpsMeasure'

/** The test driven through, `rate` frames each second. */
function drive(rate: (resting: boolean, n: number) => number): { running: Running; seconds: number } {
  let running = START
  let n = 0
  while (doneShare(running) < 1 && n < 1000) running = second(running, rate(running.turns.at(-1)!.resting, n++), 20)
  return { running, seconds: n }
}

describe('the FPS test', () => {
  it('goes by turns, each settled first', () => {
    const { running, seconds } = drive(() => 60)
    expect(running.turns).toHaveLength(ROUNDS * 2)
    expect(running.turns.map((turn) => turn.resting).slice(0, 4)).toEqual([false, true, false, true])
    expect(running.turns.every((turn) => turn.seconds.length === COUNTED)).toBe(true)
    expect(seconds).toBe(ROUNDS * 2 * (COUNTED + SETTLING))
  })

  it('finds what it costs through the ups and downs of a drive', () => {
    const { running } = drive((resting, n) => (resting ? 58 : 52) + Math.sin(n / 9) * 2)
    const result = resultOf(running.turns, 0)
    expect(result.sure).toBe(true)
    expect(result.resting - result.shown).toBeGreaterThan(4)
    expect(resultWords(result)).toMatch(/^TruckPlay costs about \d FPS/)
  })

  it("doesn't take the drive's own changes for its cost", () => {
    const same = resultOf(drive(() => 60).running.turns, 0)
    expect(same.sure).toBe(false)
    expect(resultWords(same)).toBe('TruckPlay makes no clear difference: 60 FPS with it, 60 without.')
    const wild = [55, 40, 62, 44, 58, 61, 41, 57, 45, 60]
    const turns = wild.map((rate, i) => ({ resting: i % 2 === 1, seconds: [rate, rate] }))
    expect(resultOf(turns, 0).sure).toBe(false)
  })

  it('waits while the truck stands, and settles again after', () => {
    let running = second(START, 60, 0)
    expect(running).toBe(START)
    for (let i = 0; i < SETTLING + 2; i++) running = second(running, 60, 20)
    expect(running.turns[0].seconds).toHaveLength(2)
    running = second(running, 90, 1)
    expect(running.held).toBe(true)
    running = second(running, 90, 20)
    expect(running.turns[0].seconds).toEqual([60, 60])
  })
})

describe('what to try after the test', () => {
  const result = (shown: number, resting: number, sure: boolean, level = 1) => ({
    shown,
    resting,
    shownLeast: shown,
    restingLeast: resting,
    sure,
    at: 0,
    graphics: LEVELS[level],
  })

  it('offers a lighter level where TruckPlay costs a twentieth or more', () => {
    expect(advice(result(50, 58, true), LEVELS[1])).toMatchObject({ lighter: true, level: { name: 'Lightest' } })
    expect(advice(result(50, 58, true, 0), LEVELS[0])).toBeNull()
  })

  it('offers a better looking one only with frames to spare', () => {
    expect(advice(result(60, 60, false), LEVELS[1])).toMatchObject({ lighter: false, level: { name: 'Smooth' } })
    expect(advice(result(34, 34, false), LEVELS[1])).toBeNull()
    expect(advice(result(58, 60, true), LEVELS[1])).toBeNull()
  })

  it('says nothing once the settings changed, or of a result from before it kept them', () => {
    expect(advice(result(50, 58, true), LEVELS[3])).toBeNull()
    expect(advice({ ...result(50, 58, true), graphics: undefined }, LEVELS[1])).toBeNull()
  })
})
