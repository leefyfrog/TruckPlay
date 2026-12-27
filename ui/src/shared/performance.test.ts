import { describe, expect, it } from 'vitest'
import { LEVELS, levelOf, nextLevel } from './performance'

describe('performance levels', () => {
  it('knows each level by its settings, and a mix of the player’s own as none', () => {
    LEVELS.forEach((level, i) => expect(levelOf(level)).toBe(i))
    expect(levelOf({ light: true, fps: 60, mapSharpness: 80 })).toBe(-1)
  })

  it('goes one level at a time, and no further than the ends', () => {
    expect(nextLevel(LEVELS[1], -1)?.name).toBe('Lightest')
    expect(nextLevel(LEVELS[1], 1)?.name).toBe('Smooth')
    expect(nextLevel(LEVELS[0], -1)).toBeNull()
    expect(nextLevel(LEVELS[4], 1)).toBeNull()
  })

  it('takes a mix for its Light mode’s level', () => {
    expect(nextLevel({ light: true, fps: 60, mapSharpness: 100 }, -1)?.name).toBe('Lightest')
    expect(nextLevel({ light: false, fps: 30, mapSharpness: null }, -1)?.name).toBe('Smooth')
  })
})
