import type maplibregl from 'maplibre-gl'

/**
 * The map in light mode, and while the game is short of frames: the same map made cheaper to draw. The graphics card
 * it's drawn on is the one the game runs on, and the truck's screen is a few hundred pixels wide in the game's picture:
 * most of what goes here can't be seen there.
 *
 * - Fewer pixels: drawn smaller, and stretched to its place by the browser (its names and signs are the page's own
 *   or grow with it).
 * - No soft shadows under the roads: every road drawn once more, wide and blurred.
 * - No smoothed edges round the ground's shapes: each shape's outline drawn once more over it. The roads keep theirs.
 * - Fewer tiles towards the horizon: what's far off in coarser ones sooner.
 */

/** How much of its full size (a pixel for each of the screen's) the map is drawn at. */
export const LIGHT_SHARE = 0.9
export const STRAIN_SHARE = 0.72

/** The tiles towards the horizon (maplibre's setSourceTileLodParams): its own, and in light mode. */
const FULL_TILES: [number, number] = [9.314, 3]
const LIGHT_TILES: [number, number] = [4, 1.5]

/** How much of its full size to draw the map at. */
export function shareOf(light: boolean, strain: boolean, chosen: number | null = null): number {
  // As the player chose it, whatever the game does.
  if (chosen !== null) return Math.min(Math.max(chosen, 50), 100) / 100
  return strain ? STRAIN_SHARE : light ? LIGHT_SHARE : 1
}

/** Whether a layer is a road's soft shadow (style.ts names them all so, with the level above the ground's after it). */
export function isShadow(id: string): boolean {
  return /-shadow(-\d+)?$/.test(id)
}

/** Whether a layer's shapes keep their smoothed edges in light mode: the roads close by. */
function keepsEdges(id: string): boolean {
  return /^surface-road(-\d+)?$/.test(id)
}

type Layer = { id: string; type: string; paint?: object }

/** What light mode changes of `layers` (the style's, as it was made), or gives back; `false`: not yet, the style is
 * still loading (it has none of its layers then, and says nothing about it). */
export function lighten(map: maplibregl.Map, layers: readonly Layer[], light: boolean): boolean {
  if (!layers.every(({ id }) => map.getLayer(id))) return false
  for (const { id, type, paint } of layers) {
    if (isShadow(id)) map.setLayoutProperty(id, 'visibility', light ? 'none' : 'visible')
    if (type === 'fill' && !keepsEdges(id)) {
      const smooth = (paint as Record<string, unknown> | undefined)?.['fill-antialias'] !== false
      map.setPaintProperty(id, 'fill-antialias', smooth && !light)
    }
  }
  map.setSourceTileLodParams(...(light ? LIGHT_TILES : FULL_TILES))
  return true
}
