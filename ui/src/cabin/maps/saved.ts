import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { keptStorage } from '../state/keptStorage'
import type { Destination } from './places'
import { validPlaces } from './recents'

/** The most places saved. */
const SAVED = 20

/** The places the player saved (a place's card, Save), newest first. */
export const useSaved = create<{ places: Destination[] }>()(
  persist(() => ({ places: [] as Destination[] }), {
    name: 'truckplay.saved',
    version: 1,
    storage: keptStorage(),
    merge: (stored, current) => ({ ...current, places: validPlaces((stored as { places?: unknown })?.places, SAVED) }),
  }),
)

const same = (a: Destination, b: Destination) => a.node === b.node && a.kind === b.kind

export const isSaved = (places: readonly Destination[], place: Destination) => places.some((each) => same(each, place))

export function toggleSaved(place: Destination): void {
  const { places } = useSaved.getState()
  useSaved.setState({
    places: isSaved(places, place) ? places.filter((each) => !same(each, place)) : [place, ...places].slice(0, SAVED),
  })
}
