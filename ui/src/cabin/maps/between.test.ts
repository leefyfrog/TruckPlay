import { describe, expect, it } from 'vitest'
import { between, covers, OVER, slide } from './between'

type Corner = [number, number]
const FROM: [Corner, Corner, Corner, Corner] = [
  [0, 0],
  [800, 0],
  [800, 600],
  [0, 600],
]
const moved = (by: (corner: Corner) => Corner) => FROM.map(by) as typeof FROM

/** Where a CSS matrix3d takes a point of the picture. */
function put(css: string, [x, y]: Corner): Corner {
  const m = css.slice(9, -1).split(',').map(Number)
  const w = m[3] * x + m[7] * y + m[15]
  return [(m[0] * x + m[4] * y + m[12]) / w, (m[1] * x + m[5] * y + m[13]) / w]
}

describe('the map between two of its frames', () => {
  it('goes where its corners go', () => {
    const to: typeof FROM = [
      [3, -2],
      [806, 1],
      [811, 607],
      [-7, 604],
    ]
    const css = slide(FROM, to)
    expect(css).toMatch(/^matrix3d\([-\d.,]+\)$/)
    FROM.forEach((corner, i) => {
      const [x, y] = put(css ?? '', corner)
      expect(x).toBeCloseTo(to[i][0], 2)
      expect(y).toBeCloseTo(to[i][1], 2)
    })
  })

  it('has nothing for corners all in one place', () => {
    expect(slide(moved(() => [0, 0]), FROM)).toBeNull()
  })

  it('is drawn anew once an edge would show', () => {
    expect(covers(FROM, moved(([x, y]) => [x + OVER - 2, y]))).toBe(true)
    expect(covers(FROM, moved(([x, y]) => [x + OVER + 1, y]))).toBe(false)
    expect(covers(FROM, moved(([x, y]) => [x, y - OVER - 1]))).toBe(false)
    // Grown, every edge further out: nothing to see.
    expect(covers(FROM, moved(([x, y]) => [x * 1.5 - 200, y * 1.5 - 150]))).toBe(true)
  })

  it('moves the last picture, and lets go of it as the map is drawn', () => {
    const shift = { x: 0 }
    const canvas = { style: { transform: '' } }
    const container = { clientWidth: 800, clientHeight: 600 }
    const map = {
      getCanvas: () => canvas,
      getContainer: () => container,
      unproject: ([x, y]: Corner) => ({ lng: x, lat: y }),
      project: ({ lng, lat }: { lng: number; lat: number }) => ({ x: lng + shift.x, y: lat }),
    }
    const picture = between(map as unknown as Parameters<typeof between>[0])
    expect(picture.move()).toBe(false)
    picture.drawn()
    shift.x = 4
    expect(picture.move()).toBe(true)
    expect(put(canvas.style.transform, [100, 100])[0]).toBeCloseTo(104)
    picture.drawn()
    expect(canvas.style.transform).toBe('')
    // Another size: only the map itself will do.
    container.clientWidth = 900
    expect(picture.move()).toBe(false)
  })
})
