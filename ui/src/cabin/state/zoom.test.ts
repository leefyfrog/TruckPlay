import { describe, expect, it } from 'vitest'
import { CURSOR_SIZES, nextStep, toStep, zoomed, zoomedScale, ZOOMS } from './zoom'

describe('the screen zoom', () => {
  it('takes only sizes there are', () => {
    expect(toStep(ZOOMS, 145)).toBe(145)
    expect(toStep(ZOOMS, 1000)).toBe(160)
    expect(toStep(ZOOMS, 0)).toBe(80)
    expect(toStep(ZOOMS, undefined)).toBe(100)
    expect(toStep(CURSOR_SIZES, Number.NaN)).toBe(100)
  })

  it('goes a step at a time, and stops at the ends', () => {
    expect(nextStep(ZOOMS, 100, 1)).toBe(110)
    expect(nextStep(ZOOMS, 100, -1)).toBe(90)
    expect(nextStep(ZOOMS, 160, 1)).toBeNull()
    expect(nextStep(ZOOMS, 80, -1)).toBeNull()
  })

  it("scales each screen's own size, as far as its layout goes", () => {
    // The Smart Dash: every step as chosen.
    for (const zoom of ZOOMS) expect(zoomedScale(0.9, zoom, 784)).toBeCloseTo((0.9 * zoom) / 100)
    // The DAF's, shorter: never into the small screens' layout, whose parts are smaller.
    expect(720 / zoomedScale(1, 160, 720)).toBeGreaterThan(520)
    // The 7" Scania's is laid out small already.
    expect(zoomedScale(1.7, 160, 793)).toBe(1.85)
    expect(zoomedScale(1.7, 80, 793)).toBeCloseTo(1.36)
    expect(zoomedScale(1.7, 100, 793)).toBe(1.7)
  })

  it('leaves out a sidebar app where three no longer fit, and changes nothing else', () => {
    const dash = { name: 'Scania Smart Dash', oemStrip: null, scale: 0.9, rim: '#0d0f13' }
    expect(zoomed(dash, 100, 784)).toEqual(dash)
    expect(zoomed(dash, 120, 784).recents).toBeUndefined()
    expect(zoomed(dash, 160, 784)).toMatchObject({ recents: 2, rim: '#0d0f13' })
    // Laid out small already, with its own sidebar.
    expect(zoomed({ ...dash, scale: 1.7 }, 120, 793).recents).toBeUndefined()
  })
})
