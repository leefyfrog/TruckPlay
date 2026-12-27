/**
 * The game's ground plane (metres, x east, z south) on MapLibre's globe: scaled as if the world lay on the
 * equator, where a degree is the same distance both ways and Web Mercator barely bends. Must match
 * `truckplay_mapdata::area::METRES_PER_DEGREE`, which exported the map data.
 */
export const METRES_PER_DEGREE = 111_319.490_793_273_57

export function toLngLat(x: number, z: number): [number, number] {
  return [x / METRES_PER_DEGREE, -z / METRES_PER_DEGREE]
}

/** Where `lng`, `lat` is on the game's ground (toLngLat the other way). */
export function fromLngLat(lng: number, lat: number): [x: number, z: number] {
  return [lng * METRES_PER_DEGREE, -lat * METRES_PER_DEGREE]
}

/** Screen pixels per metre of ground at a MapLibre zoom (512-pixel tiles), on the equator. */
export function pixelsPerMetre(zoom: number): number {
  return (512 * 2 ** zoom) / (360 * METRES_PER_DEGREE)
}

/** Ground distance between two points (lng, lat) of the game's world, metres. */
export function metresBetween(a: [number, number], b: [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]) * METRES_PER_DEGREE
}

/**
 * How far from the map's centre place names show: a little beyond the ground the map spans across at
 * `zoom` (`width` pixels wide), so names come in just before their place does.
 */
export function labelRange(zoom: number, width: number): number {
  return (1.5 * width) / pixelsPerMetre(zoom)
}

/**
 * The view, from above and north up, holding the box between `southWest` and `northEast` (lng, lat) in what `room` (px at
 * each edge) leaves free of a map `width` x `height`: the zoom that just does, and at a `zoom`, where the map's middle is.
 * (The game's ground lies along the equator, where a degree is as long either way.)
 */
export function framed(
  southWest: [number, number],
  northEast: [number, number],
  width: number,
  height: number,
  room: { left: number; right: number; top: number; bottom: number },
): { zoom: number; at(zoom: number): { center: [number, number] } } {
  const [wide, tall] = [northEast[0] - southWest[0], northEast[1] - southWest[1]]
  const free = [Math.max(80, width - room.left - room.right), Math.max(80, height - room.top - room.bottom)]
  // Pixels a degree takes at zoom 0.
  const degree = 512 / 360
  const zoom = Math.min(Math.log2(free[0] / (Math.max(wide, 1e-6) * degree)), Math.log2(free[1] / (Math.max(tall, 1e-6) * degree)))
  return {
    zoom,
    at: (zoom) => {
      const degrees = 1 / (degree * 2 ** zoom)
      return {
        center: [
          (southWest[0] + northEast[0]) / 2 - ((room.left - room.right) / 2) * degrees,
          (southWest[1] + northEast[1]) / 2 + ((room.top - room.bottom) / 2) * degrees,
        ],
      }
    },
  }
}
