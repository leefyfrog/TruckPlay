import { describe, expect, it } from 'vitest'
import { createPuck, puckTransform } from './puck'

/** A map that shows places where they are, `pan` px aside, and an element counting its style's changes. */
function scene() {
  const listeners: (() => void)[] = []
  const view = { pan: 0, bearing: 0, moving: false }
  const styles: string[] = []
  const style = {}
  Object.defineProperty(style, 'transform', { set: (value: string) => styles.push(value) })
  const element = { isConnected: false, style } as unknown as HTMLElement
  const map = {
    project: ([x, y]: [number, number]) => ({ x: x - view.pan, y }),
    getBearing: () => view.bearing,
    getCanvasContainer: () => ({ appendChild: () => Object.assign(element, { isConnected: true }) }),
    on: (_: string, listener: () => void) => listeners.push(listener),
  }
  const puck = createPuck(map as unknown as Parameters<typeof createPuck>[0], element, () => view.moving)
  return { puck, view, styles, element, move: () => listeners.forEach((listener) => listener()) }
}

describe('the truck on the map', () => {
  it('is placed by its middle, turned the short way round', () => {
    expect(puckTransform(100.04, 50, -90)).toBe('translate(-50%, -50%) translate(100px, 50px) rotate(270deg)')
    expect(puckTransform(0, -0.01, 359.99)).toBe('translate(-50%, -50%) translate(0px, 0px) rotate(0deg)')
  })

  it('writes nothing while the camera follows it', () => {
    const { puck, view, styles, element } = scene()
    puck.draw()
    expect(element.isConnected).toBe(false)
    for (let x = 0; x < 50; x++) {
      puck.at([200 + x, 100], 45 + x, [0, 0])
      Object.assign(view, { pan: x, bearing: x })
      puck.draw()
    }
    expect(styles).toHaveLength(1)
    expect(element.isConnected).toBe(true)
  })

  it('goes with a map moved by hand, and waits for the frame that moves it', () => {
    const { puck, view, styles, move } = scene()
    puck.at([200, 100], 0, [0, -12])
    puck.draw()
    view.pan = 30
    move()
    expect(styles.at(-1)).toContain('translate(170px, 88px)')
    Object.assign(view, { pan: 60, moving: true })
    move()
    expect(styles).toHaveLength(2)
  })
})
