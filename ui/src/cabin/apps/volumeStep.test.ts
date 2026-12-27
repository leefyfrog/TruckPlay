import { expect, it } from 'vitest'
import { stepped } from './keybinds'


it('turns by the step given', () => {
  expect(stepped(0.5, 1, 0.1)).toBeCloseTo(0.6)
  expect(stepped(0.5, -1, 0.01)).toBeCloseTo(0.49)
  expect(stepped(0.95, 1, 0.1)).toBe(1)
  expect(stepped(0.01, -1, 0.02)).toBe(0)
})
