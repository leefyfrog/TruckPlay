import { describe, expect, it, vi } from 'vitest'
import type { AppleMusicPlayback } from '../../shared/host'
import type { MusicPlayer } from './musicWithGame'

// The page's window, there before the app's modules look at it.
vi.stubGlobal('window', { location: { search: '' } })
const { fadeOutAndPause, playAndFadeIn } = await import('./fade')
const { receivePlayback, useAppleMusic } = await import('./music/appleMusic')

const told = (volume: number) =>
  receivePlayback({
    track: { id: '1', name: 'Song', artist: '', album: '', duration: 200 },
    context: null,
    playing: true,
    loading: false,
    position: 0,
    duration: 200,
    preview: false,
    shuffle: false,
    repeat: 'off',
    volume,
    next: [],
  } as unknown as AppleMusicPlayback)

describe('the music’s volume, the game’s menu opened and closed quickly', () => {
  it('stays the player’s own, however often', () => {
    vi.useFakeTimers()
    told(0.8)
    const volume = () => useAppleMusic.getState().playback?.volume ?? null
    const music: MusicPlayer = {
      name: 'apple music',
      playingHere: () => true,
      pauseHere: () => {},
      resumeHere: () => {},
      volume,
      // The page says each volume it's set to, as Apple Music's does.
      sendVolume: told,
      setVolume: () => {},
      skip: () => {},
      subscribe: () => () => {},
    }
    for (let time = 0; time < 6; time++) {
      fadeOutAndPause(music)
      vi.advanceTimersByTime(200)
      playAndFadeIn(music)
      vi.advanceTimersByTime(150)
    }
    vi.advanceTimersByTime(3000)
    expect(volume()).toBeCloseTo(0.8)
    vi.useRealTimers()
  })
})
