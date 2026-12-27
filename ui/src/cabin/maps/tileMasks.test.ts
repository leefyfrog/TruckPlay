import { describe, expect, it } from 'vitest'
import { maskTilesAsNeeded } from './tileMasks'

/** MapLibre's painter as far as its tiles' marks go. */
function painterClass() {
  return class {
    currentStencilSource: string | undefined
    masks: string[] = []
    ids: Record<string, number> = {}
    next = 1
    _renderTileClippingMasks(layer: { source: string }, tiles: string[], _: boolean) {
      if (this.currentStencilSource === layer.source || !tiles?.length) return
      this.currentStencilSource = layer.source
      this.ids = Object.fromEntries(tiles.map((tile) => [tile, this.next++]))
      this.masks.push(layer.source)
    }
    stencilModeForClipping(tile: string) {
      return this.ids[tile]
    }
  }
}

describe("the tiles' marks", () => {
  it('are drawn only for layers that draw by them, and before they do', () => {
    const Painter = painterClass()
    const painter = new Painter()
    maskTilesAsNeeded(painter)
    maskTilesAsNeeded(painter)
    // Four layers of two sources, the first and third with nothing to draw.
    painter._renderTileClippingMasks({ source: 'map' }, ['a'], false)
    painter._renderTileClippingMasks({ source: 'surface' }, ['b', 'c'], false)
    expect(painter.stencilModeForClipping('b')).toBe(1)
    expect(painter.stencilModeForClipping('c')).toBe(2)
    painter._renderTileClippingMasks({ source: 'map' }, ['a'], false)
    painter._renderTileClippingMasks({ source: 'surface' }, ['b', 'c'], false)
    expect(painter.stencilModeForClipping('c')).toBe(2)
    expect(painter.masks).toEqual(['surface'])
    // Marked over by something else (a building): marked again.
    painter.currentStencilSource = undefined
    painter._renderTileClippingMasks({ source: 'surface' }, ['b', 'c'], false)
    expect(painter.stencilModeForClipping('b')).toBe(3)
    expect(painter.masks).toEqual(['surface', 'surface'])
  })

  it('are left alone in a painter that has none of it', () => {
    expect(() => maskTilesAsNeeded(undefined)).not.toThrow()
    expect(() => maskTilesAsNeeded({})).not.toThrow()
  })
})
