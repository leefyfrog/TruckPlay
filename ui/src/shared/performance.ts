/**
 * How much of the PC TruckPlay may use, as five levels over the settings that decide it (Light mode, the frames a second
 * given to the game, and the map's sharpness): the companion's Truck Screen page has them all, and the cab's FPS test
 * offers the next one by what it measured.
 */
export interface Graphics {
  light: boolean
  /** Frames a second given to the game; `null`: automatic. */
  fps: number | null
  /** How much of its full size the map is drawn at, percent; `null`: automatic. */
  mapSharpness: number | null
}

export interface Level extends Graphics {
  name: string
  detail: string
}

/** From the least work to the most. */
export const LEVELS: readonly Level[] = [
  {
    name: 'Lightest',
    detail: 'The most FPS for your game. A softer map, 30 frames a second.',
    light: true,
    fps: 30,
    mapSharpness: 65,
  },
  { name: 'Light', detail: 'For weaker PCs. How TruckPlay comes.', light: true, fps: null, mapSharpness: null },
  {
    name: 'Smooth',
    detail: 'As Light, but the map moves 60 times a second.',
    light: true,
    fps: 60,
    mapSharpness: null,
  },
  {
    name: 'Balanced',
    detail: 'Glass and 3D buildings. The map is a little softer and moves 30 times a second.',
    light: false,
    fps: null,
    mapSharpness: 80,
  },
  {
    name: 'Best looking',
    detail: 'Everything on, sharpest, and the map moves 60 times a second.',
    light: false,
    fps: 60,
    mapSharpness: 100,
  },
]

/** Which level `graphics` are; -1 for the player's own mix. */
export function levelOf({ light, fps, mapSharpness }: Graphics): number {
  return LEVELS.findIndex((each) => each.light === light && each.fps === fps && each.mapSharpness === mapSharpness)
}

/** The level lighter than `graphics` (`-1`) or better looking (`1`); `null` at the end. The player's own mix counts as
 * the one its Light mode is of. */
export function nextLevel(graphics: Graphics, way: -1 | 1): Level | null {
  const at = levelOf(graphics)
  const from = at >= 0 ? at : graphics.light ? 1 : 3
  return LEVELS[from + way] ?? null
}
