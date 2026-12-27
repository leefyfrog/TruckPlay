import { describe, expect, it } from 'vitest'
import { isShadow, LIGHT_SHARE, lighten, shareOf, STRAIN_SHARE } from './lightMap'
import { mapStyle } from './style'

describe('the map in light mode', () => {
  const layers = mapStyle('dark', null, true).layers

  /** A map with `layers`, and what was set on it. */
  function fake(loaded = true) {
    const set: Record<string, unknown> = {}
    const map = {
      getLayer: (id: string) => (loaded ? { id } : undefined),
      setLayoutProperty: (id: string, name: string, value: unknown) => (set[`${id} ${name}`] = value),
      setPaintProperty: (id: string, name: string, value: unknown) => (set[`${id} ${name}`] = value),
      setSourceTileLodParams: (...tiles: number[]) => (set.tiles = tiles),
    }
    return { map: map as unknown as Parameters<typeof lighten>[0], set }
  }

  it('is drawn smaller, smaller still while the game is short of frames', () => {
    expect(shareOf(false, false)).toBe(1)
    expect(shareOf(true, false)).toBe(LIGHT_SHARE)
    expect(shareOf(true, true)).toBe(STRAIN_SHARE)
    expect(shareOf(false, true)).toBe(STRAIN_SHARE)
    // As chosen, if it is.
    expect(shareOf(true, true, 100)).toBe(1)
    expect(shareOf(false, false, 65)).toBe(0.65)
    expect(shareOf(false, false, 0)).toBe(0.5)
  })

  it("leaves out every road's shadow and nothing else, and gives them back", () => {
    expect(layers.filter(({ id }) => id.includes('shadow')).every(({ id }) => isShadow(id))).toBe(true)
    const { map, set } = fake()
    expect(lighten(map, layers, true)).toBe(true)
    const hidden = Object.keys(set).filter((key) => set[key] === 'none')
    expect(hidden).toContain('road-motorway-shadow visibility')
    expect(hidden).toHaveLength(layers.filter(({ id }) => isShadow(id)).length)
    lighten(map, layers, false)
    expect(Object.values(set)).not.toContain('none')
    // The sea never had smoothed edges.
    expect(set['sea fill-antialias']).toBe(false)
    expect(set['land fill-antialias']).toBe(true)
  })

  it('waits for the style to load', () => {
    const { map, set } = fake(false)
    expect(lighten(map, layers, true)).toBe(false)
    expect(set).toEqual({})
  })
})
