import type { DestinationKind, NamedKind } from './places'
import { useLanguage, useText, type Strings } from '../state/text'

/** What the map says that TruckPlay's translations have no words for: English, but where another language has something
 * that says the same. */
export interface MapWords {
  whereTo: string
  chooseOnMap: string
  manageStops: string
  alongRoute: string
  directions: string
  routes: string
  remaining: string
  toGo: string
  wholeRoute: string
  options: string
  moveMap: string
  choose: string
  cancel: string
  noRoad: string
  noStops: string
  stopRemoved: string
  noOtherWay: string
  onJobRoutes: string
  stopsRoutes: string
  near(city: string): string
  /** The time left (formatTripTime). */
  minutes(minutes: number): string
  hours(hours: number, minutes: string): string
}

const ENGLISH: MapWords = {
  whereTo: 'Where to?',
  chooseOnMap: 'Choose on map',
  manageStops: 'Manage stops',
  alongRoute: 'Search along route',
  directions: 'Directions',
  routes: 'Routes',
  remaining: 'remaining',
  toGo: 'to go',
  wholeRoute: 'Show the whole route',
  options: 'Route options',
  moveMap: 'Move the map so the pin is where you want to go',
  choose: 'Choose',
  cancel: 'Cancel',
  noRoad: 'There’s no road near there',
  noStops: 'No stops on this route yet',
  stopRemoved: 'Stop removed',
  noOtherWay: 'No other way found',
  onJobRoutes: 'On a job, the game chooses the way',
  stopsRoutes: 'Take the stops off the route to choose another way',
  near: (city) => `Near ${city}`,
  minutes: (minutes) => `${minutes} min`,
  hours: (hours, minutes) => `${hours} h ${Number(minutes)} min`,
}

const words = new Map<Strings, MapWords>()

export function useMapWords(): MapWords {
  const text = useText()
  const english = useLanguage().startsWith('en')
  if (english) return ENGLISH
  let own = words.get(text)
  if (!own) {
    own = { ...ENGLISH, whereTo: text.searchPlaces, alongRoute: text.destinations.alongRoute, near: (city) => city, minutes: text.minutes, hours: text.hours }
    words.set(text, own)
  }
  return own
}

/** What a place is, in the player's language. */
export function kindName(kind: DestinationKind, text: Strings): string {
  return kind === 'point' ? text.mapPoint : text.destinations.kinds[kind as NamedKind]
}
