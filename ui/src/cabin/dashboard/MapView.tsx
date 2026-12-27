import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { useDrive } from '../apps/truck/drive'
import { useShallow } from 'zustand/react/shallow'
import { formatGameTime, formatTripDistance, formatTripTime, roadSpeed } from '../../shared/format'
import { hvtMapMessage } from '../maps/blockedMap'
import { GuidanceCard } from '../maps/GuidanceCard'
import { DashboardMapControls, MapControls } from '../maps/MapControls'
import { MapSearch } from '../maps/MapSearch'
import { ChooseOnMap } from '../maps/ChooseOnMap'
import { useMapBrowsing } from '../maps/liveMap'
import { useMapPanel } from '../maps/mapPanel'
import { TripSheet } from '../maps/TripSheet'
import { nextStop } from '../maps/nextStop'
import { useMapData } from '../maps/mapData'
import { RoadMap } from '../maps/RoadMap'
import { legLeftOf } from '../maps/routeDistance'
import { useClockStyle } from '../state/hooks'
import { useLive } from '../state/store'
import { useText } from '../state/text'
import './map.css'
import { cabClock } from '../../shared/host'

/**
 * The map tile (Dashboard and the Maps app): the live map following the truck (with the game's GPS route),
 * the trip's arrival, time and distance left while there's a route, the road's speed limit and the live
 * speed; in the Maps app, turn-by-turn over the map (the Dashboard has its own widget for it), and the trip as a sheet
 * that opens to its stops, turns and other ways (TripSheet.tsx). Without map
 * data it shows a drawn stand-in map (dark or daytime, following the appearance) tilted like CarPlay's
 * driving view. `interactive` (the Maps app): the player can move the map, with its buttons; on the
 * Dashboard, it only zooms (its buttons fading while unused).
 * On a map TruckPlay doesn't allow (by HVT), it says so instead, in the game's language.
 */
export function MapView({ interactive = false }: { interactive?: boolean }) {
  const speed = useLive((state) => (state.telemetry ? roadSpeed(state.telemetry.speed, state.mph) : 0))
  const limit = useLive((state) => (state.telemetry ? roadSpeed(state.telemetry.navigationSpeedLimit, state.mph) : 0))
  const data = useMapData()
  const hvtMap = useLive((state) => state.hvtMap)
  const chosen = useLive((state) => state.chosenLanguage)
  const text = useText()
  const unit = useLive((state) => (state.telemetry ? (state.mph ? 'mph' : 'km/h') : null))
  const trip = useLive((state) => (state.telemetry?.navigationDistance ?? 0) > 0)
  const browsing = useMapBrowsing((state) => state.browsing)
  const choosing = useMapPanel((state) => state.choosing)

  if (hvtMap) {
    return (
      <div className="map-tile map-blocked">
        <svg className="map-blocked-glyph" viewBox="0 0 24 24" aria-hidden>
          <path d="M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5-5.5 2.5Z" />
          <path d="M9 4v13.5M15 6.5V20M3 3l18 18" />
        </svg>
        <p>{hvtMapMessage(chosen ?? 'en_us')}</p>
      </div>
    )
  }

  // Layered so the Dashboard's map grows and shrinks by transforms alone (dashboard.css): the tile and its clip
  // stand still, the window (the map's right edge, its zoom pair) slides, the content (the map, centred in what
  // shows of it) slides against it, and the speeds against it all the way, standing still; its shadow in two
  // parts, the left one still, the rest sliding. In the Maps app, all of them simply the tile.
  return (
    <div className="map-tile">
      <div className="map-shadow map-shadow-left" aria-hidden />
      <div className="map-shadow-clip" aria-hidden>
        <div className="map-shadow map-shadow-moving" />
      </div>
      <div className="map-clip">
        <div className="map-window">
          <div className="map-content">
            {data ? (
              <RoadMap data={data} interactive={interactive} />
            ) : (
              data === null && (
                <>
                  <div className="map-plane map-dark" />
                  <div className="map-plane map-light" />
                  <div className="puck" aria-hidden>
                    <svg viewBox="0 0 24 24" width="22" height="22">
                      <path d="M12 3 19 20l-7-4-7 4Z" fill="#fff" />
                    </svg>
                  </div>
                </>
              )
            )}
            <div className={interactive && browsing ? 'map-shade clear' : 'map-shade'} />
            {!interactive && <TripPill />}
          </div>
          <div className="map-still">
            <div className={interactive ? 'speed-stack corner' : 'speed-stack'}>
              {!interactive && <RestSoon />}
              {!interactive && <LowFuel />}
              {limit > 0 && (
                <div
                  className={limit >= 100 ? 'speed-limit three-digits' : 'speed-limit'}
                  aria-label={text.speedLimit(limit)}
                >
                  {limit}
                </div>
              )}
              {interactive
                ? unit && (
                    <div className={`speed-pill${limit > 0 && speed > limit ? ' over' : ''}`}>
                      <b>{speed}</b>
                      <span>{unit}</span>
                    </div>
                  )
                : speed > 0 && (
                    <div className={`speed-badge${limit > 0 && speed > limit ? ' over' : ''}`}>{speed}</div>
                  )}
            </div>
            {interactive && (
              <div className="map-hints">
                <RestSoon />
                <LowFuel />
              </div>
            )}
          </div>
          {interactive && <GuidanceCard variant="banner" />}
          {data && interactive && <MapControls />}
          {data && interactive && <ChooseOnMap />}
          {interactive && trip && !choosing && <TripSheet />}
          {data && !interactive && <DashboardMapControls />}
          {data && interactive && <MapSearch trip={trip} />}
        </div>
      </div>
    </div>
  )
}

/** From how long before a rest's due it's shown, and from when it's urgent (game minutes). */
const REST_SOON = 90
const REST_VERY_SOON = 30

/** The driver must rest soon: how long there's left, over the speed. */
function RestSoon() {
  const left = useDrive(({ vehicle, helpers }) =>
    helpers.reminders && vehicle?.restKnown && vehicle.restIn <= REST_SOON ? Math.max(0, vehicle.restIn) : null,
  )
  if (left === null) return null
  return (
    <div className={left <= REST_VERY_SOON ? 'fuel-low very' : 'fuel-low'} role="status" aria-label="Rest soon">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
        <path
          d="M3 5v14M3 15h18v4M21 15v-2a3 3 0 0 0-3-3h-7v5M7 11.5a1.5 1.5 0 1 0 0-.1"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}
    </div>
  )
}

/** The least between the arrival pill and what stands beside it, px. */
const PILL_GAP = 10

/** Whether the arrival pill has no room between the speed and the zoom pair, the way it reads now (`words`: another
 * width): it goes to the top then (map.css `high`), on the Dashboard's map. */
function usePillPlace(words: string | undefined): [RefObject<HTMLDivElement | null>, boolean] {
  const pill = useRef<HTMLDivElement>(null)
  const [high, setHigh] = useState(false)
  useLayoutEffect(() => {
    const element = pill.current
    const map = element?.closest<HTMLElement>('.map-tile')
    if (!element || !map) return
    const place = () => {
      const [own, left, right] = [
        element,
        map.querySelector('.speed-stack'),
        map.querySelector('.map-controls'),
      ].map((each) => each?.getBoundingClientRect())
      if (!own) return
      // Where it is along the bottom, wherever it stands now: centred either way.
      const over = (left && left.width > 0 && own.left < left.right + PILL_GAP) || (right && right.width > 0 && own.right > right.left - PILL_GAP)
      setHigh(Boolean(over))
    }
    place()
    const sized = new ResizeObserver(place)
    sized.observe(map)
    sized.observe(element)
    return () => sized.disconnect()
  }, [words])
  return [pill, high]
}

/** From how far the fuel left goes (km, as the game counts it) it's shown, and from how far it's urgent. */
const FUEL_LOW_KM = 200
const FUEL_VERY_LOW_KM = 80

/** Little fuel left: how far it goes, over the speed, from 200 km down; red from 80. */
function LowFuel() {
  const text = useText()
  const range = useLive((state) => {
    const telemetry = state.telemetry
    // No range yet (the game works it out as the truck drives), or an electric truck's: nothing to say.
    if (!telemetry || telemetry.fuelRange <= 0 || telemetry.fuelRange > FUEL_LOW_KM) return null
    return Math.round(telemetry.fuelRange / 5) * 5
  })
  const mph = useLive((state) => state.mph)
  if (range === null) return null
  return (
    <div className={range <= FUEL_VERY_LOW_KM ? 'fuel-low very' : 'fuel-low'} role="status">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
        <path
          d="M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16Zm2.5-11h5V5.5h-5ZM16 8l3 3v7a1 1 0 0 1-2 0v-4h-2"
          fill="currentColor"
          fillRule="evenodd"
        />
      </svg>
      {formatTripDistance(range * 1000, text.decimal, mph)}
    </div>
  )
}

/**
 * The trip, while the game's GPS has a route: when the truck arrives (on the game's clock), the time and
 * the distance left, as the game itself counts them (its time scale and its map's scale, so the same as
 * its own GPS shows). With a stop of the player's ahead, the time to it first ("30 min | 3 h 5 min"), the
 * next one's only, the one after once it's reached (owner 2026-10-21).
 */
function TripPill() {
  const text = useText()
  const clock = useClockStyle()
  const trip = useLive(
    useShallow((state) => {
      const telemetry = state.telemetry
      if (!telemetry || telemetry.navigationDistance <= 0) return null
      const minutes = telemetry.navigationTime / 60
      const stop = state.route
        ? nextStop(
            state.routeStops,
            state.route.distances,
            state.routeNext,
            telemetry.navigationDistance,
            telemetry.navigationTime,
            legLeftOf(state.route.nodes, state.routeNext, [telemetry.x, telemetry.z]),
          )
        : null
      const total = formatTripTime(minutes, text)
      return [
        formatGameTime(Math.round(cabClock(telemetry, state.clockShift) + minutes), clock),
        stop ? `${formatTripTime(stop.minutes, text)} | ${total}` : total,
        formatTripDistance(telemetry.navigationDistance, text.decimal, state.mph),
      ]
    }),
  )
  const [pill, high] = usePillPlace(trip?.join())
  if (!trip) return null
  const [arrival, time, distance] = trip
  return (
    <div ref={pill} className={high ? 'eta-pill glass high' : 'eta-pill glass'}>
      <b>{arrival}</b> {text.arrival} <span className="dot">·</span> {time} <span className="dot">·</span> {distance}
    </div>
  )
}
