import { type ReactNode, useEffect, useState } from 'react'
import type { RadioStation } from '../../../shared/host'
import { SearchGlyph } from '../../keyboard/glyphs'
import { TextField } from '../../keyboard/TextField'
import { useText } from '../../state/text'
import {
  askStations,
  detailOf,
  isAddress,
  matching,
  play,
  playOrPause,
  search,
  skip,
  toggleFavourite,
  useRadio,
} from './radio'
import '../player/player.css'
import './radio.css'

type Tab = 'favourites' | 'recent' | 'ets2' | 'ats' | 'songs'

const TABS: [Tab, string][] = [
  ['favourites', 'Favorites'],
  ['recent', 'Recent'],
  ['ets2', 'ETS2'],
  ['ats', 'ATS'],
  ['songs', 'Songs'],
]

/** Typing settled for this long, the directory is asked, ms. */
const SETTLED = 600

/**
 * Radio: the player's favourite stations and the games' own lists, a tab each; the search over them all and the
 * directory's (radio.ts). At the foot, what plays.
 */
export function RadioApp() {
  const text = useText()
  const favourites = useRadio((state) => state.favourites)
  const ets2 = useRadio((state) => state.ets2)
  const ats = useRadio((state) => state.ats)
  const recent = useRadio((state) => state.recent)
  const has = useRadio((state) => state.station !== null)
  // Without favourites yet, the game's list first.
  const [tab, setTab] = useState<Tab>(() => (useRadio.getState().favourites.length > 0 ? 'favourites' : 'ets2'))
  const [query, setQuery] = useState('')
  useEffect(() => askStations(), [])

  const lists = { favourites, recent, ets2, ats, songs: [] }
  const shown = lists[tab]
  return (
    <section className="app-panel player-app radio-app" aria-label={text.apps.radio}>
      <header className="pl-bar">
        <h1 className="pl-title">{text.apps.radio}</h1>
        <div className="radio-search">
          <TextField
            id="radio-search"
            value={query}
            onChange={setQuery}
            returnKind="search"
            hint="Search any station"
            label={text.search}
            icon={<SearchGlyph />}
          />
        </div>
      </header>
      {query.trim() ? (
        <Results query={query.trim()} known={[...favourites, ...(ets2 ?? []), ...(ats ?? [])]} />
      ) : (
        <>
          <nav className="radio-tabs">
            {TABS.map(([id, name]) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
                {name}
              </button>
            ))}
          </nav>
          {tab === 'songs' ? (
            <Songs />
          ) : shown && shown.length > 0 ? (
            <div className="pl-scroll" key={tab}>
              <Stations stations={shown} />
            </div>
          ) : (
            <Empty
              title={
                tab === 'favourites'
                  ? 'No favorites yet'
                  : tab === 'recent'
                    ? 'Nothing played yet'
                    : shown === undefined
                      ? 'Loading'
                      : 'No stations here'
              }
              body={
                tab === 'favourites'
                  ? 'Press the star beside a station to keep it here.'
                  : tab === 'recent'
                    ? 'The stations you play are listed here.'
                    : shown === undefined
                      ? ''
                      : `Open the radio in ${tab === 'ets2' ? 'Euro Truck Simulator 2' : 'American Truck Simulator'} once and update its internet radio list, then come back.`
              }
            />
          )}
        </>
      )}
      {has && <NowPlaying />}
    </section>
  )
}

/** The stations known with `query` in them, then the directory's; or an address typed, to play as it is. */
function Results({ query, known }: { query: string; known: RadioStation[] }) {
  const found = useRadio((state) => state.found.stations)
  const [asked, setAsked] = useState('')
  const address = isAddress(query)
  useEffect(() => {
    if (address || query.length < 2) return
    const timer = setTimeout(() => {
      search(query)
      setAsked(query)
    }, SETTLED)
    return () => clearTimeout(timer)
  }, [query, address])

  if (address) {
    const station = { url: query, name: query.replace(/^https?:\/\//i, ''), genre: '', place: '', bitrate: 0 }
    return (
      <div className="pl-scroll">
        <Stations stations={[station]} />
      </div>
    )
  }
  const here = once(matching(known, query))
  const there = asked === query ? found : undefined
  const more = (there ?? []).filter(({ url }) => !here.some((station) => station.url === url))
  return (
    <div className="pl-scroll">
      <Stations stations={[...here, ...more]} />
      {there === undefined && query.length >= 2 && <p className="radio-note">Searching</p>}
      {there === null && <p className="radio-note">The station directory didn’t answer. Check your internet.</p>}
      {there && here.length + more.length === 0 && <p className="radio-note">No stations found.</p>}
    </div>
  )
}

/** The songs the stations said they played, newest first. */
function Songs() {
  const songs = useRadio((state) => state.songs)
  if (songs.length === 0)
    return <Empty title="No songs yet" body="Songs show here as stations say what they play. Some never do." />
  return (
    <ul className="pl-scroll pl-list">
      {songs.map(({ title, station, at }) => (
        <li key={at} className="radio-row">
          <div className="pl-row">
            <span className="pl-row-words">
              <span className="pl-row-name">{title}</span>
              <span className="pl-row-detail">
                {station} · {new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
              </span>
            </span>
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Each address once (a favourite is in a game's list too). */
function once(stations: RadioStation[]): RadioStation[] {
  const seen = new Set<string>()
  return stations.filter(({ url }) => !seen.has(url) && seen.add(url))
}

function Stations({ stations }: { stations: RadioStation[] }) {
  const current = useRadio((state) => state.station?.url)
  const playing = useRadio((state) => Boolean(state.playback?.playing))
  const favourites = useRadio((state) => state.favourites)
  return (
    <ul className="pl-list">
      {stations.map((station, i) => {
        const on = current === station.url && playing
        const kept = favourites.some(({ url }) => url === station.url)
        return (
          // By place: a game's list may have one address twice.
          <li key={i} className="radio-row">
            <button type="button" className={on ? 'pl-row playing' : 'pl-row'} onClick={() => play(station, stations)}>
              <Tile name={station.name} />
              <span className="pl-row-words">
                <span className="pl-row-name">{station.name}</span>
                <span className="pl-row-detail">{detailOf(station)}</span>
              </span>
              {on && (
                <span className="pl-row-end">
                  <span className="pl-bars moving" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                </span>
              )}
            </button>
            <button
              type="button"
              className={kept ? 'pl-icon small radio-star on' : 'pl-icon small radio-star'}
              aria-label="Favorite"
              aria-pressed={kept}
              onClick={() => toggleFavourite(station)}
            >
              <Glyph>
                <path
                  d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8Z"
                  fill={kept ? 'currentColor' : 'none'}
                />
              </Glyph>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** A station's tile: its name's first letter, coloured by the name. */
function Tile({ name }: { name: string }) {
  let hue = 0
  for (const letter of name) hue = (hue * 31 + (letter.codePointAt(0) ?? 0)) % 360
  const first = Array.from(name).find((letter) => /[\p{L}\p{N}]/u.test(letter)) ?? '♪'
  return (
    <span className="pl-cover row radio-tile" style={{ background: `hsl(${hue} 45% 38%)` }} aria-hidden="true">
      {first.toUpperCase()}
    </span>
  )
}

function NowPlaying() {
  const text = useText()
  const station = useRadio((state) => state.station)
  const playback = useRadio((state) => state.playback)
  const title = useRadio((state) => state.title)
  if (!station) return null
  const detail = playback?.failed
    ? 'This station isn’t answering'
    : playback?.playing && playback.loading
      ? 'Connecting'
      : (title ?? detailOf(station))
  return (
    <div className="pl-mini">
      <div className="pl-mini-open">
        <Tile name={station.name} />
        <span className="pl-row-words" role="status">
          <span className="pl-row-name">{station.name}</span>
          <span className="pl-row-detail">{detail}</span>
        </span>
      </div>
      <button type="button" className="pl-icon" aria-label={text.previous} onClick={() => skip(-1)}>
        <Glyph>
          <path d="m15 5-7 7 7 7" />
        </Glyph>
      </button>
      <button
        type="button"
        className="pl-icon"
        aria-label={playback?.playing ? text.pause : text.play}
        onClick={playOrPause}
      >
        {playback?.playing ? (
          <Glyph>
            <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
          </Glyph>
        ) : (
          <Glyph>
            <path d="M7 5v14l12-7Z" fill="currentColor" />
          </Glyph>
        )}
      </button>
      <button type="button" className="pl-icon" aria-label={text.next} onClick={() => skip(1)}>
        <Glyph>
          <path d="m9 5 7 7-7 7" />
        </Glyph>
      </button>
    </div>
  )
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="pl-empty">
      <div className="pl-empty-title">{title}</div>
      <p className="pl-empty-body">{body}</p>
    </div>
  )
}

function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg
      className="pl-glyph"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}
