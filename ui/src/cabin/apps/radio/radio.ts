import { useMemo } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { isInHost, postToHost, type RadioCommand, type RadioPlayback, type RadioStation } from '../../../shared/host'
import type { MediaSource } from '../../../shared/media'
import { fold } from '../../maps/places'
import { keptStorage } from '../../state/keptStorage'

/**
 * Radio: internet stations (`truckplay_host::radio`): the game's own lists, the player's favourites, and any found by
 * name in Radio Browser's directory, or an address typed. The host fetches and plays them through the truck's
 * speakers; this follows what it says (`radioPlayback`, `radioTitle`) and asks it to play. A station is live: paused
 * it stops, and playing on is from now.
 */
export interface RadioState {
  /** The player's favourites, newest last. */
  favourites: RadioStation[]
  /** The station chosen last, and the list it was chosen from (Next and Back go through it). */
  station: RadioStation | null
  from: RadioStation[]
  volume: number
  /** The stations played last, newest first; and the songs they said they played. */
  recent: RadioStation[]
  songs: Song[]
  /** The games' own lists (`undefined`: not read yet; `null`: none there). */
  ets2: RadioStation[] | null | undefined
  ats: RadioStation[] | null | undefined
  /** The directory's answer to the search `id` (`undefined`: none yet; `null`: it didn't answer). */
  found: { id: number; stations: RadioStation[] | null | undefined }
  /** What the host says plays; `null`: nothing. */
  playback: RadioPlayback | null
  /** The song playing, as the station says it. */
  title: string | null
}

/** A song a station played, and when (ms since 1970). */
export interface Song {
  title: string
  station: string
  at: number
}

/** How many of each are kept. */
const RECENT = 15
const SONGS = 50

type Kept = Pick<RadioState, 'favourites' | 'station' | 'volume' | 'recent' | 'songs'>

export const useRadio = create<RadioState>()(
  persist(
    (): RadioState => ({
      favourites: [],
      station: null,
      from: [],
      volume: 1,
      recent: [],
      songs: [],
      ets2: undefined,
      ats: undefined,
      found: { id: 0, stations: undefined },
      playback: null,
      title: null,
    }),
    {
      name: 'westplay.radio',
      version: 1,
      storage: keptStorage<Kept>(),
      partialize: ({ favourites, station, volume, recent, songs }): Kept => ({
        favourites,
        station,
        volume,
        recent,
        songs,
      }),
      merge: (stored, current) => ({ ...current, ...sanitize(stored) }),
    },
  ),
)

/** What's kept, only as far as it's as written here. */
function sanitize(stored: unknown): Partial<Kept> {
  const { favourites, station, volume, recent, songs } = (stored ?? {}) as Partial<Record<keyof Kept, unknown>>
  return {
    ...(Array.isArray(favourites) ? { favourites: favourites.filter(isStation) } : {}),
    ...(isStation(station) ? { station } : {}),
    ...(Array.isArray(recent) ? { recent: recent.filter(isStation).slice(0, RECENT) } : {}),
    ...(Array.isArray(songs) ? { songs: songs.filter(isSong).slice(0, SONGS) } : {}),
    ...(typeof volume === 'number' && volume >= 0 && volume <= 1 ? { volume } : {}),
  }
}

function isSong(value: unknown): value is Song {
  const { title, station, at } = (value ?? {}) as Partial<Record<keyof Song, unknown>>
  return typeof title === 'string' && typeof station === 'string' && typeof at === 'number'
}

function isStation(value: unknown): value is RadioStation {
  const { url, name } = (value ?? {}) as Partial<Record<keyof RadioStation, unknown>>
  return typeof url === 'string' && isAddress(url) && typeof name === 'string'
}

/** Whether `text` is a station's address. */
export function isAddress(text: string): boolean {
  return /^https?:\/\/[^\s/]+/i.test(text.trim())
}

/** In the host (not the cab's preview in a plain browser, nor a test without a page). */
const IN_HOST = typeof window !== 'undefined' && isInHost()

function send(command: RadioCommand): void {
  if (IN_HOST) postToHost({ type: 'radio', command })
}

/** The games' stations, asked for as the app opens (the game may have written its list anew). */
export function askStations(): void {
  send({ action: 'stations' })
}

export function receiveStations(ets2: RadioStation[] | null, ats: RadioStation[] | null): void {
  useRadio.setState({ ets2, ats })
}

let asked = 0

/** Looks for `query` in the directory. */
export function search(query: string): void {
  const id = ++asked
  useRadio.setState({ found: { id, stations: undefined } })
  send({ action: 'search', id, query })
}

export function receiveFound(id: number, stations: RadioStation[] | null): void {
  if (id === asked) useRadio.setState({ found: { id, stations } })
}

export function receivePlayback(playback: RadioPlayback | null): void {
  useRadio.setState(playback ? { playback } : { playback, title: null })
}

export function receiveTitle(title: string | null): void {
  const { station, songs } = useRadio.getState()
  // The same one said again isn't another song.
  const another = title && station && songs[0]?.title !== title
  useRadio.setState({
    title,
    ...(another ? { songs: [{ title, station: station.name, at: Date.now() }, ...songs].slice(0, SONGS) } : {}),
  })
}

/** Plays `station`, one of `from`. */
export function play(station: RadioStation, from: RadioStation[]): void {
  const recent = [station, ...useRadio.getState().recent.filter(({ url }) => url !== station.url)].slice(0, RECENT)
  useRadio.setState({ station, from, recent, title: null, playback: { playing: true, loading: true, failed: false } })
  send({ action: 'play', url: station.url })
  // At the volume chosen (a player started anew plays at full).
  sendVolume(useRadio.getState().volume)
}

export function pauseNow(): void {
  if (!playingNow()) return
  useRadio.setState({ playback: { playing: false, loading: false, failed: false }, title: null })
  send({ action: 'pause' })
}

/** Plays the station chosen last, from now. */
export function resumeNow(): void {
  const { station, from } = useRadio.getState()
  if (station && !playingNow()) play(station, from)
}

export function playOrPause(): void {
  if (playingNow()) pauseNow()
  else resumeNow()
}

/** What Next and Back go through: the list it was chosen from, or, after a restart, the favourites. */
function around({ station, from, favourites }: Pick<RadioState, 'station' | 'from' | 'favourites'>): RadioStation[] {
  return [from, favourites].find((list) => list.some(({ url }) => url === station?.url)) ?? favourites
}

/** The next station (1) of its list or the one before (-1), round and round. */
export function skip(direction: 1 | -1): void {
  const state = useRadio.getState()
  const list = around(state)
  if (list.length === 0) return
  const at = list.findIndex(({ url }) => url === state.station?.url)
  const next = at < 0 ? 0 : (at + direction + list.length) % list.length
  play(list[next], list)
}

export function sendVolume(share: number): void {
  send({ action: 'volume', percent: Math.round(Math.min(1, Math.max(0, share)) * 100) })
}

export function setVolume(share: number): void {
  const volume = Math.min(1, Math.max(0, share))
  useRadio.setState({ volume })
  sendVolume(volume)
}

export function playingNow(): boolean {
  return Boolean(useRadio.getState().playback?.playing)
}

export function toggleFavourite(station: RadioStation): void {
  const { favourites } = useRadio.getState()
  const without = favourites.filter(({ url }) => url !== station.url)
  useRadio.setState({ favourites: without.length < favourites.length ? without : [...favourites, station] })
}

/** The stations with every word of `query` in their name, genre or place. */
export function matching(stations: readonly RadioStation[], query: string): RadioStation[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  return stations.filter((station) => {
    const all = fold(`${station.name} ${station.genre} ${station.place}`)
    return words.every((word) => all.includes(word))
  })
}

/** What the radio plays, as the Dashboard's Now Playing takes music: the song, and the station under it. */
export function useRadioSource(): { source: MediaSource; artwork: string | null } | null {
  const { playback, station, title } = useRadio()
  return useMemo(() => {
    if (!playback || !station) return null
    return {
      source: {
        id: 'truckplay-radio',
        service: 'radio',
        title: title ?? station.name,
        artist: title ? station.name : detailOf(station),
        album: '',
        artwork: null,
        status: playback.playing ? 'playing' : 'paused',
        positionMs: 0,
        positionAt: 0,
        durationMs: 0,
        controls: { playPause: true, next: true, previous: true, shuffle: false, repeat: false },
        shuffle: null,
        repeat: null,
      },
      artwork: null,
    }
  }, [playback, station, title])
}

/** "Country · Texas · 128 kbps" */
export function detailOf({ genre, place, bitrate }: RadioStation): string {
  return [genre, place, bitrate > 0 ? `${bitrate} kbps` : ''].filter(Boolean).join(' · ')
}
