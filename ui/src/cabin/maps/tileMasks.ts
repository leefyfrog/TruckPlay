import type maplibregl from 'maplibre-gl'

/**
 * Before it draws a layer, MapLibre marks where each of its source's tiles lies (in the stencil, so that no tile's
 * shapes run into the next), twice a tile, whenever the layer before it was of another source. It does so for every
 * layer of the style, those not shown at this zoom and those with nothing in view too, and all over again in its second
 * pass. The cab's map goes back and forth between two sources, a level of roads at a time: 530 of the 550 draws of a
 * frame of a town were these marks (measured 2026-12-25), each asked of the graphics card the game runs on.
 *
 * Here they're only drawn once a layer has something to draw by them: it asks for a tile's mark as it draws the tile
 * (`stencilModeForClipping`). What's drawn is the same.
 */

/** What of MapLibre's painter this goes by (not in its types: looked for before it's touched). */
interface Painter {
  currentStencilSource: string | undefined
  _renderTileClippingMasks(layer: unknown, tiles: unknown, toTexture: boolean): void
  stencilModeForClipping(tile: unknown): unknown
  waitingMasks?: [layer: unknown, tiles: unknown, toTexture: boolean] | null
}

const done = new WeakSet<object>()

/** `painter`'s class changed to draw its tiles' marks as they're needed (once, for every map's). */
export function maskTilesAsNeeded(painter: unknown): void {
  const its: Painter | null | undefined = painter ? Object.getPrototypeOf(painter) : null
  if (!its || done.has(its)) return
  if (typeof its._renderTileClippingMasks !== 'function' || typeof its.stencilModeForClipping !== 'function') return
  done.add(its)
  const { _renderTileClippingMasks: draw, stencilModeForClipping: modeOf } = its
  its._renderTileClippingMasks = function (this: Painter, layer, tiles, toTexture) {
    // The terrain's own textures (the cab has none) are drawn as ever.
    if (toTexture) draw.call(this, layer, tiles, toTexture)
    else this.waitingMasks = [layer, tiles, toTexture]
  }
  its.stencilModeForClipping = function (this: Painter, tile) {
    const waiting = this.waitingMasks
    if (waiting) {
      this.waitingMasks = null
      draw.apply(this, waiting)
    }
    return modeOf.call(this, tile)
  }
}

/** [`maskTilesAsNeeded`] for `map`'s painter. */
export function lessMasking(map: maplibregl.Map): void {
  maskTilesAsNeeded((map as unknown as { painter?: unknown }).painter)
}
