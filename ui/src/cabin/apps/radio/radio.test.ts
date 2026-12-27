import { beforeEach, describe, expect, it } from 'vitest'
import type { RadioStation } from '../../../shared/host'
import {
  isAddress,
  matching,
  pauseNow,
  play,
  playingNow,
  receivePlayback,
  resumeNow,
  skip,
  toggleFavourite,
  useRadio,
} from './radio'

const station = (name: string, genre = ''): RadioStation => ({
  url: `http://${name}.example/`,
  name,
  genre,
  place: 'DE',
  bitrate: 128,
})
const [a, b, c] = [station('Alpha', 'Country'), station('Beta', 'Rock'), station('Gamma')]

beforeEach(() => useRadio.setState({ favourites: [], station: null, from: [], playback: null, title: null }))

describe('the radio', () => {
  it('goes round the stations of the list one was chosen from', () => {
    play(a, [a, b, c])
    skip(1)
    expect(useRadio.getState().station).toBe(b)
    skip(-1)
    skip(-1)
    expect(useRadio.getState().station).toBe(c)
  })
  it('stops, and plays the same station on', () => {
    play(b, [a, b])
    pauseNow()
    expect(playingNow()).toBe(false)
    resumeNow()
    expect(useRadio.getState().station).toBe(b)
    expect(playingNow()).toBe(true)
  })
  it('with nothing chosen, Next is the first favourite', () => {
    skip(1)
    expect(playingNow()).toBe(false)
    toggleFavourite(c)
    skip(1)
    expect(useRadio.getState().station).toBe(c)
    toggleFavourite(c)
    expect(useRadio.getState().favourites).toEqual([])
  })
  it('keeps no song of a player that closed', () => {
    useRadio.setState({ title: 'Song' })
    receivePlayback(null)
    expect(useRadio.getState().title).toBeNull()
  })
  it('finds stations by name, genre and place', () => {
    expect(matching([a, b, c], 'de rock')).toEqual([b])
    expect(isAddress('http://a.example:8000/live')).toBe(true)
    expect(isAddress('radio alpha')).toBe(false)
  })
})
