import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadMapData, onMapChange, receiveMapFolder } from './mapData'

const manifest = { tiles: 'tiles', minzoom: 4, maxzoom: 12, bounds: [0, 0, 1, 1], centre: [0, 0] }

describe('a map that can’t be read for a moment', () => {
  afterEach(() => {
    receiveMapFolder(null, null)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('is read again, and shown once it can be', async () => {
    vi.useFakeTimers()
    let written = false
    const fetched = vi.fn(async () => {
      if (!written) throw new Error('being written')
      return { ok: true, json: async () => manifest }
    })
    vi.stubGlobal('fetch', fetched)
    const changed = vi.fn()
    receiveMapFolder('a', 1)
    const stop = onMapChange(changed)
    expect(await loadMapData()).toBeNull()
    written = true
    await vi.advanceTimersByTimeAsync(2100)
    expect(changed).toHaveBeenCalled()
    expect((await loadMapData())?.maxzoom).toBe(12)
    const asked = fetched.mock.calls.length
    await vi.advanceTimersByTimeAsync(120_000)
    expect(fetched.mock.calls.length).toBe(asked)
    stop()
  })
})
