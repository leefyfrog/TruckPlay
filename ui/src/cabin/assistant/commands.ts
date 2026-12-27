import { CLUSTER_THEME_IDS, CLUSTER_THEMES, type ClusterTheme, type ClusterView, type Units } from '../../shared/host'
import type { AppId } from '../state/apps'
import type { Helpers } from '../apps/truck/drive'
import { fold } from '../maps/places'

/**
 * What the voice assistant understands. Windows' recogniser is given exactly these sentences (the host:
 * crates/host assistant.rs), so it only has to tell them apart: quick, offline and light. Each sentence means one
 * thing to do ([`Intent`]); the ones with a city come from templates, with the map's own cities. English only.
 */

/** A kind of stop asked for. A service area is somewhere to park with fuel beside it, where there's one. */
export type StopKind = 'fuel' | 'area' | 'parking' | 'service' | 'hotel' | 'dealer'

export type Question =
  | 'eta'
  | 'distance'
  | 'fuel'
  | 'time'
  | 'realTime'
  | 'day'
  | 'weather'
  | 'limit'
  | 'speed'
  | 'deadline'
  | 'place'
  | 'help'
  | 'truck'
  | 'rest'
  | 'earned'
  | 'trip'
  | 'score'
  | 'cargo'
  | 'pay'
  | 'song'
  | 'timers'
  | 'briefing'
  | 'joke'
  | 'fact'
  | 'coin'
  | 'dice'

export type MusicAction = 'play' | 'pause' | 'nextTrack' | 'previousTrack' | 'volumeUp' | 'volumeDown'

export type Intent =
  | { do: 'stop'; kind: StopKind }
  | { do: 'city'; city: string; stop: boolean }
  | { do: 'end' }
  | { do: 'open'; app: AppId }
  | { do: 'home' }
  | { do: 'dashboard' }
  | { do: 'music'; action: MusicAction }
  | { do: 'radio' }
  /** One of the player's favourite stations, by its place among them. */
  | { do: 'station'; index: number }
  | { do: 'garage' }
  /** One of the driving's helpers on or off; `null`: all that speak. */
  | { do: 'helper'; helper: keyof Helpers | null; on: boolean }
  | { do: 'timer'; minutes: number }
  | { do: 'timersOff' }
  /** The music stopped in this long; `null`: not after all. */
  | { do: 'sleep'; minutes: number | null }
  | { do: 'resetTrip' }
  | { do: 'look'; dark: boolean }
  | { do: 'keepStation' }
  /** One of the player's saved places, by its place among them. */
  | { do: 'saved'; index: number; stop: boolean }
  /** How far the next of a kind is. */
  | { do: 'far'; kind: StopKind }
  | { do: 'again' }
  | { do: 'brightness'; up: boolean }
  /** Everything on the screen larger or smaller. */
  | { do: 'zoom'; up: boolean }
  /** The instrument cluster's view; `null`: the next. */
  | { do: 'cluster'; view: ClusterView | null }
  /** Its theme; `null`: the next. */
  | { do: 'theme'; theme: ClusterTheme | null }
  | { do: 'units'; units: Units }
  | { do: 'ask'; question: Question }
  | { do: 'nothing' }

const STOPS: Record<StopKind, string[]> = {
  fuel: ['gas station', 'petrol station', 'fuel station', 'fuel stop'],
  area: ['service area', 'service station', 'rest area', 'rest stop', 'truck stop'],
  parking: ['parking', 'parking area', 'parking spot', 'place to sleep', 'place to park'],
  service: ['repair shop', 'workshop', 'mechanic', 'garage'],
  hotel: ['hotel', 'motel'],
  dealer: ['truck dealer', 'dealership'],
}

/** `{x}` is the stop, `{a}` its article ("a", "the nearest", "the next"). */
const STOP_SENTENCES = [
  '{x}',
  '{x} onto my route',
  '{x} to my route',
  'add {a} {x}',
  'add {a} {x} to my route',
  'add {a} {x} onto my route',
  'find {a} {x}',
  'find me {a} {x}',
  'stop at {a} {x}',
  'take me to {a} {x}',
  'navigate to {a} {x}',
  'i need {a} {x}',
]
const ARTICLES = ['a', 'the nearest', 'the next']

/** The apps by what they're called aloud. */
const APPS: Partial<Record<AppId, string[]>> = {
  maps: ['maps', 'the map', 'navigation'],
  music: ['music', 'apple music'],
  spotify: ['spotify'],
  youtube: ['youtube'],
  youtubeMusic: ['youtube music'],
  player: ['player', 'my music'],
  radio: ['radio', 'the radio', 'web radio'],
  safari: ['scanari', 'safari', 'the browser'],
  phone: ['phone'],
  messages: ['messages'],
  calendar: ['calendar'],
  weather: ['weather', 'the weather app'],
  settings: ['settings'],
  truck: ['truck', 'my truck', 'the truck app'],
  clock: ['clock', 'the clock'],
  games: ['games'],
  tools: ['tools', 'the calculator', 'my notes'],
  twitch: ['twitch'],
  kick: ['kick'],
  vimeo: ['vimeo'],
  instagram: ['instagram'],
  facebook: ['facebook'],
}

const OTHERS: [Intent, string[]][] = [
  [
    { do: 'stop', kind: 'fuel' },
    ['i need fuel', 'i need gas', 'i need diesel', 'find fuel', 'find gas', 'add fuel to my route', "i'm low on fuel"],
  ],
  [{ do: 'stop', kind: 'area' }, ['i need a break', 'i need to rest', "i'm tired"]],
  [
    { do: 'end' },
    [
      'end route',
      'end the route',
      'cancel route',
      'cancel the route',
      'cancel my route',
      'stop navigation',
      'clear my route',
    ],
  ],
  [{ do: 'home' }, ['go home', 'home screen', 'show the home screen', 'close the app', 'close this app']],
  [{ do: 'dashboard' }, ['dashboard', 'show the dashboard', 'open the dashboard', 'go to the dashboard']],
  [
    { do: 'music', action: 'play' },
    ['play', 'play music', 'play the music', 'resume', 'resume the music', 'continue the music'],
  ],
  [{ do: 'music', action: 'pause' }, ['pause', 'pause the music', 'stop the music', 'stop music', 'pause music']],
  [
    { do: 'music', action: 'nextTrack' },
    ['next song', 'next track', 'skip', 'skip this song', 'play the next song', 'next station', 'change the station'],
  ],
  [
    { do: 'music', action: 'previousTrack' },
    ['previous song', 'previous track', 'last song', 'play the last song', 'previous station', 'last station'],
  ],
  [
    { do: 'music', action: 'volumeUp' },
    ['volume up', 'turn it up', 'louder', 'turn the volume up', 'turn up the music'],
  ],
  [
    { do: 'music', action: 'volumeDown' },
    ['volume down', 'turn it down', 'quieter', 'turn the volume down', 'turn down the music'],
  ],
  [{ do: 'cluster', view: 'map' }, ['show the map on the cluster', 'cluster map', 'map on the dash']],
  [{ do: 'cluster', view: 'gauges' }, ['show the gauges', 'cluster gauges', 'gauges on the dash']],
  [{ do: 'cluster', view: 'trip' }, ['show the trip computer', 'trip computer', 'show my trip on the dash']],
  [{ do: 'cluster', view: 'quiet' }, ['night panel', 'night view', 'only show my speed']],
  [{ do: 'cluster', view: null }, ['change the cluster', 'next cluster view', 'change the gauges']],
  [{ do: 'theme', theme: null }, ['next theme', 'change the theme', 'another theme', 'change the dashboard theme']],
  ...CLUSTER_THEME_IDS.map((theme): [Intent, string[]] => {
    const name = CLUSTER_THEMES[theme].toLowerCase()
    return [{ do: 'theme', theme }, [`${name} theme`, `use the ${name} theme`, `switch to the ${name} theme`]]
  }),
  [{ do: 'units', units: 'mph' }, ['switch to miles', 'use miles', 'show miles per hour']],
  [{ do: 'units', units: 'kmh' }, ['switch to kilometers', 'use kilometers', 'show kilometers per hour']],
  [{ do: 'radio' }, ['play the radio', 'play radio', 'turn on the radio', 'put on the radio']],
  [{ do: 'music', action: 'pause' }, ['turn off the radio', 'stop the radio']],
  [{ do: 'zoom', up: true }, ['make everything bigger', 'make everything larger', 'zoom the screen in']],
  [{ do: 'zoom', up: false }, ['make everything smaller', 'zoom the screen out']],
  [{ do: 'brightness', up: true }, ['brightness up', 'brighter', 'make the screen brighter']],
  [{ do: 'brightness', up: false }, ['brightness down', 'dimmer', 'dim the screen', 'make the screen darker']],
  [
    { do: 'ask', question: 'eta' },
    [
      "what's my e t a",
      'what is my e t a',
      "what's the e t a",
      'e t a',
      'my e t a',
      'arrival time',
      'when will i arrive',
      'when do i arrive',
      'when will i get there',
      'what time will i arrive',
      'what time will i get there',
      'how long until i arrive',
      'how long until i get there',
      'how long is left',
      'how much longer',
    ],
  ],
  [
    { do: 'ask', question: 'distance' },
    ['how far is it', 'how far is left', 'how far to go', 'how far away am i', 'distance left', "what's the distance"],
  ],
  [
    { do: 'ask', question: 'fuel' },
    [
      'how much fuel do i have',
      'how much fuel is left',
      'how much gas do i have',
      'how far can i go',
      'how far can i drive',
      'fuel level',
      'fuel range',
      'do i have enough fuel',
    ],
  ],
  [{ do: 'ask', question: 'time' }, ['what time is it', "what's the time"]],
  [
    { do: 'ask', question: 'weather' },
    [
      "what's the weather",
      "what's the weather like",
      "how's the weather",
      'weather report',
      'give me the weather report',
      'weather forecast',
      "what's the forecast",
      'is it raining',
      'is it going to rain',
      'will it rain',
      'how are the roads',
    ],
  ],
  [{ do: 'ask', question: 'limit' }, ["what's the speed limit", 'speed limit', 'how fast can i go']],
  [
    { do: 'ask', question: 'deadline' },
    ['when is my delivery due', "when's my delivery due", 'am i late', 'am i going to be late', 'will i be on time'],
  ],
  [{ do: 'ask', question: 'place' }, ['where am i', "what's the nearest city"]],
  [
    { do: 'ask', question: 'truck' },
    ["how's my truck", 'how is my truck', 'is my truck damaged', 'truck status', 'check my truck', 'any damage'],
  ],
  [
    { do: 'ask', question: 'rest' },
    ['when do i need to rest', 'when do i have to sleep', 'how long can i drive', 'how long until i need to rest'],
  ],
  [{ do: 'ask', question: 'earned' }, ['how much have i earned', 'how much money have i made', 'my earnings']],
  [{ do: 'ask', question: 'trip' }, ["how's my trip", 'trip report', 'how far have i driven']],
  [{ do: 'garage' }, ['take me home', 'take me to my garage', 'navigate home', 'drive home']],
  [{ do: 'ask', question: 'realTime' }, ["what's the real time", 'what time is it in real life']],
  [{ do: 'ask', question: 'day' }, ['what day is it']],
  [{ do: 'ask', question: 'speed' }, ['how fast am i going', "what's my speed"]],
  [{ do: 'ask', question: 'score' }, ["what's my driving score", "how's my driving", 'am i driving well']],
  [
    { do: 'ask', question: 'cargo' },
    ['what am i hauling', "what's my cargo", 'how heavy is my cargo', "what's my job"],
  ],
  [{ do: 'ask', question: 'pay' }, ['how much does this job pay', "what's this job worth"]],
  [{ do: 'ask', question: 'song' }, ['what song is this', "what's playing", 'who sings this']],
  [{ do: 'ask', question: 'timers' }, ['how long is left on my timer', 'check my timer']],
  [{ do: 'ask', question: 'briefing' }, ['give me a briefing', 'give me an update', 'status report', 'good morning']],
  [{ do: 'ask', question: 'joke' }, ['tell me a joke', 'make me laugh', 'another joke']],
  [{ do: 'ask', question: 'fact' }, ['tell me a fact', 'tell me something interesting']],
  [{ do: 'ask', question: 'coin' }, ['flip a coin', 'heads or tails']],
  [{ do: 'ask', question: 'dice' }, ['roll a dice', 'roll the dice']],
  [{ do: 'timersOff' }, ['cancel my timer', 'cancel the timer', 'stop the timer']],
  [{ do: 'sleep', minutes: null }, ['cancel the sleep timer', 'keep the music playing']],
  [{ do: 'resetTrip' }, ['reset my trip', 'start a new trip']],
  [{ do: 'look', dark: true }, ['dark mode', 'turn on dark mode']],
  [{ do: 'look', dark: false }, ['light mode', 'turn on light mode', 'turn off dark mode']],
  [{ do: 'keepStation' }, ['save this station', 'add this station to my favorites']],
  [{ do: 'again' }, ['repeat that', 'say that again', 'what did you say']],
  [{ do: 'ask', question: 'help' }, ['help', 'what can you do', 'what can i say']],
  [{ do: 'nothing' }, ['never mind', 'cancel', 'nothing']],
]

/** Lengths of time as they're said. */
const LENGTHS: [string, string, number][] = [
  ['one minute', 'one minute', 1],
  ['two minutes', 'two minute', 2],
  ['three minutes', 'three minute', 3],
  ['five minutes', 'five minute', 5],
  ['ten minutes', 'ten minute', 10],
  ['fifteen minutes', 'fifteen minute', 15],
  ['twenty minutes', 'twenty minute', 20],
  ['thirty minutes', 'thirty minute', 30],
  ['forty five minutes', 'forty five minute', 45],
  ['one hour', 'one hour', 60],
]

/** The helpers by what they're called aloud. */
const HELPERS: [keyof Helpers | null, string[]][] = [
  ['directions', ['directions', 'spoken directions', 'voice directions']],
  ['speeding', ['speeding warnings', 'speed warnings']],
  ['reminders', ['reminders']],
  ['warnings', ['truck warnings']],
  ['weather', ['weather warnings']],
  ['jobs', ['job news']],
  ['nightDim', ['night dimming']],
  [null, ['all helpers', 'the helpers']],
]

/** The sentences with a city, and whether it's a stop on the way or where to go. */
const CITY_SENTENCES: [string, boolean][] = [
  ['take me to {city}', false],
  ['navigate to {city}', false],
  ['drive to {city}', false],
  ['directions to {city}', false],
  ['set a route to {city}', false],
  ['add {city} to my route', true],
  ['add {city} onto my route', true],
  ['stop in {city}', true],
]

const sentences = new Map<string, Intent>()

function learn(sentence: string, intent: Intent): void {
  const said = spoken(sentence)
  // The first meaning keeps a sentence.
  if (!sentences.has(said)) sentences.set(said, intent)
}

for (const [intent, said] of OTHERS) for (const sentence of said) learn(sentence, intent)
for (const kind of Object.keys(STOPS) as StopKind[]) {
  for (const x of STOPS[kind]) {
    for (const sentence of STOP_SENTENCES) {
      // "The next" only where it's said so: fewer sentences to tell apart.
      const articles = sentence.startsWith('add') ? ARTICLES : ARTICLES.slice(0, 2)
      for (const a of sentence.includes('{a}') ? articles : ['']) {
        learn(sentence.replace('{a}', a).replace('{x}', x), { do: 'stop', kind })
      }
    }
    learn(`add ${x} to my route`, { do: 'stop', kind })
    learn(`find ${x}`, { do: 'stop', kind })
  }
}
for (const kind of Object.keys(STOPS) as StopKind[]) {
  for (const x of STOPS[kind].slice(0, 3)) learn(`how far is the next ${x}`, { do: 'far', kind })
}
for (const [length, short, minutes] of LENGTHS) {
  learn(`set a timer for ${length}`, { do: 'timer', minutes })
  learn(`set a ${short} timer`, { do: 'timer', minutes })
  if (minutes >= 10) learn(`stop the music in ${length}`, { do: 'sleep', minutes })
}
for (const [helper, names] of HELPERS) {
  for (const name of names) {
    learn(`turn on ${name}`, { do: 'helper', helper, on: true })
    learn(`turn off ${name}`, { do: 'helper', helper, on: false })
  }
}
for (const app of Object.keys(APPS) as AppId[]) {
  for (const name of APPS[app] ?? []) {
    for (const verb of ['open', 'show', 'show me', 'go to', 'start']) {
      learn(`${verb} ${name}`, { do: 'open', app })
    }
  }
}

/** Every sentence without a city, as the recogniser is told them. */
export const PHRASES: readonly string[] = [...sentences.keys()]

/** Every sentence with one, `{city}` where it goes. */
export const CITY_PHRASES: readonly string[] = CITY_SENTENCES.map(([sentence]) => sentence)

/** Text as the recogniser's sentences are: lower case, plain letters and apostrophes, single spaces. */
export function spoken(text: string): string {
  return fold(text.replace(/I/g, 'i'))
    .replace(/[’‘]/g, "'")
    .replace(/ß/g, 'ss')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/ł/g, 'l')
    .replace(/đ/g, 'd')
    .replace(/[^a-z' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The cities as they're said (what the recogniser is told), each with its name as the map has it. One whose name has
 * no letters an English recogniser reads (Cyrillic, say) is left out. */
export function citiesSaid(names: readonly string[]): Map<string, string> {
  const said = new Map<string, string>()
  for (const name of names) {
    const words = spoken(name)
    if (words.length > 1 && !said.has(words)) said.set(words, name)
  }
  return said
}

/** The most of the player's own names (stations, places) told to the recogniser, of each. */
const OWN = 30

/** What's asked for by the player's own names: a favourite station ("play Rock Antenne"), a saved place ("take me to
 * the depot"). One whose sentence means something already ("play music"), or two said alike: the first keeps it. */
export function ownSaid(stations: readonly string[], places: readonly string[]): Map<string, Intent> {
  const said = new Map<string, Intent>()
  const own = (sentence: string, name: string, intent: Intent) => {
    if (name.length > 1 && !sentences.has(sentence) && !said.has(sentence)) said.set(sentence, intent)
  }
  stations.slice(0, OWN).forEach((name, index) => {
    const words = spoken(name)
    own(`play ${words}`, words, { do: 'station', index })
  })
  places.slice(0, OWN).forEach((name, index) => {
    const words = spoken(name)
    own(`take me to ${words}`, words, { do: 'saved', index, stop: false })
    own(`add ${words} to my route`, words, { do: 'saved', index, stop: true })
  })
  return said
}

/** What `heard` asks for (`cities` as [`citiesSaid`] gave them, `own` as [`ownSaid`]); `null`: none of the
 * sentences. */
export function understand(
  heard: string,
  cities: ReadonlyMap<string, string>,
  own: ReadonlyMap<string, Intent> = new Map(),
): Intent | null {
  const said = spoken(heard)
  const known = sentences.get(said) ?? own.get(said)
  if (known) return known
  for (const [sentence, stop] of CITY_SENTENCES) {
    const [before, after] = sentence.split('{city}')
    if (!said.startsWith(before) || !said.endsWith(after) || said.length <= before.length + after.length) continue
    const city = cities.get(said.slice(before.length, said.length - after.length))
    if (city) return { do: 'city', city, stop }
  }
  return null
}
