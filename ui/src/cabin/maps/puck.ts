import type maplibregl from 'maplibre-gl'

/**
 * The truck on the map: an element of our own over it, not one of MapLibre's markers. A marker is placed again as
 * its place is set, as it's turned, and twice as the camera moves, writing its style each time and asking for a frame
 * after; here it's placed once a frame, and its style written only if that moved it. Following the truck it stands
 * still on the screen, so mostly it isn't.
 */
export interface Puck {
  element: HTMLElement
  /** The truck's place (lng, lat), the way it faces (degrees from north) and how far it's lifted (px), as the
   * next [`draw`] shows it. */
  at(place: [number, number], bearing: number, lift: [number, number]): void
  /** Where the map has it now. */
  draw(): void
}

/** To a tenth: less can't be seen, and holds the puck still where only its sums waver. */
const tenth = (value: number) => Math.round(value * 10) / 10 || 0

/** The puck's place on the screen as a style: its middle at `x`, `y` (px), turned by `turn` degrees. */
export function puckTransform(x: number, y: number, turn: number): string {
  const round = ((tenth(turn) % 360) + 360) % 360
  return `translate(-50%, -50%) translate(${tenth(x)}px, ${tenth(y)}px) rotate(${tenth(round)}deg)`
}

type PuckMap = Pick<maplibregl.Map, 'project' | 'getBearing' | 'getCanvasContainer' | 'on'>

/** `moving`: whether the camera is being moved by the map's own frame, which draws the puck itself after. */
export function createPuck(map: PuckMap, element: HTMLElement, moving: () => boolean): Puck {
  let place: [number, number] | null = null
  let bearing = 0
  let lift: [number, number] = [0, 0]
  let drawn = ''
  const draw = () => {
    if (!place) return
    const { x, y } = map.project(place)
    const transform = puckTransform(x + lift[0], y + lift[1], bearing - map.getBearing())
    if (transform !== drawn) element.style.transform = drawn = transform
    if (!element.isConnected) map.getCanvasContainer().appendChild(element)
  }
  // Moved by the player's hand, or gliding by itself.
  map.on('move', () => {
    if (!moving()) draw()
  })
  return {
    element,
    at(newPlace, newBearing, newLift) {
      ;[place, bearing, lift] = [newPlace, newBearing, newLift]
    },
    draw,
  }
}
