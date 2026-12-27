import { useEffect, useState } from 'react'
import { SearchGlyph } from '../keyboard/glyphs'
import { useKeyboard } from '../keyboard/store'
import { TextField } from '../keyboard/TextField'
import { useLive } from '../state/store'
import { useText } from '../state/text'
import { Destinations } from './Destinations'
import { onMapTouched } from './liveMap'
import { clearMapPanel, closeSearch, openSearch, placeAt, pointAt, useMapPanel } from './mapPanel'
import { say, useConfirmation } from './confirmation'
import { useMapWords } from './words'

/** How long the word that the game took a change stays over the map, ms. */
const CONFIRMATION_MS = 2500
/** Must match the panel's closing animation in maps.css: how long it takes to shrink back, ms. */
const CLOSING_MS = 280
const FIELD = 'map-search'
/** How near a place's icon tapped the place itself is, metres. */
const TAPPED_WITHIN = 400

/**
 * Maps' search: "Where to?" over the map's top left while there's no route, opening Destinations (Destinations.tsx) under
 * the search field; on a route, opened from the trip's sheet (TripSheet.tsx) at the map's right, since a route can still take
 * more stops (the game's waypoints, put in order by the game) and the turns have the left. A place tapped on the map, or
 * the map held in one place, opens it with that place's card. The keyboard comes up when the field is pressed, not with the
 * panel (owner 2026-11-03).
 */
export function MapSearch({ trip }: { trip: boolean }) {
  const words = useMapWords()
  const open = useMapPanel((state) => state.search)
  const choosing = useMapPanel((state) => state.choosing)
  // The panel on show, kept while it shrinks away.
  const [shown, setShown] = useState(open)
  if (open && open !== shown) setShown(open)
  const closing = !open && shown !== null
  useEffect(() => {
    if (!closing) return
    useKeyboard.getState().detach(FIELD)
    const timer = setTimeout(() => setShown(null), CLOSING_MS)
    return () => clearTimeout(timer)
  }, [closing])

  useEffect(() => {
    const stop = onMapTouched(
      async (at, kind) => {
        const place = await placeAt(at, kind, TAPPED_WITHIN)
        if (place) openSearch(place)
      },
      async (point) => {
        const place = await pointAt(point)
        if (place) openSearch(place)
        else say(words.noRoad)
      },
    )
    return () => {
      stop()
      clearMapPanel()
    }
  }, [words])

  // Open, it stays on its side: Go hands the route to the game, whose route comes, goes and comes back as it takes it
  // (the hand-over), and the panel jumped from side to side with it (owner 2026-10-21).
  const [side, setSide] = useState({ id: 0, right: false })
  if (open && side.id !== open.id) setSide({ id: open.id, right: shown && !closing && side.id !== 0 ? side.right : trip })

  return (
    <>
      {shown ? (
        <Panel key={shown.id} place={shown.place} right={side.right} closing={closing} />
      ) : (
        !trip &&
        !choosing && (
          <button type="button" className="map-search-button glass" onClick={() => openSearch()}>
            <SearchGlyph />
            <span>{words.whereTo}</span>
          </button>
        )
      )}
      <Confirmation trip={trip} />
    </>
  )
}

function Panel({
  place,
  right,
  closing,
}: {
  place: Parameters<typeof openSearch>[0]
  right: boolean
  closing: boolean
}) {
  const text = useText()
  const words = useMapWords()
  const [query, setQuery] = useState('')
  const typing = useKeyboard((state) => state.field?.id === FIELD)
  const route = useLive((state) => state.route !== null)
  return (
    <div className={`map-search glass${right ? ' right' : ''}${typing ? ' typing' : ''}${closing ? ' closing' : ''}`}>
      <div className="map-search-top">
        <TextField
          id={FIELD}
          value={query}
          onChange={setQuery}
          returnKind="search"
          hint={route ? words.alongRoute : words.whereTo}
          label={text.search}
          icon={<SearchGlyph />}
        />
        <button type="button" className="map-search-close" aria-label={text.close} onClick={closeSearch}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m7 7 10 10M17 7 7 17" />
          </svg>
        </button>
      </div>
      <div className="destinations">
        <Destinations
          query={query}
          field={FIELD}
          place={place}
          onDone={(message) => {
            closeSearch()
            say(message)
          }}
        />
      </div>
    </div>
  )
}

/** The word that the game took a change, over the map for a moment. */
function Confirmation({ trip }: { trip: boolean }) {
  const said = useConfirmation((state) => state.said)
  useEffect(() => {
    if (!said) return
    const timer = setTimeout(() => useConfirmation.setState({ said: null }), CONFIRMATION_MS)
    return () => clearTimeout(timer)
  }, [said])
  if (!said) return null
  return (
    <div key={said.id} className={trip ? 'map-confirmation glass trip' : 'map-confirmation glass'} role="status">
      {/* In a part of its own: what's on a glass comes and goes with it (liquidGlass.css). */}
      <span>{said.text}</span>
    </div>
  )
}
