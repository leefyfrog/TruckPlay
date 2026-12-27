import { describe, expect, it } from 'vitest'
import { framed, toLngLat } from './projection'
import { removeStop } from './routeChange'
import { paintFor } from './style'
import type { RouteAction, RouteAnswer } from '../../shared/host'

/** A game taking every change of the route, and what it was asked. */
function game(answer: (action: RouteAction, node?: string) => RouteAnswer = () => 'done') {
  const asked: string[] = []
  return {
    asked,
    change: async (action: RouteAction, node?: string) => {
      asked.push(node ? `${action} ${node}` : action)
      return answer(action, node)
    },
  }
}

describe('taking a stop off the route', () => {
  it('sets the route to its end again, then puts the other stops back in their order', async () => {
    const { asked, change } = game()
    expect(await removeStop(['a', 'b', 'c'], 1, 'end', false, change)).toBe('done')
    expect(asked).toEqual(['go end', 'addStop a', 'addStop c'])
  })

  it('keeps a job\'s destination: only its stops are taken off', async () => {
    const { asked, change } = game()
    expect(await removeStop(['a', 'b'], 0, 'end', true, change)).toBe('done')
    expect(asked).toEqual(['end', 'addStop b'])
  })

  it('changes nothing when another stop would be lost with it', async () => {
    const { asked, change } = game()
    expect(await removeStop(['a', null], 0, 'end', false, change)).toBe('unexpected')
    expect(await removeStop(['a', 'b'], 0, null, false, change)).toBe('unexpected')
    expect(asked).toEqual([])
  })

  it('says why when the game does not take it', async () => {
    const { asked, change } = game(() => 'noAnswer')
    expect(await removeStop(['a', 'b'], 0, 'end', false, change)).toBe('noAnswer')
    expect(asked).toEqual(['go end'])
  })
})

describe('framing a route', () => {
  const room = { left: 460, right: 60, top: 130, bottom: 90 }
  /** Where a point (metres) comes out on a 1100 x 760 screen. */
  const onScreen = (x: number, z: number, centre: [number, number], zoom: number) => {
    const pixels = (512 / 360) * 2 ** zoom
    const [lng, lat] = toLngLat(x, z)
    return [550 + (lng - centre[0]) * pixels, 380 - (lat - centre[1]) * pixels]
  }

  it('has all of it in the part nothing stands over', () => {
    const view = framed(toLngLat(-14000, 500), toLngLat(2000, -27000), 1100, 760, room)
    const { center } = view.at(view.zoom)
    for (const [x, z] of [
      [-14000, 500],
      [2000, -27000],
    ]) {
      const [px, py] = onScreen(x, z, center, view.zoom)
      expect(px).toBeGreaterThanOrEqual(459.9)
      expect(px).toBeLessThanOrEqual(1040.1)
      expect(py).toBeGreaterThanOrEqual(129.9)
      expect(py).toBeLessThanOrEqual(670.1)
    }
  })

  it('has a single place in the middle of that part, however near', () => {
    const view = framed(toLngLat(5000, 5000), toLngLat(5000, 5000), 1100, 760, room)
    const [px, py] = onScreen(5000, 5000, view.at(14).center, 14)
    expect(px).toBeCloseTo((460 + 1040) / 2)
    expect(py).toBeCloseTo((130 + 670) / 2)
  })
})

it('paints the sea round the world with the rest, where the map has one', () => {
  const sea = (world: boolean) => paintFor('light', true, world).filter(({ layer }) => layer === 'world-sea')
  expect(sea(false)).toEqual([])
  expect(sea(true)).toHaveLength(1)
})
