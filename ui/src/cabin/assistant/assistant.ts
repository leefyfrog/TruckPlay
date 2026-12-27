import { create } from 'zustand'
import { type AssistantEvent, CLUSTER_VIEW_NAMES, isInHost, postToHost, type RouteAnswer } from '../../shared/host'
import type { ClockStyle } from '../../shared/format'
import { clearTimers, leftOf, minutesInWords, sleepIn, startTimer, useClock } from '../apps/clock/clock'
import { play as playStation, resumeNow as resumeRadio, toggleFavourite, useRadio } from '../apps/radio/radio'
import { resetTrip, scoreOf, setHelper, setSpoken, useDrive } from '../apps/truck/drive'
import type { MusicPlayer } from '../apps/musicWithGame'
import { unduckMusic } from '../apps/loudness'
import { nearestCity } from '../dashboard/destination'
import type { MapData } from '../maps/mapData'
import { type Destination, distanceTo, loadPlaces, nameOf, ownGarages } from '../maps/places'
import { toLngLat } from '../maps/projection'
import { useRecents } from '../maps/recents'
import { useSaved } from '../maps/saved'
import { askDetours, changeRoute } from '../maps/routeChange'
import { changeClusterTheme, nextClusterView } from '../state/clusterView'
import { isShut } from '../state/driving'
import { go, useCabin, useLive } from '../state/store'
import { nextStep, ZOOMS } from '../state/zoom'
import * as say from './answers'
import { NOBODY } from './nobody'
import { CITY_PHRASES, citiesSaid, type Intent, ownSaid, PHRASES, type Question, understand } from './commands'
import { nearestStop, pick, stopsAhead } from './stops'

/**
 * The voice assistant. Its keybind pressed (the companion's Controls), the host listens through the player's
 * microphone (crates/host assistant.rs) for one of the sentences in commands.ts; what it heard is done here, and the
 * answer shown (AssistantHud.tsx) and spoken by the host. The music here waits meanwhile. Nothing listens otherwise.
 */

type Phase = 'starting' | 'listening' | 'working' | 'answer'

export const useAssistant = create<{ shown: boolean; phase: Phase; heard: string | null; text: string }>()(() => ({
  shown: false,
  phase: 'starting',
  heard: null,
  text: '',
}))

/** What the assistant needs of the cab (told by AssistantHud.tsx and CabinApp.tsx). */
const cab: {
  map: MapData | null
  clock: ClockStyle
  players: readonly MusicPlayer[]
  press(
    action: 'playPause' | 'nextTrack' | 'previousTrack' | 'volumeUp' | 'volumeDown' | 'brightnessUp' | 'brightnessDown',
  ): void
} = { map: null, clock: { hours24: true, period: null }, players: [], press: () => undefined }

export function tellAssistant(told: Partial<typeof cab>): void {
  Object.assign(cab, told)
}

/** How long an answer stays at least, ms: the longer the text, the longer. */
const readingTime = (text: string) => 2500 + text.length * 45
/** With no word from the host for this long, the assistant gives up and lets the music back, ms. */
const GIVE_UP = 25_000

/** Whether it's listening, at work or answering now (the directions wait then). */
export function assistantBusy(): boolean {
  return useAssistant.getState().shown
}

/** The last answer, to say again. */
let lastAnswer: string | null = null

/** The request in hand: anything told of an earlier one is late. */
let current = 0
let cities: ReadonlyMap<string, string> = new Map()
let own: ReadonlyMap<string, Intent> = new Map()
let paused: MusicPlayer | null = null
let watchdog: ReturnType<typeof setTimeout> | undefined
let hiding: ReturnType<typeof setTimeout> | undefined

function musicBack(): void {
  const player = paused
  paused = null
  if (!player) return
  const live = useLive.getState()
  // The game paused or put away meanwhile: the music stays quiet, as with the game.
  if (live.telemetry?.paused || !live.gameShown || live.telemetry?.electricEnabled === false) return
  player.resumeHere()
}

function finish(after = 0): void {
  clearTimeout(watchdog)
  clearTimeout(hiding)
  current++
  musicBack()
  hiding = setTimeout(() => useAssistant.setState({ shown: false }), after)
}

/** The assistant's key pressed: it listens; pressed again meanwhile, it stops. */
export function pressAssistant(): void {
  if (!isInHost()) return
  if (current > 0 && useAssistant.getState().shown && useAssistant.getState().phase !== 'answer') {
    postToHost({ type: 'assistant', command: 'stop' })
    finish()
    return
  }
  clearTimeout(hiding)
  const id = ++current
  paused = cab.players.find((player) => player.playingHere()) ?? paused
  paused?.pauseHere()
  const names = (cab.map?.labels ?? [])
    .filter(({ kind }) => kind === 'city')
    .map((label) => label.localized ?? label.name)
  cities = citiesSaid(names)
  own = ownSaid(
    useRadio.getState().favourites.map(({ name }) => name),
    useSaved.getState().places.map((place) => nameOf(place, '')),
  )
  useAssistant.setState({ shown: true, phase: 'starting', heard: null, text: 'One moment' })
  postToHost({
    type: 'assistant',
    command: { listen: { id, phrases: [...PHRASES, ...CITY_PHRASES, ...own.keys()], cities: [...cities.keys()] } },
  })
  watch(id)
}

function watch(id: number): void {
  clearTimeout(watchdog)
  watchdog = setTimeout(() => {
    if (id === current) finish()
  }, GIVE_UP)
}

/** The host's `assistant` message. */
export function receiveAssistant(id: number, event: AssistantEvent, text?: string | null): void {
  if (id === NOBODY && event === 'spoken') unduckMusic()
  if (id !== current) return
  switch (event) {
    case 'listening':
      useAssistant.setState({ phase: 'listening', text: 'Listening' })
      break
    case 'heard':
      void act(id, text ?? '')
      break
    case 'unclear':
      answer(id, "Sorry, I didn't get that. Say, help, to hear what I can do.")
      break
    case 'silence':
      finish()
      break
    case 'noMicrophone':
      answer(
        id,
        "I can't hear your microphone. Choose it in TruckPlay's window, under Controls, and let desktop apps use it in Windows' privacy settings.",
      )
      break
    case 'noSpeech':
      answer(
        id,
        "Windows has no English speech recognition here. Add English, with Speech, in Windows' language settings.",
      )
      break
    case 'spoken':
      // Read for a while, but the music's back as the voice ends.
      clearTimeout(watchdog)
      musicBack()
      break
  }
}

/** Shows and says `text`. */
function answer(id: number, text: string): void {
  if (id !== current) return
  watch(id)
  useAssistant.setState({ shown: true, phase: 'answer', text })
  postToHost({ type: 'assistant', command: { say: { id, text } } })
  clearTimeout(hiding)
  hiding = setTimeout(() => useAssistant.setState({ shown: false }), Math.min(12_000, readingTime(text)))
}

async function act(id: number, heard: string): Promise<void> {
  const intent = understand(heard, cities, own)
  useAssistant.setState({ phase: 'working', heard, text: heard })
  watch(id)
  if (!intent) return answer(id, "Sorry, I didn't get that.")
  const reply = await carryOut(intent)
  if (id !== current) return
  if (reply === null) finish(900)
  else {
    lastAnswer = reply
    answer(id, reply)
  }
}

/** Does what's asked: what to say of it, `null` for what shows by itself. */
async function carryOut(intent: Intent): Promise<string | null> {
  switch (intent.do) {
    case 'open':
      if (isShut(intent.app)) return "That's only for when you're parked. Slow down first."
      go({ type: 'openApp', app: intent.app })
      return null
    case 'home':
      go({ type: 'showHome' })
      return null
    case 'dashboard':
      go({ type: 'showDashboard' })
      return null
    case 'music': {
      if (intent.action === 'pause') {
        // It's paused already, for the assistant: left so.
        paused = null
        return null
      }
      const was = paused
      musicBack()
      if (intent.action !== 'play') cab.press(intent.action)
      else if (!was) cab.press('playPause')
      return null
    }
    case 'radio': {
      const { station, favourites } = useRadio.getState()
      // Whatever played before it stays quiet.
      paused = null
      if (station) resumeRadio()
      else if (favourites.length > 0) playStation(favourites[0], favourites)
      else {
        go({ type: 'openApp', app: 'radio' })
        return 'Choose a station first, and next time I can play it.'
      }
      return null
    }
    case 'brightness':
      cab.press(intent.up ? 'brightnessUp' : 'brightnessDown')
      return null
    case 'zoom': {
      const { zoom, chooseZoom } = useCabin.getState()
      const next = nextStep(ZOOMS, zoom, intent.up ? 1 : -1)
      if (next === null) return `That’s as ${intent.up ? 'big' : 'small'} as it goes.`
      chooseZoom(next)
      return `Zoom at ${next} percent.`
    }
    case 'cluster': {
      if (intent.view === null) {
        nextClusterView()
        return null
      }
      const { setCluster, setClusterView } = useCabin.getState()
      setCluster(true)
      setClusterView(intent.view)
      return `${CLUSTER_VIEW_NAMES[intent.view]} on the cluster.`
    }
    case 'theme':
      return `${changeClusterTheme(intent.theme)} theme.`
    case 'units':
      useCabin.getState().setUnits(intent.units)
      return intent.units === 'mph' ? 'Now in miles.' : 'Now in kilometers.'
    case 'ask':
      return ANSWERS[intent.question](known())
    case 'end':
      return endRoute()
    case 'stop':
      return addStop(intent.kind)
    case 'city':
      return toCity(intent.city, intent.stop)
    case 'station': {
      const { favourites } = useRadio.getState()
      const station = favourites[intent.index]
      if (!station) return "I can't find that station any more."
      paused = null
      playStation(station, favourites)
      return null
    }
    case 'garage':
      return toGarage()
    case 'helper':
      if (intent.helper === null) setSpoken(intent.on)
      else setHelper(intent.helper, intent.on)
      return intent.on ? "Okay, that's on." : "Okay, that's off."
    case 'timer':
      return startTimer(intent.minutes)
        ? `Your timer is set for ${minutesInWords(intent.minutes)}.`
        : 'You have as many timers as I can keep.'
    case 'timersOff':
      if (useClock.getState().timers.length === 0) return "You don't have a timer."
      clearTimers()
      return 'Timer canceled.'
    case 'sleep':
      sleepIn(intent.minutes)
      return intent.minutes === null
        ? 'Okay, the music plays on.'
        : `The music will stop in ${minutesInWords(intent.minutes)}.`
    case 'resetTrip':
      resetTrip()
      return 'Your new trip starts now.'
    case 'look':
      useCabin.getState().setAppearanceMode(intent.dark ? 'dark' : 'light')
      return null
    case 'keepStation': {
      const { station, favourites } = useRadio.getState()
      if (!station) return "The radio isn't playing."
      if (favourites.some(({ url }) => url === station.url)) return "It's one of your favorites already."
      toggleFavourite(station)
      return `Saved ${station.name}.`
    }
    case 'saved': {
      const place = useSaved.getState().places[intent.index]
      return place ? toPlace(place, intent.stop) : "I can't find that place any more."
    }
    case 'far':
      return howFar(intent.kind)
    case 'again':
      return lastAnswer ?? "I haven't said anything yet."
    case 'nothing':
      return null
  }
}

const ANSWERS: Record<Question, (known: say.Known) => string> = {
  eta: say.sayEta,
  distance: say.sayLeft,
  fuel: say.sayFuel,
  time: say.sayTime,
  weather: say.sayWeather,
  limit: say.sayLimit,
  deadline: say.sayDeadline,
  place: say.sayPlace,
  help: () => say.HELP,
  truck: ({ mph }) => say.sayTruck(useDrive.getState().vehicle, mph),
  rest: () => say.sayRest(useDrive.getState().vehicle),
  earned: () => {
    const { totals, deliveries } = useDrive.getState()
    return say.sayEarned(totals, deliveries[0]?.game ?? null)
  },
  trip: ({ mph }) => say.sayTrip(useDrive.getState().trip, mph),
  realTime: ({ clock }) => say.sayRealTime(new Date(), clock),
  day: say.sayDay,
  speed: say.saySpeed,
  score: () => say.sayScore(scoreOf(useDrive.getState().trip)),
  cargo: say.sayCargo,
  pay: ({ job }) => say.sayPay(job, useDrive.getState().game),
  song: () => {
    const { playback, station, title } = useRadio.getState()
    // It was playing until the assistant's key.
    if (!playback || !station || paused?.name !== 'radio') return 'I can only name songs on the radio.'
    return title ? `That's ${title}, on ${station.name}.` : `${station.name} doesn't say what it's playing.`
  },
  timers: () => {
    const { timers } = useClock.getState()
    if (timers.length === 0) return "You don't have a timer."
    return `${say.sayMinutes(Math.min(...timers.map((timer) => leftOf(timer, Date.now()))) / 60_000)} left.`
  },
  briefing: (known) => say.sayBriefing(known, useDrive.getState().vehicle),
  joke: () => say.another('joke'),
  fact: () => say.another('fact'),
  coin: () => (Math.random() < 0.5 ? 'Heads.' : 'Tails.'),
  dice: () => `You rolled a ${1 + Math.floor(Math.random() * 6)}.`,
}

function known(): say.Known {
  const { telemetry, weather, job, mph, clockShift } = useLive.getState()
  const labels = cab.map?.labels
  const near = telemetry && labels ? nearestCity([telemetry.x, telemetry.z], labels) : null
  return { telemetry, weather, job, mph, clockShift, clock: cab.clock, near }
}

const NO_MAP = 'I need the map for that, and it isn’t ready yet.'

async function mapPlaces(): Promise<Destination[] | null> {
  return cab.map?.places ? loadPlaces(cab.map.places) : null
}

const NAMES = {
  fuel: 'gas station',
  area: 'service area',
  parking: 'rest area',
  service: 'repair shop',
  hotel: 'hotel',
  dealer: 'truck dealer',
} as const

async function addStop(kind: keyof typeof NAMES): Promise<string> {
  const places = await mapPlaces()
  const { telemetry: t, route, routeNext, mph } = useLive.getState()
  if (!places || !t || !cab.map) return NO_MAP
  const name = NAMES[kind]
  if (!route) {
    const place = nearestStop(places, kind, toLngLat(t.x, t.z))
    if (!place) return `I can't find a ${name} on this map.`
    const told = await change('go', place)
    return told ?? `Taking you to the nearest ${name}${place.city ? `, near ${place.city}` : ''}.`
  }
  const ahead = stopsAhead(places, kind, route.nodes, routeNext, [t.x, t.z])
  if (ahead.length === 0) return `There's no ${name} along the rest of your route.`
  const added = ahead.length > 1 ? await askDetours(ahead.map(({ place }) => place.node)) : [null]
  const { place, along } = ahead[pick(added)] ?? ahead[0]
  const told = await change('addStop', place)
  return told ?? `Added a ${name} to your route, ${say.sayDistance(along * cab.map.scale, mph)} ahead.`
}

async function toCity(city: string, stop: boolean): Promise<string> {
  const places = await mapPlaces()
  if (!places) return NO_MAP
  const place = places.find((place) => place.kind === 'city' && (place.localized === city || place.name === city))
  if (!place) return `I can't find ${city} on this map.`
  const { job, route } = useLive.getState()
  if (job && !stop)
    return `You're on a job, so it stays your destination. Say, add ${city} to my route, to stop there on the way.`
  const told = await change(stop && route ? 'addStop' : 'go', place)
  return told ?? (stop && route ? `Added ${city} to your route.` : `Your route to ${city} is set.`)
}

/** To a place, or by it on the way. */
async function toPlace(place: Destination, stop: boolean): Promise<string> {
  const name = nameOf(place, 'it')
  const { job, route } = useLive.getState()
  if (job && !stop) return `You're on a job, so it stays your destination. Say, add ${name} to my route, to stop there.`
  const add = stop && route !== null
  const told = await change(add ? 'addStop' : 'go', place)
  return told ?? (add ? `Added ${name} to your route.` : `Your route to ${name} is set.`)
}

/** How far the next of a kind is: along the route, or in a straight line without one. */
async function howFar(kind: keyof typeof NAMES): Promise<string> {
  const places = await mapPlaces()
  const { telemetry: t, route, routeNext, mph } = useLive.getState()
  if (!places || !t || !cab.map) return NO_MAP
  const name = NAMES[kind]
  if (route) {
    const next = stopsAhead(places, kind, route.nodes, routeNext, [t.x, t.z])[0]
    if (!next) return `There's no ${name} along the rest of your route.`
    return `The next ${name} is ${say.sayDistance(next.along * cab.map.scale, mph)} ahead.`
  }
  const from = toLngLat(t.x, t.z)
  const place = nearestStop(places, kind, from)
  if (!place) return `I can't find a ${name} on this map.`
  return `The nearest ${name} is about ${say.sayDistance(distanceTo(place, from) * cab.map.scale, mph)} away.`
}

/** To the player's own garage: their headquarters', or the first there is. */
async function toGarage(): Promise<string> {
  const places = await mapPlaces()
  if (!places) return NO_MAP
  const { ownedGarages, headquarters, job } = useLive.getState()
  const garage = ownGarages(places, ownedGarages, headquarters)[0]
  if (!garage) return "I don't know of a garage of yours on this map."
  const near = garage.city ? ` in ${garage.city}` : ''
  if (job) return `You're on a job, so it stays your destination. Your garage is${near || ' waiting'}.`
  const told = await change('go', garage)
  return told ?? `Your route to your garage${near} is set.`
}

async function endRoute(): Promise<string> {
  const { job, route } = useLive.getState()
  if (!route) return "You don't have a route right now."
  if (job) return "You're on a job, so its route stays."
  const answer = await changeRoute('end')
  return answer === 'done' ? 'Route ended.' : refused(answer)
}

/** Changes the game's route: what to say if it couldn't be, `null` once it's done. */
async function change(action: 'go' | 'addStop', place: Destination): Promise<string | null> {
  const answer = await changeRoute(action, place.node)
  if (answer !== 'done') return refused(answer)
  if (nameOf(place, '') !== '') useRecents.getState().remember(place)
  return null
}

function refused(answer: RouteAnswer): string {
  switch (answer) {
    case 'alreadyThere':
      return "That's already on your route."
    case 'full':
      return 'Your route already has 10 stops, the most the game allows.'
    case 'onJob':
      return "You're on a job, so it stays your destination."
    case 'unsupported':
      return "I can't change the route in this version of the game yet."
    case 'elevated':
      return "The game is running as administrator, so I can't change its route."
    case 'noAnswer':
      return "The game didn't answer."
    default:
      return "The game couldn't route there."
  }
}
