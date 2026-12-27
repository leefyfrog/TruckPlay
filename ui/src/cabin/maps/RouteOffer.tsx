import { useEffect, useMemo, useRef, useState } from 'react'
import { formatTripDistance, formatTripTime } from '../../shared/format'
import type { PlannedRoute, RouteAnswer } from '../../shared/host'
import { useLive } from '../state/store'
import { type Strings, useText } from '../state/text'
import { showOfferedRoutes, showTraffic } from './liveMap'
import { useMapScale } from './mapData'
import { followRoute, planRoutes } from './routeChange'
import { corridorOf, trafficAlong } from './traffic'
import { useMapWords } from './words'
import { setRouteCorridor, useTruckersMp } from './truckersmp'

type Offered = { id: number; routes: PlannedRoute[]; picked: number } | 'finding' | null

export interface RouteOffer {
  offered: Offered
  /** The game is being handed the one picked. */
  asking: boolean
  /** Why the game didn't take it; each answer anew (a second press shows it again). */
  problem: { text: string; id: number } | null
  /** Plans the routes to a map node: whether there are any. */
  offer(node: string, also?: string): Promise<boolean>
  pick(index: number): void
  start(): Promise<void>
  fail(answer: RouteAnswer): void
  clear(): void
}

/**
 * The routes to a place, offered on the map and in a list (RouteChoices) before one's taken: TruckPlay's own, the one picked
 * then handed to the game's GPS (PLAN.md: Navigation plan, B). `onSet`: the game has it, with what to tell the player.
 */
export function useRouteOffer(onSet: (message: string) => void): RouteOffer {
  const text = useText()
  const [offered, setOffered] = useState<Offered>(null)
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<RouteOffer['problem']>(null)
  const alive = useRef(true)
  // The routes offered go from the map with the card, their traffic with them.
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      hide()
    }
  }, [])

  const fail = (answer: RouteAnswer) =>
    setProblem((last) => ({ text: answerText(answer, text), id: (last?.id ?? 0) + 1 }))
  const offer = async (node: string, also?: string) => {
    setProblem(null)
    setOffered('finding')
    const { id, routes } = await planRoutes(node, also)
    if (!alive.current) return false
    setOffered(routes.length > 0 ? { id, routes, picked: 0 } : null)
    return routes.length > 0
  }
  const pick = (index: number) =>
    setOffered((shown) => (typeof shown === 'object' && shown !== null ? { ...shown, picked: index } : shown))

  // Their lines: straight through their map nodes, then along the roads and junctions as the route after Go once the
  // host has read those (owner 2026-10-31: "too harsh, sometimes out of the road").
  const offeredLines = useLive((state) => state.offeredLines)
  const lines = useMemo(() => {
    if (typeof offered !== 'object' || offered === null) return []
    const drawn = offeredLines?.id === offered.id ? offeredLines.lines : []
    return offered.routes.map((route, index) => drawn[index] ?? route.line)
  }, [offered, offeredLines])
  // On the map as they're offered or another is picked, once the card has its narrower Directions width (the
  // map frames them beside it); a line tapped there picks it too.
  useEffect(() => {
    if (typeof offered !== 'object' || offered === null) return
    showOfferedRoutes(lines, offered.picked, pick)
  }, [offered, lines])
  // TruckersMP: the traffic on the route previewed, from the other players along it (its corridor read every
  // few seconds), anew with each read of them.
  useEffect(() => {
    if (typeof offered !== 'object' || offered === null) return
    setRouteCorridor(corridorOf(lines[offered.picked] ?? []))
  }, [offered, lines])
  const playersAlong = useTruckersMp((state) => state.along)
  useEffect(() => {
    if (typeof offered !== 'object' || offered === null) return
    showTraffic(trafficAlong(lines[offered.picked] ?? [], playersAlong))
  }, [offered, lines, playersAlong])

  const start = async () => {
    if (typeof offered !== 'object' || offered === null) return
    setAsking(true)
    setProblem(null)
    const { follows, answer } = await followRoute(offered.id, offered.picked)
    if (!alive.current) return
    setAsking(false)
    if (follows || answer === 'ownWay') {
      hide()
      onSet(follows ? text.destinations.done.go : text.destinations.ownWay)
    } else {
      fail(answer as RouteAnswer)
    }
  }
  const clear = () => {
    hide()
    setOffered(null)
    setProblem(null)
  }
  return { offered, asking, problem, offer, pick, start, fail, clear }
}

function hide() {
  showOfferedRoutes([], null)
  showTraffic([])
  setRouteCorridor(null)
}

/** The routes offered, in a list: the one in focus carries Go in its own row (owner 2026-10-21), moving to whichever is
 * previewed. */
export function RouteChoices({ offer }: { offer: RouteOffer }) {
  const text = useText()
  const words = useMapWords()
  const scale = useMapScale()
  const mph = useLive((state) => state.mph)
  const { offered, asking, pick, start } = offer
  if (typeof offered !== 'object' || offered === null) return null
  return (
    <div className="directions">
      {offered.routes.map((route, index) => (
        <div key={index} className="direction" data-picked={index === offered.picked || undefined}>
          <button type="button" className="direction-pick" onClick={() => pick(index)}>
            <span className="direction-time">{formatTripTime((route.seconds * scale) / 60, words)}</span>
            <span className="direction-detail">
              {text.destinations.plans[route.plan]} · {formatTripDistance(route.length * scale, text.decimal, mph)}
            </span>
          </button>
          {index === offered.picked && (
            <button type="button" className="direction-go" disabled={asking} onClick={start}>
              {text.destinations.go}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

/** What the game's answer means for the player, when it wasn't done. */
export function answerText(answer: RouteAnswer, text: Strings): string {
  switch (answer) {
    case 'alreadyThere':
      return text.destinations.alreadyThere
    case 'full':
      return text.destinations.full
    case 'onJob':
      return text.destinations.onJob
    case 'unsupported':
      return text.destinations.unsupported
    case 'noAnswer':
      return text.destinations.noAnswer
    case 'elevated':
      return text.destinations.elevated
    case 'noSuchNode':
    case 'unexpected':
    case 'done':
      return text.destinations.failed
  }
}
