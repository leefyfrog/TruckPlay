import { create } from 'zustand'
import { nearestCity } from '../dashboard/destination'
import { chooseOnLiveMap, liveMapCentre } from './liveMap'
import { loadMapData } from './mapData'
import { type Destination, loadPlaces } from './places'
import { metresBetween, toLngLat } from './projection'
import { nearestRoad } from './routeChange'

/**
 * What's open over the Maps app's map: the search panel ("Where to?", MapSearch.tsx), with a place's card straight away
 * where one was tapped or chosen on the map; or the choosing itself (ChooseOnMap.tsx). One at a time.
 */
interface MapPanel {
  search: { place: Destination | null; id: number } | null
  choosing: boolean
}

export const useMapPanel = create<MapPanel>()(() => ({ search: null, choosing: false }))

let nextId = 1

export function openSearch(place: Destination | null = null) {
  chooseOnLiveMap(false)
  useMapPanel.setState({ search: { place, id: nextId++ }, choosing: false })
}

export function closeSearch() {
  useMapPanel.setState({ search: null })
}

export function startChoosing() {
  useMapPanel.setState({ search: null, choosing: true })
  chooseOnLiveMap(true)
}

export function stopChoosing() {
  useMapPanel.setState({ choosing: false })
  chooseOnLiveMap(false)
}

/** The Maps app gone: nothing is left open for the next time. */
export function clearMapPanel() {
  chooseOnLiveMap(false)
  useMapPanel.setState({ search: null, choosing: false })
}

/** How near one of the map's places a point is taken for it, metres. */
const AT_PLACE = 60

/** A point of the map (metres) as somewhere to go: the road nearest it, near which city; `null` without a road. */
export async function pointAt([x, z]: [number, number]): Promise<Destination | null> {
  const road = await nearestRoad(x, z)
  if (!road) return null
  const city = nearestCity(road.at, (await loadMapData())?.labels ?? [])
  return { kind: 'point', city: city ?? undefined, at: toLngLat(...road.at), node: road.node }
}

/** The place in the middle of the map, while choosing: one of the map's own if the pin is right on it. */
export async function chosenOnMap(): Promise<Destination | null> {
  const centre = liveMapCentre()
  if (!centre) return null
  return (await placeAt(toLngLat(...centre), null, AT_PLACE)) ?? pointAt(centre)
}

/** The map's place nearest `at` (lng, lat) within `within` metres, one of `kind` first. */
export async function placeAt(
  at: [number, number],
  kind: string | null,
  within: number,
): Promise<Destination | null> {
  const url = (await loadMapData())?.places
  const places = url ? await loadPlaces(url) : null
  let best: { place: Destination; score: number } | null = null
  for (const place of places ?? []) {
    if (place.kind === 'city') continue
    const off = metresBetween(place.at, at)
    if (off > within) continue
    const score = off + (kind && place.kind !== kind ? within : 0)
    if (!best || score < best.score) best = { place, score }
  }
  return best?.place ?? null
}
