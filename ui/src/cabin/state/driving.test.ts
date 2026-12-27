import { expect, it, vi } from 'vitest'
import { PARKED_ONLY, shutAt } from './driving'

vi.hoisted(() => {
  vi.stubGlobal('window', {})
  vi.stubGlobal('location', { search: '' })
})

const mph = (speed: number) => speed * 0.44704

it('shuts above 9 mph and opens again under 5', () => {
  expect(shutAt(mph(4), false)).toBe(false)
  expect(shutAt(mph(8.9), false)).toBe(false)
  expect(shutAt(mph(9.1), false)).toBe(true)
  expect(shutAt(mph(7), true)).toBe(true)
  expect(shutAt(mph(4.9), true)).toBe(false)
  // Reversing counts too.
  expect(shutAt(mph(-12), false)).toBe(true)
})

it('leaves what the driving needs', () => {
  for (const app of ['maps', 'radio', 'truck', 'weather'] as const) expect(PARKED_ONLY.has(app)).toBe(false)
  for (const app of ['settings', 'games', 'clock'] as const) expect(PARKED_ONLY.has(app)).toBe(true)
})
