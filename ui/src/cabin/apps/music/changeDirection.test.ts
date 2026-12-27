import { describe, expect, it } from 'vitest'
import { changeDirection, pressedBack } from './track'

describe('which way a new track slides', () => {
  it('goes back after Previous, for a while, and on after Next', () => {
    expect(changeDirection(0)).toBe('forward')
    pressedBack(true, 1000)
    expect(changeDirection(3000)).toBe('backward')
    expect(changeDirection(9000)).toBe('forward')
    pressedBack(true, 10_000)
    pressedBack(false, 10_100)
    expect(changeDirection(10_200)).toBe('forward')
  })
})
