import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { cabClock } from '../../shared/host'
import { formatTripDistance, formatTripTime } from '../../shared/format'
import { useDrive } from '../apps/truck/drive'
import { stopsAhead } from '../assistant/stops'
import { formatDeadline } from '../dashboard/destination'
import { SearchGlyph } from '../keyboard/glyphs'
import { useClockStyle } from '../state/hooks'
import { useLive } from '../state/store'
import { useText } from '../state/text'
import { say } from './confirmation'
import { BackGlyph, Chevron } from './Destinations'
import { instructionFor } from './instruction'
import type { Step } from './guidance'
import { lookAt } from './liveMap'
import { useMapData, useMapScale } from './mapData'
import { ManeuverGlyph } from './ManeuverGlyph'
import { openSearch, useMapPanel } from './mapPanel'
import { nextStop } from './nextStop'
import { PinGlyph, PlaceBadge } from './PlaceBadge'
import { type Destination, nameOf, usePlaces } from './places'
import { metresBetween, toLngLat } from './projection'
import type { Point } from './route'
import { changeRoute, removeStop } from './routeChange'
import { legLeftOf, routeAhead } from './routeDistance'
import { answerText, RouteChoices, useRouteOffer } from './RouteOffer'
import { type TripNote, tripNotes } from './tripNotes'
import { kindName, useMapWords } from './words'

type View = 'menu' | 'stops' | 'steps' | 'routes'

/**
 * The trip, over the Maps app's bottom left while the game's GPS has a route: when the truck arrives, the time and the
 * distance left. Pressed, it opens to what can be done with the route: its stops, a search along it, its turns, other ways
 * there, and its end.
 */
export function TripSheet() {
  const [view, setView] = useState<View | null>(null)
  const words = useMapWords()
  const searching = useMapPanel((state) => state.search !== null)
  // The search has the player now: the trip goes back to its figures.
  const [wasSearching, setWasSearching] = useState(searching)
  if (searching !== wasSearching) {
    setWasSearching(searching)
    if (searching) setView(null)
  }
  return (
    <section className="trip-sheet glass" data-open={view ? '' : undefined} data-view={view ?? undefined}>
      <button
        type="button"
        className="trip-head"
        aria-label={words.options}
        aria-expanded={view !== null}
        onClick={() => setView(view ? null : 'menu')}
      >
        <span className="trip-handle" aria-hidden />
        <TripFigures />
        {view === null && <Notes worst />}
      </button>
      {view === null && !searching && <NextStops />}
      {view && (
        <div key={view} className="trip-body">
          {view === 'menu' && <Menu onView={setView} />}
          {view === 'stops' && <Stops onBack={() => setView('menu')} />}
          {view === 'steps' && <Steps onBack={() => setView('menu')} />}
          {view === 'routes' && <Routes onBack={() => setView('menu')} onSet={() => setView(null)} />}
        </div>
      )}
    </section>
  )
}

/** When it arrives, the time left and the distance; and the same of the next stop, when one's ahead. */
function TripFigures() {
  const text = useText()
  const words = useMapWords()
  const clock = useClockStyle()
  const trip = useLive(
    useShallow((state) => {
      const { telemetry, route } = state
      if (!telemetry) return null
      const { navigationDistance: left, navigationTime: seconds } = telemetry
      const now = Math.round(cabClock(telemetry, state.clockShift))
      const stop = route
        ? nextStop(
            state.routeStops,
            route.distances,
            state.routeNext,
            left,
            seconds,
            legLeftOf(route.nodes, state.routeNext, [telemetry.x, telemetry.z]),
          )
        : null
      return {
        arrival: formatDeadline(now + Math.round(seconds / 60), now, text.days, clock),
        time: formatTripTime(seconds / 60, words),
        distance: formatTripDistance(left, text.decimal, state.mph),
        stop: stop && `${formatTripTime(stop.minutes, words)} · ${formatTripDistance(stop.distance, text.decimal, state.mph)}`,
        stopNumber: stop ? state.routeStops.findIndex((node) => node >= state.routeNext) + 1 : 0,
      }
    }),
  )
  if (!trip) return null
  return (
    <>
      <span className="trip-figures">
        <Figure value={trip.arrival} unit={text.arrival} />
        <Figure value={trip.time} unit={words.remaining} main />
        <Figure value={trip.distance} unit={words.toGo} />
      </span>
      {trip.stop && (
        <span className="trip-next">
          <i className="stop-number">{trip.stopNumber}</i>
          {trip.stop}
        </span>
      )}
    </>
  )
}

/** What to know of the trip (tripNotes.ts); `worst`: only that the delivery will be late, always in sight. */
function Notes({ worst }: { worst?: boolean }) {
  const text = useText()
  const words = useMapWords()
  const vehicle = useDrive((state) => state.vehicle)
  // As they read: told again only as that changes.
  const said = useLive((state) => {
    const { telemetry, job, mph } = state
    if (!telemetry) return '[]'
    const notes = tripNotes(telemetry, job, vehicle, mph, words, text.decimal)
    return JSON.stringify(worst ? notes.filter(({ of, tone }) => of === 'delivery' && tone === 'bad') : notes)
  })
  const notes = useMemo(() => JSON.parse(said) as TripNote[], [said])
  if (notes.length === 0) return null
  return (
    <span className="trip-notes">
      {notes.map(({ of, tone, text }) => (
        <span key={of} className="trip-note" data-tone={tone}>
          <i aria-hidden />
          {text}
        </span>
      ))}
    </span>
  )
}

/** How far the trip is when the next stops are looked for again (metres as the game counts them). */
const LOOKED_EVERY = 2000

/** The next gas and the next place to rest along the route, each a press from its card, to stop there. */
function NextStops() {
  const text = useText()
  const places = usePlaces()
  const scale = useMapScale()
  const mph = useLive((state) => state.mph)
  const route = useLive((state) => state.route)
  const step = useLive((state) => Math.round((state.telemetry?.navigationDistance ?? 0) / LOOKED_EVERY))
  const next = useMemo(() => {
    const { telemetry, routeNext } = useLive.getState()
    if (!route || !telemetry || !places) return []
    return (['fuel', 'parking'] as const).flatMap((kind) => {
      const [first] = stopsAhead(places, kind, route.nodes, routeNext, [telemetry.x, telemetry.z])
      return first ? [first] : []
    })
    // `step` stands for how far the truck has come.
  }, [route, places, step])
  if (next.length === 0) return null
  return (
    <div className="trip-stops">
      {next.map(({ place, along }) => (
        <button
          key={place.kind}
          type="button"
          aria-label={`${kindName(place.kind, text)}, ${formatTripDistance(along * scale, text.decimal, mph)}`}
          onClick={() => openSearch(place)}
        >
          <PlaceBadge kind={place.kind} />
          <span>{formatTripDistance(along * scale, text.decimal, mph)}</span>
        </button>
      ))}
    </div>
  )
}

function Figure({ value, unit, main }: { value: string; unit: string; main?: boolean }) {
  return (
    <span className={main ? 'trip-figure main' : 'trip-figure'}>
      <b>{value}</b>
      <span>{unit}</span>
    </span>
  )
}

function Menu({ onView }: { onView(view: View): void }) {
  const text = useText()
  const words = useMapWords()
  const job = useLive((state) => state.job !== null)
  const [problem, setProblem] = useState<string | null>(null)
  const [ending, setEnding] = useState(false)
  return (
    <>
      <Notes />
      <div className="trip-rows">
        <Row icon={<StopsGlyph />} label={words.manageStops} onPress={() => onView('stops')} />
        <Row icon={<SearchGlyph />} label={words.alongRoute} onPress={() => openSearch()} />
        <Row icon={<SignGlyph />} label={words.directions} onPress={() => onView('steps')} />
        <Row icon={<RoutesGlyph />} label={words.routes} onPress={() => onView('routes')} />
      </div>
      {problem && <p className="destinations-note error">{problem}</p>}
      {/* A job's route is the job's: it ends with it. */}
      {!job && (
        <button
          type="button"
          className="trip-end"
          disabled={ending}
          onClick={async () => {
            setEnding(true)
            const answer = await changeRoute('end')
            setEnding(false)
            if (answer === 'done') say(text.destinations.done.end)
            else setProblem(answerText(answer, text))
          }}
        >
          {text.destinations.endRoute}
        </button>
      )}
    </>
  )
}

function Row({ icon, label, onPress }: { icon: ReactNode; label: string; onPress(): void }) {
  return (
    <button type="button" className="trip-row" onClick={onPress}>
      <span className="trip-row-icon">{icon}</span>
      <span className="trip-row-label">{label}</span>
      <Chevron />
    </button>
  )
}

function Heading({ children, onBack }: { children: string; onBack(): void }) {
  return (
    <button type="button" className="destinations-back" onClick={onBack}>
      <BackGlyph />
      {children}
    </button>
  )
}

/** How near a stop one of the map's places is taken for it, metres. */
const STOP_AT = 400

/** The place a stop is at: the one it was made for, else the nearest there. */
function placeOfStop(places: readonly Destination[], node: string | null, at: Point): Destination | null {
  const made = node && places.find((place) => place.node === node || place.also === node)
  if (made) return made
  const here = toLngLat(...at)
  let best: { place: Destination; off: number } | null = null
  for (const place of places) {
    if (place.kind === 'city') continue
    const off = metresBetween(place.at, here)
    if (off <= STOP_AT && (!best || off < best.off)) best = { place, off }
  }
  return best?.place ?? null
}

/** How far the trip is when the lists' distances are worked out again: not with every metre. */
const LIST_STEP = 250

/** How far along the route each node of it is, for a list: worked out again now and then. */
function useAlong(): ((node: number) => number) | null {
  const route = useLive((state) => state.route)
  const next = useLive((state) => state.routeNext)
  const step = useLive((state) => Math.round((state.telemetry?.navigationDistance ?? 0) / LIST_STEP))
  return useMemo(() => {
    const { telemetry } = useLive.getState()
    if (!route || !telemetry) return null
    const legLeft = legLeftOf(route.nodes, next, [telemetry.x, telemetry.z])
    return (node) => routeAhead(route.distances, next, node, telemetry.navigationDistance, legLeft)
    // `step` stands for the distance left.
  }, [route, next, step])
}

function Stops({ onBack }: { onBack(): void }) {
  const text = useText()
  const words = useMapWords()
  const places = usePlaces()
  const mph = useLive((state) => state.mph)
  const { route, stops, nodes, end, next, job } = useLive(
    useShallow((state) => ({
      route: state.route,
      stops: state.routeStops,
      nodes: state.routeStopNodes,
      end: state.routeEnd,
      next: state.routeNext,
      job: state.job !== null,
    })),
  )
  const along = useAlong()
  const labels = useMapData()?.labels
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const nameAt = (node: string | null, at: Point | undefined): { name: string; detail: string | null } => {
    const place = at && places ? placeOfStop(places, node, at) : null
    if (!place) return { name: text.mapPoint, detail: null }
    const kind = kindName(place.kind, text)
    const name = nameOf(place, kind)
    return { name, detail: [kind !== name ? kind : null, place.city !== name ? place.city : null].filter(Boolean).join(' · ') }
  }
  const last = route ? route.nodes.length - 1 : 0
  const rows = useMemo(
    () => ({
      stops: stops.map((index, at) => ({ index, at, ...nameAt(nodes[at] ?? null, route?.nodes[index]?.position) })),
      end: nameAt(end, route?.nodes[last]?.position),
    }),
    [stops, nodes, end, route, places, labels, text],
  )
  const distance = (node: number) => (along ? formatTripDistance(along(node), text.decimal, mph) : '')

  const remove = async (at: number) => {
    setBusy(true)
    setProblem(null)
    const answer = await removeStop(
      // Those behind the truck are done with: they'd only send it back.
      nodes.filter((_, index) => stops[index] >= next),
      at - stops.filter((index) => index < next).length,
      end,
      job,
    )
    setBusy(false)
    if (answer === 'done') say(words.stopRemoved)
    else setProblem(answerText(answer, text))
  }

  const ahead = rows.stops.filter(({ index }) => index >= next)
  return (
    <>
      <Heading onBack={onBack}>{words.manageStops}</Heading>
      <div className="trip-rows scrolls">
        {ahead.length === 0 && <p className="destinations-note">{words.noStops}</p>}
        {ahead.map(({ index, at, name, detail }) => (
          <div key={at} className="trip-row stop">
            <button type="button" className="trip-stop" onClick={() => route && lookAt(route.nodes[index].position)}>
              <i className="stop-number">{at + 1}</i>
              <span className="destination-text">
                <span className="destination-name">{name}</span>
                <span className="destination-detail">{[detail, distance(index)].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
            <button
              type="button"
              className="trip-remove"
              aria-label={text.youtube.forget}
              disabled={busy}
              onClick={() => remove(at)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m7 7 10 10M17 7 7 17" />
              </svg>
            </button>
          </div>
        ))}
        <div className="trip-row stop">
          <button type="button" className="trip-stop" onClick={() => route && lookAt(route.nodes[last].position)}>
            <span className="place-badge point">
              <PinGlyph />
            </span>
            <span className="destination-text">
              <span className="destination-name">{rows.end.name}</span>
              <span className="destination-detail">
                {[rows.end.detail || text.destination, distance(last)].filter(Boolean).join(' · ')}
              </span>
            </span>
          </button>
        </div>
      </div>
      {problem && <p className="destinations-note error">{problem}</p>}
      <button type="button" className="trip-add" onClick={() => openSearch()}>
        {text.destinations.addStop}
      </button>
    </>
  )
}

/** The most turns listed: hours of driving. */
const STEPS_SHOWN = 60

function Steps({ onBack }: { onBack(): void }) {
  const text = useText()
  const words = useMapWords()
  const mph = useLive((state) => state.mph)
  const route = useLive((state) => state.route)
  const next = useLive((state) => state.routeNext)
  const along = useAlong()
  const steps = useMemo(() => {
    if (!route) return []
    const turns = route.maneuvers
      .filter((maneuver) => maneuver.node >= next - 1)
      .slice(0, STEPS_SHOWN)
      .map((maneuver) => ({ node: maneuver.node, step: { kind: 'turn', maneuver } as Step }))
    return [...turns, { node: route.nodes.length - 1, step: { kind: 'arrive' } as Step }]
  }, [route, next])
  return (
    <>
      <Heading onBack={onBack}>{words.directions}</Heading>
      <div className="trip-rows scrolls">
        {steps.map(({ node, step }, index) => (
          <button
            key={`${node}:${index}`}
            type="button"
            className="trip-row step"
            onClick={() => route?.nodes[node] && lookAt(route.nodes[node].position)}
          >
            <ManeuverGlyph step={step} size={40} />
            <span className="destination-text">
              <span className="destination-name">
                {along ? formatTripDistance(along(node), text.decimal, mph) : ''}
              </span>
              <span className="destination-detail">{instructionFor(step, text)}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  )
}

/** Other ways to where the route goes, to look at on the map and take one. */
function Routes({ onBack, onSet }: { onBack(): void; onSet(): void }) {
  const text = useText()
  const words = useMapWords()
  const { job, end, stops } = useLive(
    useShallow((state) => ({
      job: state.job !== null,
      end: state.routeEnd,
      stops: state.routeStops.some((node) => node >= state.routeNext),
    })),
  )
  const offer = useRouteOffer((message) => {
    say(message)
    onSet()
  })
  const [none, setNone] = useState(false)
  const allowed = !job && !stops
  useEffect(() => {
    if (!allowed) return
    if (!end) {
      setNone(true)
      return
    }
    setNone(false)
    offer.offer(end).then((any) => setNone(!any))
    // Once, as it opens: the routes offered stay as they are while the player looks at them.
  }, [allowed])
  return (
    <>
      <Heading onBack={onBack}>{words.routes}</Heading>
      {!allowed && <p className="destinations-note">{job ? words.onJobRoutes : words.stopsRoutes}</p>}
      {allowed && none && <p className="destinations-note">{words.noOtherWay}</p>}
      {allowed && offer.offered === 'finding' && <p className="destinations-note">{text.destinations.finding}</p>}
      {offer.problem && (
        <p key={offer.problem.id} className="destination-problem" role="status">
          {offer.problem.text}
        </p>
      )}
      <RouteChoices offer={offer} />
    </>
  )
}

const LINE = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function StopsGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M10 6h9M10 12h9M10 18h9M5 6h.01M5 12h.01M5 18h.01" {...LINE} />
    </svg>
  )
}

function SignGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 21v-7M12 6V3M5 6h11l3.5 4-3.5 4H5Z" {...LINE} />
    </svg>
  )
}

/** A way winding from one place to another. */
export function RoutesGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="5.5" cy="18.5" r="2.4" {...LINE} />
      <circle cx="18.5" cy="5.5" r="2.4" {...LINE} />
      <path d="M8 18.5h7.2a3.3 3.3 0 0 0 0-6.6H8.8a3.2 3.2 0 0 1 0-6.4H16" {...LINE} />
    </svg>
  )
}
