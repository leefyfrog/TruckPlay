import type maplibregl from 'maplibre-gl'

/**
 * The map between two of its frames. Drawing it takes the graphics card the game runs on some milliseconds; moving a
 * picture already drawn takes next to none. From one frame to the next the truck goes a metre or so: the ground, being
 * flat, only slides, turns and grows on the screen, exactly as a flat picture held at a slant does. So the map itself is
 * drawn every other frame, and in the one between, its last picture is moved to where the camera is by
 * then: as smooth to the eye, for half the work. (What stands up from the ground, houses and raised roads, is off by less
 * than a pixel or so in that one frame.)
 */

type Corner = [x: number, y: number]
/** Four points of the picture. */
type Quad = [Corner, Corner, Corner, Corner]

/** How far the map reaches past what shows of it at each edge (px, maps.css `--map-over`), for its picture to be moved
 * within. */
export const OVER = 14

/** What takes the four points `from` to `to`, seen at any slant, as CSS has it; `null` when nothing does. */
export function slide(from: Quad, to: Quad): string | null {
  // The eight unknowns of the plane's change, from two equations a point.
  const rows: number[][] = []
  for (let i = 0; i < 4; i++) {
    const [[x, y], [u, v]] = [from[i], to[i]]
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }
  for (let column = 0; column < 8; column++) {
    let pivot = column
    for (let row = column + 1; row < 8; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row
    }
    if (!(Math.abs(rows[pivot][column]) > 1e-9)) return null
    ;[rows[column], rows[pivot]] = [rows[pivot], rows[column]]
    for (let row = 0; row < 8; row++) {
      if (row === column) continue
      const share = rows[row][column] / rows[column][column]
      if (share !== 0) for (let i = column; i < 9; i++) rows[row][i] -= share * rows[column][i]
    }
  }
  const [a, b, c, d, e, f, g, h] = rows.map((row, i) => row[8] / row[i])
  const values = [a, d, 0, g, b, e, 0, h, 0, 0, 1, 0, c, f, 0, 1]
  if (!values.every(Number.isFinite)) return null
  return `matrix3d(${values.map((value) => value.toFixed(11)).join(',')})`
}

/** Whether the picture moved from its corners `from` to `to` still covers all that shows: a corner come in by more than
 * what it reaches past it would leave a gap. */
export function covers(from: Quad, to: Quad, over = OVER): boolean {
  const [left, top] = from[0]
  const [right, bottom] = from[2]
  // By a little less than there is, for the edges between the corners.
  const room = over - 1
  return to.every(([x, y], i) => {
    const inX = i === 0 || i === 3 ? x - left : right - x
    const inY = i < 2 ? y - top : bottom - y
    return inX <= room && inY <= room
  })
}

type SlidMap = Pick<maplibregl.Map, 'project' | 'unproject' | 'getContainer' | 'getCanvas'>

export interface Between {
  /** The map has just been drawn, where its camera is. */
  drawn(): void
  /** Moves the last picture to where the camera is now; `false`: it can't show that, the map must be drawn. */
  move(): boolean
  /** The map draws itself from here on, by the player's hand: nothing moved. */
  reset(): void
}

export function between(map: SlidMap): Between {
  const canvas = map.getCanvas()
  let corners: Quad | null = null
  let ground: maplibregl.LngLat[] = []
  let styled = ''
  const style = (transform: string) => {
    if (transform !== styled) canvas.style.transform = styled = transform
  }
  return {
    drawn() {
      const { clientWidth: width, clientHeight: height } = map.getContainer()
      corners = [
        [0, 0],
        [width, 0],
        [width, height],
        [0, height],
      ]
      ground = corners.map((corner) => map.unproject(corner))
      style('')
    },
    move() {
      if (!corners) return false
      const now = ground.map((place) => {
        const { x, y } = map.project(place)
        return [x, y]
      }) as Quad
      const { clientWidth, clientHeight } = map.getContainer()
      if (clientWidth !== corners[2][0] || clientHeight !== corners[2][1] || !covers(corners, now)) return false
      const transform = slide(corners, now)
      if (transform === null) return false
      style(transform)
      return true
    },
    reset() {
      corners = null
      style('')
    },
  }
}
