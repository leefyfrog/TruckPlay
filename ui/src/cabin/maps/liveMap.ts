import maplibregl, { type GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-csp-worker.js?url'
import { LEAST_PACE, LIGHT_PACE, STRAIN_PACE, displayClock, mapFrameDue } from './frameCap'
import { create as createStore } from 'zustand'
import type { Telemetry } from '../../shared/host'
import { transitionStarted } from '../state/launch'
import type { Appearance } from '../state/appearance'
import { type LiveState, useCabin, useLive } from '../state/store'
import { pageHeight, screenProfile } from '../state/screen'
import { FRAME_MS } from '../state/calm'
import { stir, useRest } from '../state/stir'
import { textScale } from '../state/textSize'
import { zoomedScale } from '../state/zoom'
import {
  AUTO_RECENTRE_MS,
  bearingOf,
  blendPose,
  type CameraPose,
  clampZoomOffset,
  damp,
  dampBearing,
  easeInOut,
  FOLLOW_DELAY_MS,
  GLIDE_MS,
  farPose,
  samePose,
  smoothTruck,
  type TruckSample,
  truckAt,
  turnZoom,
  zoomForSpeed,
  zoomOffsetFor,
} from './camera'
import { type Between, between } from './between'
import { buildingFilter, type Canopy, canopiesOver } from './buildings'
import { labelLines, placeLabels } from './labels'
import { NO_ENTRY_ICON, drawNoEntry, drawPlaceIcon, parsePlaceIcon } from './placeIcons'
import { type BuildingMeshes, buildingMeshes } from './buildingMeshes'
import { lighten, shareOf } from './lightMap'
import { lessMasking } from './tileMasks'
import { type RaisedRoads, raisedRoads } from './raisedRoads'
import { cameraBounds, type MapData } from './mapData'
import { type Puck, createPuck } from './puck'
import { loadView, type SavedView, saveView } from './mapView'
import { framed, fromLngLat, labelRange, metresBetween, pixelsPerMetre, toLngLat } from './projection'
import {
  approachLine,
  cutRaised,
  headLine,
  heightOnSpan,
  type Heights,
  type Point,
  routeAhead,
  type Progress,
  progressOf,
  type RaisedLine,
  restLine,
  routeHeights,
  routeSpans,
  snapToRoute,
  type Spans,
} from './route'
import {
  BUILDING_FLAT_LAYER,
  BUILDING_LAYER,
  MAP_SOURCE,
  SURFACE_SOURCE,
  mapStyle,
  OFFERED_SOURCE,
  PLAYERS_SOURCE,
  paintFor,
  placeImagesFor,
  ROUTE_HEAD_SOURCE,
  ROUTE_SOURCE,
  TRAFFIC_SOURCE,
} from './style'
import { corridorOf, type TrafficStretch, trafficAlong } from './traffic'
import { setMapView, setRouteAhead, useTruckersMp } from './truckersmp'
import { type Area, type OtherPlayer, trackAt } from './truckersmpFeed'
import { addSeaProtocol } from './seaTiles'

/**
 * The one live map of the page. It's made once and moved between the screens that show it (the
 * Dashboard's map tile, the Maps app), so opening either is instant: no new WebGL context, no parsing
 * the map again, and the camera carries on where it was.
 *
 * It follows the truck. In the Maps app the player can also move it (holding the interaction key): drag
 * to pan, right-drag to turn, the wheel or the zoom buttons to zoom. Moving it leaves the truck behind
 * (browsing) until the recentre button, or a while without touching it, glides it back; zooming while
 * following only brings the following camera closer or further.
 */

// MapLibre's worker as its own file: the copy inlined in its main bundle never starts once Vite has
// pre-bundled it.
maplibregl.setWorkerUrl(workerUrl)

/** The driving view's tilt, degrees. */
const PITCH = 52
/** The truck sits this far down the map (share of its height above it), leaving the road ahead in view. */
const PUCK_FROM_TOP = 0.66
/** How quickly the map turns after the truck (ms): slow enough to feel calm, quick enough to keep up. */
const BEARING_TAU_MS = 450
const ZOOM_TAU_MS = 1500
const SAMPLES_KEPT = 8
/** Place names' type size (a second line smaller: labelLines; both times the player's text size,
 * `nameScale`), and halo (maps.css), and the space kept between two names, pixels. */
const LABEL_SIZE = 26
const LABEL_SECOND_SIZE = 20
const LABEL_HALO = 4
const LABEL_GAP = 16
/** How much the player's text size scales the map's names (state/textSize.ts). */
const nameScale = () => textScale(useCabin.getState().textSize)
/** How long the text size stays put before the map's names follow it, ms. */
const TEXT_SIZE_SETTLE_MS = 350
/** Stops the map following the text size (the map's own, let go of when this module is replaced in
 * development: the store outlives it). */
let stopTextSize: (() => void) | undefined
/** Zoom levels per wheel notch (120 units). */
const WHEEL_ZOOM = 0.5
const MIN_ZOOM = 9
const MAX_ZOOM = 19.5
/** How far the truck moves along the route before the route's head is drawn again from it, px on the screen: the end left
 * behind the truck until then is under the puck (its rim is 23 px from its middle). At least so many metres. */
const ROUTE_HEAD_STEP = 9
const ROUTE_HEAD_LEAST = 0.5

type Mode = 'follow' | 'browse' | 'return'

interface LiveMap {
  data: MapData
  map: maplibregl.Map
  /** The map's own container, moved into whichever screen shows it. */
  element: HTMLDivElement
  puck: Puck
  /** Its last picture, moved between two of its frames; and how many of its steps ago it was drawn. */
  between: Between
  sinceDrawn: number
  /** When it was last drawn (performance.now()). */
  drawnAt: number
  /** The roads at their real heights, on a map with them, and how high over the map the puck is drawn, m. */
  raised: RaisedRoads | null
  /** The buildings in their real shapes, on a map with them. */
  meshes: BuildingMeshes | null
  puckHeight: number
  /** The end of the route. */
  destination: maplibregl.Marker
  /** The route drawn (`route`, as the store has it), as spans, with the span the rest of it is drawn after
   * and where its head was last drawn from (`null`: not drawn yet). */
  routeShown: {
    route: LiveState['route']
    spans: Spans
    restAfter: number | null
    headFrom: Point | null
    /** How high its points are drawn, as of which of `raised`'s tiles, and its stretches over the flat map. */
    heights: Heights
    heightsFor: number | null
    restRaised: RaisedLine[]
    headRaised: RaisedLine[]
  } | null
  /** Where the truck is along the route this frame (`null`: no route). */
  progress: Progress | null
  /** The canopies the truck is under, left out of the raised buildings (their ids, joined), and when they
   * were last looked for. */
  canopies: { hidden: string; at: number }
  /** Place names, most important first, with their size on screen. */
  labels: { marker: maplibregl.Marker; at: [number, number]; width: number; height: number }[]
  /** The appearance the page wants, and the one the map is painted in (they differ until it's restyled). */
  wanted: Appearance
  painted: Appearance
  /** The owned garages' cities the place icons show as the player's (`null`: not applied yet). */
  garagesShown: string | null
  /** Whether the map is light mode's (lightMap.ts); `null`: to be looked at again. */
  lightened: boolean | null
  /** TruckersMP's other players: how many were last drawn, when, and when the part of the map shown was last
   * told the reader. */
  playersShown: number
  playersDrawn: number
  viewTold: number
  /** Under TruckersMP, driving a route: the route ahead (its traffic shown on it), when it was last worked
   * out, and the read of the trucks along it last shown (`null`: to show anew). */
  ahead: Point[] | null
  aheadTold: number
  aheadShown: readonly OtherPlayer[] | null
  /** The following camera's damped bearing, zoom and tilt. */
  camera: { bearing: number; zoom: number; pitch: number } | null
  mode: Mode
  /** Whether the screen showing it lets the player move it (the Maps app). */
  interactive: boolean
  /** A mouse button is held on the map: a drag may be starting, which moving the camera would cancel. */
  pressed: boolean
  /** When the player last moved the map, ms. */
  touched: number
  /** Showing the routes offered before Go (Directions): the map stays on them, not back on the truck. */
  overview: boolean
  /** Showing something the player asked to see (a place, a turn), or being moved to choose a place (`choosing`): the map
   * stays there too. */
  looking: boolean
  choosing: boolean
  /** The view was the map's own doing (the whole route, a place): back on the truck, the player's zoom is as before. */
  ownView: boolean
  /** The pin of the place looked at, and the player's numbered stops along the route. */
  pin: maplibregl.Marker
  stops: { shown: readonly number[] | null; route: LiveState['route']; markers: maplibregl.Marker[] }
  /** Picks one of the routes offered, by its index, as its line on the map is tapped (`null`: none offered). */
  offeredPick: ((index: number) => void) | null
  /** How far the player zoomed the following camera from its speed zoom. */
  zoomOffset: number
  /** The zoom when browsing began: a different zoom when it ends is one the player chose, and kept. */
  browsedFrom: number
  /** The glide back onto the truck: where it set off from, and when. */
  glide: { from: CameraPose; fromTop: number; started: number } | null
  /** Following north up, from above (the compass tapped), rather than behind the truck; the arrow brings the
   * chase view back. */
  northUp: boolean
  /** The view the place names were last placed for (`null`: place them again). */
  labelsPlacedFor: string | null
  /** The view as last kept (mapView.ts), and when it was last looked at. */
  kept: string
  keptAt: number
}

/** Whether the map is browsing (moved away from the truck): the Maps app shows its recentre button. */
export const useMapBrowsing = createStore<{ browsing: boolean }>()(() => ({ browsing: false }))

/** Those following the map's bearing (the compass), told each time it turns. */
const bearingListeners = new Set<(bearing: number) => void>()

function tellBearing(bearing: number) {
  for (const listener of bearingListeners) listener(bearing)
}

/** Follows the map's bearing (degrees clockwise from north): told it now, and each time the map turns.
 * Returns the function that stops it. */
export function followBearing(listener: (bearing: number) => void): () => void {
  bearingListeners.add(listener)
  listener(live?.map.getBearing() ?? 0)
  return () => bearingListeners.delete(listener)
}

let live: LiveMap | null = null

/** The truck's recent positions, kept from the first map onwards so the camera never starts cold. */
const samples: TruckSample[] = []
let collecting = false
/** The truck as shown in this step of the map's (camera.ts). */
const smoothed = smoothTruck()
let truckShown: TruckSample | null = null

function collectSamples() {
  if (collecting) return
  collecting = true
  const add = (telemetry: Telemetry) => {
    samples.push({
      time: performance.now(),
      x: telemetry.x,
      y: telemetry.y,
      z: telemetry.z,
      heading: telemetry.heading,
      speed: telemetry.speed,
    })
    if (samples.length > SAMPLES_KEPT) samples.shift()
  }
  // Where the truck is now: the host only sends telemetry when it changes, so a parked truck may send
  // nothing more for a long while.
  const current = useLive.getState().telemetry
  if (current) add(current)
  useLive.subscribe((state, previous) => {
    if (state.telemetry && state.telemetry !== previous.telemetry) add(state.telemetry)
  })
}

function create(data: MapData, appearance: Appearance): LiveMap {
  const element = document.createElement('div')
  element.className = 'road-map'
  addSeaProtocol(maplibregl)
  const map = new maplibregl.Map({
    container: element,
    style: mapStyle(appearance, data),
    center: data.centre,
    zoom: 15,
    pitch: PITCH,
    maxPitch: 70,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    maxBounds: cameraBounds(data),
    // Gestures are switched on only where the map can be moved (setInteractive).
    interactive: false,
    // Turning (right-drag) keeps the tilt.
    pitchWithRotate: false,
    attributionControl: false,
    fadeDuration: 0,
    // Light mode: each pixel once, and few tiles kept that aren't in view, but with memory to spare (a tile read again is
    // the processor's work).
    canvasContextAttributes: { antialias: !useCabin.getState().light },
    pixelRatio: (window.devicePixelRatio || 1) * shareNow(),
    maxTileCacheSize: useCabin.getState().roomy ? 120 : useCabin.getState().light ? 16 : null,
  })
  lessMasking(map)

  // Added to the map when in range and clear of more important names (showLabels). Each says what
  // labelLines gives: the name in the player's language, under the place's own where that's in another
  // script.
  const measure = document.createElement('canvas').getContext('2d')
  const fontFamily = getComputedStyle(document.body).fontFamily
  const font = (size: number) => `600 ${size}px ${fontFamily}`
  const textWidth = (text: string, size: number) => {
    if (!measure) return text.length * size * 0.6
    measure.font = font(size)
    return measure.measureText(text).width
  }
  const lines = [...data.labels]
    .sort((a, b) => b.population - a.population)
    .map((label) => ({ label, ...labelLines(label.name, label.localized) }))
  const measured = ({ first, second }: { first: string; second: string | null }) => {
    const [size, secondSize] = [LABEL_SIZE * nameScale(), LABEL_SECOND_SIZE * nameScale()]
    return {
      width: Math.max(textWidth(first, size), second ? textWidth(second, secondSize) : 0) + LABEL_HALO * 2,
      height: (size + (second ? secondSize : 0)) * 1.2 + LABEL_HALO * 2,
    }
  }
  const labels = lines.map(({ label, first, second }) => {
    const element = document.createElement('div')
    element.className = `map-label map-label-${label.kind}`
    const line = (text: string, className: string) => {
      const span = document.createElement('span')
      span.className = className
      span.textContent = text
      element.append(span)
    }
    line(first, 'map-label-first')
    if (second) line(second, 'map-label-second')
    const marker = new maplibregl.Marker({ element, pitchAlignment: 'viewport', rotationAlignment: 'viewport' })
    return { marker: marker.setLngLat(label.at), at: label.at, ...measured({ first, second }) }
  })
  // Measured again once the type for every name is in: the fonts for other scripts load only when a page
  // first needs them, and until then the sizes are a fallback font's.
  const allText = lines.map(({ first, second }) => `${first} ${second ?? ''}`).join(' ')
  Promise.all([document.fonts.load(font(LABEL_SIZE), allText), document.fonts.load(font(LABEL_SECOND_SIZE), allText)])
    .then(() => {
      lines.forEach((line, index) => Object.assign(labels[index], measured(line)))
      created.labelsPlacedFor = null
    })
    .catch(() => {})

  const puckElement = document.createElement('div')
  puckElement.className = 'map-puck'
  puckElement.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.5 18 19l-6-3.2L6 19Z" fill="currentColor"/></svg>'
  const puck = createPuck(map, puckElement, () => stepping)
  const destination = pinMarker()

  drawInStep(map)

  const raised = data.raised ? raisedRoads(map, data.raised, () => created.painted) : null
  raised?.setShown(useCabin.getState().mapRoads)
  const meshes = data.meshes ? buildingMeshes(map, data.meshes, () => created.painted) : null
  meshes?.setShown(useCabin.getState().mapBuildings)
  const created: LiveMap = {
    data,
    map,
    element,
    raised,
    meshes,
    puckHeight: 0,
    between: between(map),
    sinceDrawn: 0,
    drawnAt: 0,
    puck,
    destination,
    routeShown: null,
    progress: null,
    canopies: { hidden: '', at: -Infinity },
    labels,
    wanted: appearance,
    painted: appearance,
    lightened: null,
    garagesShown: null,
    playersShown: 0,
    playersDrawn: 0,
    viewTold: 0,
    ahead: null,
    aheadTold: 0,
    aheadShown: null,
    camera: null,
    mode: 'follow',
    interactive: false,
    pressed: false,
    touched: 0,
    overview: false,
    looking: false,
    choosing: false,
    ownView: false,
    pin: pinMarker(),
    stops: { shown: null, route: null, markers: [] },
    offeredPick: null,
    zoomOffset: 0,
    browsedFrom: 0,
    glide: null,
    northUp: false,
    labelsPlacedFor: null,
    kept: '',
    keptAt: 0,
  }
  // Place icons are drawn when the map first needs each (placeIcons.ts), and again once the type for their
  // names is in.
  map.on('styleimagemissing', ({ id }: { id: string }) => {
    const pixelRatio = window.devicePixelRatio || 1
    if (id === NO_ENTRY_ICON && !map.hasImage(id)) {
      map.addImage(id, drawNoEntry(pixelRatio), { pixelRatio })
      return
    }
    const icon = parsePlaceIcon(id)
    if (!icon || map.hasImage(id)) return
    map.addImage(id, drawPlaceIcon(icon.kind, icon.name, created.painted, pixelRatio, fontFamily, nameScale()), {
      pixelRatio,
    })
  })
  document.fonts.ready.then(() => redrawPlaceIcons(created)).catch(() => {})
  // The player's text size changed: once it has settled (a drag along the slider passes several), the names
  // measured again for where they fit, and the places' images let go of. Drawn anew at the new size only as the
  // tiles laid out again ask for them (styleimagemissing, above): the map keeps every place it has shown, and
  // drawing them all again (some 2 ms each) held the cab up for a second at each step.
  let resized: ReturnType<typeof setTimeout> | undefined
  stopTextSize?.()
  stopTextSize = useCabin.subscribe((state, before) => {
    if (state.mapBuildings !== before.mapBuildings) {
      showBuildings(map)
      meshes?.setShown(state.mapBuildings)
    }
    if (state.mapRoads !== before.mapRoads) raised?.setShown(state.mapRoads)
    if (state.textSize === before.textSize) return
    clearTimeout(resized)
    resized = setTimeout(() => {
      lines.forEach((line, index) => Object.assign(labels[index], measured(line)))
      created.labelsPlacedFor = null
      for (const id of map.listImages()) {
        if (parsePlaceIcon(id)?.name) map.removeImage(id)
      }
    }, TEXT_SIZE_SETTLE_MS)
  })
  map.once('style.load', () => showBuildings(map))
  listen(created)
  restoreView(created)
  return created
}

/** A red pin standing with its point on the place: the route's end, or a place looked at. */
function pinMarker(): maplibregl.Marker {
  const element = document.createElement('div')
  element.className = 'map-pin'
  element.innerHTML =
    '<svg viewBox="0 0 48 60" aria-hidden="true"><path d="M24 2.5C12.5 2.5 4 11 4 22c0 14 14.5 26.5 20 35 5.5-8.5 20-21 20-35C44 11 35.5 2.5 24 2.5Z" fill="#ff3b30" stroke="#fff" stroke-width="3.5"/><circle cx="24" cy="22" r="7.5" fill="#fff"/></svg>'
  return new maplibregl.Marker({
    element,
    anchor: 'bottom',
    pitchAlignment: 'viewport',
    rotationAlignment: 'viewport',
  })
}

/** The map's buildings raised or flat, as the player has it (the companion's Map page). */
function showBuildings(map: maplibregl.Map) {
  if (!map.getLayer(BUILDING_LAYER) || !map.getLayer(BUILDING_FLAT_LAYER)) return
  const raised = useCabin.getState().mapBuildings
  map.setLayoutProperty(BUILDING_LAYER, 'visibility', raised ? 'visible' : 'none')
  map.setLayoutProperty(BUILDING_FLAT_LAYER, 'visibility', raised ? 'none' : 'visible')
}

/** How often the view is looked at to be kept, ms. */
const KEEP_EVERY_MS = 500

/** The view the player left the map in, kept from before (a hot reload, a reload, a restart): their
 * follow zoom, and in development where they'd browsed to. */
function restoreView(target: LiveMap) {
  const saved = loadView()
  if (!saved) return
  target.zoomOffset = clampZoomOffset(saved.zoomOffset)
  // A restart starts on the truck, not where the map was last looked at (left there, it came up on some other place). In
  // development the page is loaded anew all the time.
  if (saved.browse && import.meta.env.DEV) {
    const { center, zoom, bearing, pitch, from } = saved.browse
    target.map.jumpTo({ center, zoom, bearing, pitch })
    browse(target)
    target.browsedFrom = from
  }
  target.kept = JSON.stringify(viewOf(target))
}

/** Keeps the view, now and then, when it has changed. */
function keepView(target: LiveMap, now: number) {
  if (now - target.keptAt < KEEP_EVERY_MS) return
  target.keptAt = now
  const view = JSON.stringify(viewOf(target))
  if (view === target.kept) return
  target.kept = view
  saveView(JSON.parse(view) as SavedView)
}

function viewOf({ map, mode, zoomOffset, browsedFrom }: LiveMap): SavedView {
  const browse =
    mode === 'browse'
      ? {
          center: map.getCenter().toArray() as [number, number],
          zoom: map.getZoom(),
          bearing: map.getBearing(),
          pitch: map.getPitch(),
          from: browsedFrom,
        }
      : null
  return { zoomOffset, browse }
}

/** The player's hands on the map. */
function listen(target: LiveMap) {
  const { map } = target
  const canvas = map.getCanvasContainer()
  canvas.addEventListener('mousedown', () => {
    if (!target.interactive) return
    target.pressed = true
    target.touched = performance.now()
  })
  window.addEventListener('mouseup', () => {
    target.pressed = false
  })
  // Dragging or turning it leaves the truck behind.
  const leave = (event: { originalEvent?: unknown }) => {
    if (event.originalEvent && target.interactive) browse(target)
  }
  map.on('dragstart', () => clearTimeout(holding))
  map.on('dragstart', leave)
  map.on('rotatestart', leave)
  // The compass (MapControls.tsx) turns with the map.
  map.on('rotate', () => tellBearing(map.getBearing()))
  // A route offered tapped (Directions): picked, as its row on the card is.
  map.on('click', (event) => {
    if (!target.interactive || target.choosing || held) return
    if (target.offeredPick) pickOffered(target, event.point, target.offeredPick)
    else tapPlace(target, event.point)
  })
  // Held in one place: a pin there, as any map on a phone.
  let holding: ReturnType<typeof setTimeout> | undefined
  let held = false
  map.on('mousedown', (event) => {
    held = false
    clearTimeout(holding)
    if (!target.interactive || target.choosing || target.offeredPick || event.originalEvent.button !== 0) return
    const { lng, lat } = event.lngLat
    holding = setTimeout(() => {
      held = true
      heldListener?.(fromLngLat(lng, lat))
    }, HOLD_MS)
  })
  window.addEventListener('mouseup', () => clearTimeout(holding))
  map.on('move', (event) => {
    if (event.originalEvent) target.touched = performance.now()
  })
  // The wheel, while following: closer or further, still following. (Browsing, MapLibre zooms.)
  canvas.addEventListener(
    'wheel',
    (event) => {
      if (!target.interactive) return
      target.touched = performance.now()
      if (target.mode !== 'browse') {
        target.zoomOffset = clampZoomOffset(target.zoomOffset - (event.deltaY / 120) * WHEEL_ZOOM)
      }
    },
    { passive: true },
  )
}

/** How long the map is held in one place for a pin there, ms. */
const HOLD_MS = 650
/** How near a tap (px) opens a place's card: about its badge. */
const PLACE_TAP = 18

let heldListener: ((point: Point) => void) | null = null
let tappedListener: ((at: [number, number], kind: string) => void) | null = null

/** Tells of a place's icon tapped on the map (where it is, and its kind), and of the map held in one place (metres), while
 * the Maps app shows; returns a function that stops it. */
export function onMapTouched(
  tapped: (at: [number, number], kind: string) => void,
  heldAt: (point: Point) => void,
): () => void {
  tappedListener = tapped
  heldListener = heldAt
  return () => {
    if (tappedListener === tapped) tappedListener = null
    if (heldListener === heldAt) heldListener = null
  }
}

function tapPlace({ map }: LiveMap, point: { x: number; y: number }) {
  if (!tappedListener) return
  const layers = ['places', 'places-badges'].filter((id) => map.getLayer(id))
  if (layers.length === 0) return
  const box: [[number, number], [number, number]] = [
    [point.x - PLACE_TAP, point.y - PLACE_TAP],
    [point.x + PLACE_TAP, point.y + PLACE_TAP],
  ]
  let best: { at: [number, number]; kind: string; off: number } | null = null
  for (const hit of map.queryRenderedFeatures(box, { layers })) {
    if (hit.geometry.type !== 'Point') continue
    const at = hit.geometry.coordinates as [number, number]
    const shown = map.project(at)
    const off = Math.hypot(shown.x - point.x, shown.y - point.y)
    if (!best || off < best.off) best = { at, kind: String(hit.properties?.kind ?? ''), off }
  }
  if (best) tappedListener(best.at, best.kind)
}

function browse(target: LiveMap) {
  // Measured from here (a glide back cut short may have moved the zoom already: that's no choice).
  target.browsedFrom = target.map.getZoom()
  target.mode = 'browse'
  target.glide = null
  target.touched = performance.now()
  // Browsing, the wheel zooms around the cursor, like any desktop map.
  target.map.scrollZoom.enable()
  useMapBrowsing.setState({ browsing: true })
}

function follow(target: LiveMap) {
  target.mode = 'follow'
  target.ownView = false
  target.glide = null
  target.map.scrollZoom.disable()
  // North up, the arrow stays: it brings the chase view back.
  useMapBrowsing.setState({ browsing: target.northUp })
}

/** Switches the gestures for the screen showing the map: the Maps app moves it, the Dashboard doesn't. */
function setInteractive(target: LiveMap, interactive: boolean) {
  target.interactive = interactive
  const { map } = target
  if (!interactive) {
    target.looking = false
    target.choosing = false
    target.pin.remove()
  }
  for (const handler of [map.dragPan, map.dragRotate]) {
    if (interactive) handler.enable()
    else handler.disable()
  }
  if (!interactive) {
    target.pressed = false
    follow(target)
    // Straight onto the truck.
    target.camera = null
  }
}

/**
 * Restyles the map to the wanted appearance, if it isn't already. Called every frame: until the style
 * itself has loaded, MapLibre refuses paint changes, and the next frame tries again. (Its "is the style
 * loaded" check also waits for every tile, which never settles while driving: a switch made then was lost.)
 */
function syncAppearance(target: LiveMap) {
  if (target.painted === target.wanted) return
  try {
    const { map } = target
    const world = Boolean(map.getLayer('world-sea'))
    for (const { layer, property, value } of paintFor(target.wanted, Boolean(map.getSource(SURFACE_SOURCE)), world)) {
      target.map.setPaintProperty(layer, property, value)
    }
    target.painted = target.wanted
    // The paint of the whole style, the edges light mode leaves out among it.
    target.lightened = null
    // Names' colours follow the appearance.
    redrawPlaceIcons(target)
  } catch {
    // The style is still loading.
  }
}

/** How much of its full size the map is drawn at now (lightMap.ts). */
function shareNow(): number {
  const { light, strongGraphics, mapSharpness, zoom } = useCabin.getState()
  const { strain, screenLayout, truck } = useLive.getState()
  // The map's own pixels are the UI's, each `scale` of the screen's: without it, a screen zoomed in on showed the map
  // stretched, and one drawn smaller than designed (the Smart Dash) had more of it drawn than it shows.
  const scale = zoomedScale(screenProfile(screenLayout, truck).scale, zoom, pageHeight(screenLayout))
  return shareOf(light && !strongGraphics, strain, mapSharpness) * scale
}

/** Light mode's cheaper map, or the whole one, once it changes. Looked at again until the style has loaded. */
function syncLight(target: LiveMap) {
  const { light } = useCabin.getState()
  const ratio = (window.devicePixelRatio || 1) * shareNow()
  if (Math.abs(target.map.getPixelRatio() - ratio) > 0.01) target.map.setPixelRatio(ratio)
  if (target.lightened === light) return
  if (lighten(target.map, mapStyle(target.wanted, target.data).layers, light)) target.lightened = light
}

/** Shows the player's own garages as theirs (the host reads them from their save), once they change.
 * Like the appearance, retried each frame until the style has loaded. */
function syncGarages(target: LiveMap) {
  const owned = useLive.getState().ownedGarages
  const key = owned.join(',')
  if (target.garagesShown === key) return
  try {
    for (const { layer, value } of placeImagesFor(owned)) target.map.setLayoutProperty(layer, 'icon-image', value)
    target.garagesShown = key
  } catch {
    // The style is still loading.
  }
}

/** How often (ms) the part of the map shown is told TruckersMP's reader, and the other players drawn. */
const VIEW_TOLD_EVERY = 500
const PLAYERS_DRAWN_EVERY = 33
/** How far behind the feed's clock (s) the further trucks are drawn: between places it has given, never
 * guessing ahead (guessing ahead went back and forth: owner 2026-10-21). Read every 3 s (truckersmp.ts), each
 * truck's newest place is up to 3 s older than the read, and the feed lags a second or two: 5 s keeps one
 * place ahead to slide to. */
const PLAYERS_BEHIND = 5
/** How far (m) round its centre the part of the map shown reaches at most (tilted, it sees to the horizon). */
const VIEW_REACH = 20000

/** The part of the map shown (the game's x and z), at most [`VIEW_REACH`] round its centre. */
function viewArea(map: maplibregl.Map): Area {
  const bounds = map.getBounds()
  const [x0, z0] = fromLngLat(bounds.getWest(), bounds.getNorth())
  const [x1, z1] = fromLngLat(bounds.getEast(), bounds.getSouth())
  const [cx, cz] = fromLngLat(map.getCenter().lng, map.getCenter().lat)
  return [
    Math.max(Math.min(x0, x1), cx - VIEW_REACH),
    Math.max(Math.min(z0, z1), cz - VIEW_REACH),
    Math.min(Math.max(x0, x1), cx + VIEW_REACH),
    Math.min(Math.max(z0, z1), cz + VIEW_REACH),
  ]
}

/** Draws TruckersMP's other players smoothly (owner 2026-10-21): those around the player where TruckersMP's
 * SDK has them now (the plugin's, as the game draws them); the rest each where it was [`PLAYERS_BEHIND`]
 * seconds ago on the feed's clock, between the places the feed gave it (truckersmp.ts). Tells the reader the
 * part of the map shown (none: nothing is read for it). */
function syncPlayers(target: LiveMap, now: number) {
  if (now - target.viewTold >= VIEW_TOLD_EVERY) {
    target.viewTold = now
    setMapView(hosts.length > 0 ? viewArea(target.map) : null)
  }
  const { tracks, clock } = useTruckersMp.getState()
  const around = useLive.getState().nearby?.players ?? []
  if (hosts.length === 0 || now - target.playersDrawn < PLAYERS_DRAWN_EVERY) return
  // None to draw, and none drawn: nothing to do.
  if (tracks.size === 0 && around.length === 0 && target.playersShown === 0) return
  const source = target.map.getSource<GeoJSONSource>(PLAYERS_SOURCE)
  // The style still loading: next frame.
  if (!source) return
  target.playersDrawn = now
  const point = (x: number, z: number) => ({
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'Point' as const, coordinates: toLngLat(x, z) },
  })
  // Around the player, as the SDK has them; the feed's own place for them left out.
  const close = new Set(around.map(([id]) => id))
  const t = now / 1000 + (clock ?? 0) - PLAYERS_BEHIND
  const features = [
    ...around.map(([, x, z]) => point(x, z)),
    ...[...tracks].filter(([id]) => !close.has(id)).map(([, samples]) => point(...trackAt(samples, t))),
  ]
  target.playersShown = features.length
  source.setData({ type: 'FeatureCollection', features })
}

/** How far ahead along the route driven (m, the world's own: about 20 minutes' drive) its traffic is shown. */
const TRAFFIC_AHEAD = 25000
/** How often (ms) the route ahead is worked out again, for its traffic. */
const AHEAD_EVERY = 2000
/** How far off a raised road's height the truck can be and still be on it, m: less than a road under it is. */
const TRUCK_ON_SURFACE = 3
/** How quickly the puck goes up to and down from a raised road, ms. */
const PUCK_RISE_MS = 200

/** Under TruckersMP, driving a route: the traffic on the route ahead, over its blue line (owner 2026-10-21),
 * from the trucks along it (truckersmp.ts reads its corridor). While routes are offered, theirs is shown
 * instead (Destinations.tsx). */
function syncRouteTraffic(target: LiveMap, now: number) {
  if (target.overview) return
  const shown = target.routeShown
  const progress = target.progress
  if (!useLive.getState().truckersmp || !shown?.route || !progress) {
    if (target.ahead) {
      target.ahead = null
      target.aheadShown = null
      setRouteAhead(null)
      showTraffic([])
    }
    return
  }
  if (!target.ahead || now - target.aheadTold >= AHEAD_EVERY) {
    target.aheadTold = now
    target.ahead = routeAhead(shown.spans, progress.span, TRAFFIC_AHEAD)
    target.aheadShown = null
    setRouteAhead(corridorOf(target.ahead))
  }
  const { aheadAlong } = useTruckersMp.getState()
  if (aheadAlong !== target.aheadShown) {
    target.aheadShown = aheadAlong
    showTraffic(trafficAlong(target.ahead, aheadAlong))
  }
}

/** Shows the traffic on the route previewed (traffic.ts: TruckersMP's), over it; none to clear it. */
export function showTraffic(stretches: readonly TrafficStretch[]) {
  const source = live?.map.getSource<GeoJSONSource>(TRAFFIC_SOURCE)
  if (!source) return
  source.setData({
    type: 'FeatureCollection',
    features: stretches
      .filter(({ line }) => line.length > 1)
      .map(({ line, level }) => ({
        type: 'Feature',
        properties: { level },
        geometry: { type: 'LineString', coordinates: line.map(([x, z]) => toLngLat(x, z)) },
      })),
  })
}

/** Draws the place icons the map has again, for its appearance (names' colours) and type. */
function redrawPlaceIcons({ map, painted }: LiveMap) {
  const pixelRatio = window.devicePixelRatio || 1
  const fontFamily = getComputedStyle(document.body).fontFamily
  for (const id of map.listImages()) {
    const icon = parsePlaceIcon(id)
    if (icon?.name) {
      map.updateImage(id, drawPlaceIcon(icon.kind, icon.name, painted, pixelRatio, fontFamily, nameScale()))
    }
  }
}

/** The screens showing the map, latest last: it's in the latest, and goes back when that one closes. */
const hosts: { element: HTMLElement; interactive: boolean }[] = []
let frame: number | null = null
/** The next step waits for this instead, while the screen rests (state/rest.ts). */
let waiting: ReturnType<typeof setTimeout> | undefined
/** The map's own frame is moving its camera ([`updateCamera`]). */
let stepping = false
/** The map has asked to be drawn since it last was ([`drawInStep`]). */
let asked = false

/**
 * The map drawn only by the loop that follows the truck, at its pace, in the same display frame as the puck and the names
 * over it. By itself it draws in the frame after it's asked to: its picture came one frame behind the puck's, and the page
 * made two frames of each step (60 a second in light mode, half with nothing new on them), each copied to the game. Moved
 * by the player's hand, or with nobody following the truck on it, it draws as it always has.
 */
function drawInStep(map: maplibregl.Map) {
  const draw = map.triggerRepaint.bind(map)
  map.triggerRepaint = () => {
    if (frame !== null && live?.map === map && live.mode !== 'browse') asked = true
    else {
      live?.map === map && live.between.reset()
      draw()
    }
  }
}

/** The map's steps from one it's drawn in to the next, its last picture moved in those between (between.ts): one more of
 * those where the graphics card has little to spare. */
const drawnEvery = () => (useCabin.getState().light || useLive.getState().strain ? 3 : 2)

/** Draws the map if it asked to be; or, its last picture still doing with a little moving, moves that. */
function drawAsked(target: LiveMap) {
  if (!asked) return
  const { map } = target
  // The screen changing: drawn once for it, and then not until it's done, the graphics card left to the change.
  const changing = transitionStarted()
  if (changing !== null && target.drawnAt > changing) return
  target.sinceDrawn++
  if (target.sinceDrawn < drawnEvery() && target.mode !== 'browse' && target.between.move()) return
  asked = false
  target.sinceDrawn = 0
  try {
    map.redraw()
    target.drawnAt = performance.now()
    target.between.drawn()
  } catch (error) {
    // As the map does itself: a framebuffer not ready (its size just changed) is drawn the next time.
    if (!/framebuffer/i.test(String(error))) throw error
    asked = true
  }
}

/**
 * Shows the live map in `host` and follows the truck there (letting the player move it if `interactive`),
 * until the returned function is called (the map then stays alive, ready for the next screen).
 */
export function showLiveMap(
  host: HTMLElement,
  data: MapData,
  appearance: Appearance,
  interactive: boolean,
): () => void {
  collectSamples()
  if (live?.data !== data) {
    stopLoop()
    live?.map.remove()
    live = create(data, appearance)
    // Development: the map, for inspecting it from the browser's console.
    if (import.meta.env.DEV) Object.assign(window, { truckplayMap: live.map, truckplayRaised: live.raised, truckplayMeshes: live.meshes })
  }
  live.wanted = appearance
  syncAppearance(live)
  syncLight(live)
  const entry = { element: host, interactive }
  hosts.push(entry)
  place()
  return () => {
    hosts.splice(hosts.lastIndexOf(entry), 1)
    place()
  }
}

/** The fewest frames a second the map is drawn at now. */
function paceNow(): number {
  if (useLive.getState().strain) return STRAIN_PACE
  // Every display frame only for a player who asked for 60: each is another picture for the game to take. (The map itself
  // is drawn in every other one: between.ts.)
  return useCabin.getState().fps === 60 ? LEAST_PACE : LIGHT_PACE
}

function stopLoop() {
  if (frame !== null) cancelAnimationFrame(frame)
  clearTimeout(waiting)
  waiting = undefined
  frame = null
}

// Awake again: the loop goes on at the next display frame, not after its wait.
useRest.subscribe(({ calm }, before) => {
  if (calm || !before.calm || waiting === undefined) return
  stopLoop()
  place()
})

/** Whether the map can be seen: the screen looked at, and not black for the FPS test. */
const seen = ({ watched, resting }: { watched: boolean; resting: boolean }) => watched && !resting

// Seen again: straight onto the truck.
useLive.subscribe((state, before) => {
  if (!seen(state) || seen(before) || !live) return
  live.camera = null
  place()
})

/** Puts the map in the latest screen showing it, following the truck while any does. */
function place() {
  if (!live) return
  const current = live
  const host = hosts.at(-1)
  if (!host) {
    current.element.remove()
    stopLoop()
    // Shown nowhere: TruckersMP's players around what it last showed are read no more.
    setMapView(null)
    return
  }
  if (current.element.parentElement !== host.element) {
    host.element.appendChild(current.element)
    // Its picture is made anew with its size: not for the size it has.
    const { width, height } = current.map.transform
    const [across, down] = [current.element.clientWidth, current.element.clientHeight]
    if (width !== across || height !== down) current.map.resize()
    else current.map.triggerRepaint()
    // Straight onto the truck, without easing in from wherever the camera was.
    current.camera = null
  }
  if (current.interactive !== host.interactive) setInteractive(current, host.interactive)
  if (frame === null) {
    let lastFrame = performance.now()
    const display = displayClock()
    const step = (now: number) => {
      // Nobody sees it: it rests until somebody does (below).
      if (!seen(useLive.getState())) {
        frame = null
        return
      }
      if (useRest.getState().calm) {
        waiting = setTimeout(() => {
          waiting = undefined
          frame = requestAnimationFrame(step)
        }, FRAME_MS)
      } else {
        frame = requestAnimationFrame(step)
      }
      // On every display frame, or evenly every few on a fast one (frameCap.ts): each frame drawn here redraws every
      // 3D building in view (a player's log, 2026-10-27: the cab page's share up to 4x in towns), and the host hands
      // the game a new one in each of its 60 a second only if they come evenly and more often than that.
      const frameMs = display.tick(now)
      if (!mapFrameDue(now, lastFrame, frameMs, paceNow())) return
      const dt = Math.min(now - lastFrame, 100)
      lastFrame = now
      truckShown = smoothed(samples, now)
      syncAppearance(current)
      syncLight(current)
      syncGarages(current)
      syncPlayers(current, now)
      syncRouteTraffic(current, now)
      syncRoute(current)
      syncCanopies(current, now)
      current.raised?.update(now)
      current.meshes?.update(now)
      stepping = true
      updateCamera(current, now, dt)
      stepping = false
      current.puck.draw()
      showLabels(current)
      keepView(current, now)
      drawAsked(current)
    }
    frame = requestAnimationFrame(step)
  }
}

/** How near a tap (px) picks a route offered: a finger's width either side of its line. */
const OFFERED_TAP = 16
/** The layers the routes offered are drawn in (style.ts). */
const OFFERED_LAYERS = ['offered-picked', 'offered-picked-casing', 'offered', 'offered-casing']

/** Picks the route offered whose line is under `point`: where the one picked runs too (a road they share), it
 * stays picked. */
function pickOffered(target: LiveMap, point: { x: number; y: number }, pick: (index: number) => void) {
  const { map } = target
  const layers = OFFERED_LAYERS.filter((id) => map.getLayer(id))
  if (layers.length === 0) return
  const hits = map.queryRenderedFeatures(
    [
      [point.x - OFFERED_TAP, point.y - OFFERED_TAP],
      [point.x + OFFERED_TAP, point.y + OFFERED_TAP],
    ],
    { layers },
  )
  const indices = hits.map((hit) => hit.properties?.index).filter((index): index is number => typeof index === 'number')
  if (indices.length === 0 || hits.some((hit) => hit.properties?.picked === true)) return
  pick(indices[0])
}

/** How far the map's edges are covered by what stands over it (px, in the map's own units): the search panel, the trip's
 * sheet once it's open. What's shown is framed beside them. */
function covered(map: maplibregl.Map): { left: number; right: number } {
  const container = map.getContainer()
  const box = container.getBoundingClientRect()
  const cover = { left: 0, right: 0 }
  if (box.width === 0) return cover
  // The screen may be scaled: the map's own pixels.
  const own = container.clientWidth / box.width
  for (const panel of document.querySelectorAll('.map-tile .map-search:not(.closing), .map-tile .trip-sheet[data-open]')) {
    const { left, right } = panel.getBoundingClientRect()
    if (left + right < box.left + box.right) cover.left = Math.max(cover.left, (right - box.left) * own)
    else cover.right = Math.max(cover.right, (box.right - left) * own)
  }
  return cover
}

/** The room left round what's framed, px: at the sides and the bottom, and at the top, where the turn and the speed are. */
const FRAME_ROOM = 64
const FRAME_TOP = 130
const FRAME_BOTTOM = 90
/** As near as a whole route or a place is framed. */
const FRAME_MAX_ZOOM = 14.5

/** Moves the map over all of `points` (metres), from above and north up, in the part nothing stands over. */
function frameOn(target: LiveMap, points: Iterable<Point>, maxZoom = FRAME_MAX_ZOOM) {
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const [x, z] of points) {
    ;[x0, x1, z0, z1] = [Math.min(x0, x), Math.max(x1, x), Math.min(z0, z), Math.max(z1, z)]
  }
  if (x0 > x1) return
  const { map } = target
  const { clientWidth, clientHeight } = map.getContainer()
  const cover = covered(map)
  const view = framed(toLngLat(x0, z1), toLngLat(x1, z0), clientWidth, clientHeight, {
    left: cover.left + FRAME_ROOM,
    right: cover.right + FRAME_ROOM + (cover.right > 0 ? 0 : 50),
    top: Math.min(FRAME_TOP, clientHeight * 0.25),
    bottom: Math.min(FRAME_BOTTOM, clientHeight * 0.14),
  })
  const zoom = Math.min(maxZoom, Math.max(MIN_ZOOM, view.zoom))
  stir()
  map.easeTo({ ...view.at(zoom), zoom, pitch: 0, bearing: 0, padding: NO_PADDING, duration: 900 })
}

const NO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 }

/** The whole of the route still to go, from the truck to its end; back on the truck with the arrow, or by itself after a
 * while. */
export function showWholeRoute() {
  const shown = live?.routeShown
  if (!live || !shown || shown.spans.length === 0) return
  browse(live)
  live.ownView = true
  const { progress } = live
  const points = shown.spans.slice(progress?.span ?? 0).flat()
  frameOn(live, progress ? [...points, progress.at] : points)
}

/** Shows a place (lng, lat) with a pin on it, for as long as its card is open; `null`: back on the truck. */
export function showPlaceOnMap(at: [number, number] | null) {
  if (!live) return
  if (!at) {
    live.pin.remove()
    if (live.looking) {
      live.looking = false
      recentreLiveMap()
    }
    return
  }
  browse(live)
  live.looking = true
  live.ownView = true
  live.pin.setLngLat(at).addTo(live.map)
  frameOn(live, [fromLngLat(...at)])
}

/** Goes to look at a point (metres): a turn of the list, a stop. Back by itself after a while. */
export function lookAt(point: Point) {
  if (!live) return
  browse(live)
  live.ownView = true
  frameOn(live, [point], 15.5)
}

/** Choosing a place on the map: from above and north up, the map stays wherever it's moved until it's done. */
export function chooseOnLiveMap(on: boolean) {
  if (!live || live.choosing === on) return
  live.choosing = on
  if (!on) {
    recentreLiveMap()
    return
  }
  browse(live)
  live.ownView = true
  stir()
  live.map.easeTo({ zoom: Math.min(live.map.getZoom(), CHOOSE_ZOOM), pitch: 0, bearing: 0, padding: NO_PADDING, duration: 600 })
}

const CHOOSE_ZOOM = 13.5

/** The middle of the map (metres), under the pin while a place is chosen. */
export function liveMapCentre(): Point | null {
  return live ? fromLngLat(...(live.map.getCenter().toArray() as [number, number])) : null
}

/** Calls `listener` each time the map has stopped moving; returns a function that stops it. */
export function onMapSettled(listener: () => void): () => void {
  const map = live?.map
  map?.on('moveend', listener)
  return () => map?.off('moveend', listener)
}

/** The player's stops along the route, each a numbered mark on it. */
function syncStops(target: LiveMap) {
  const { route, routeStops } = useLive.getState()
  const { stops } = target
  if (stops.shown === routeStops && stops.route === route) return
  for (const marker of stops.markers) marker.remove()
  target.stops = {
    shown: routeStops,
    route,
    markers: routeStops.flatMap((node, index) => {
      const at = route?.nodes[node]?.position
      if (!at) return []
      const element = document.createElement('div')
      element.className = 'map-stop'
      element.textContent = String(index + 1)
      const marker = new maplibregl.Marker({ element, pitchAlignment: 'viewport', rotationAlignment: 'viewport' })
      return [marker.setLngLat(toLngLat(...at)).addTo(target.map)]
    }),
  }
}

/** Shows the routes offered before Go (`lines`, `[x, z]` metres each), `picked` in the route's blue over the
 * others, `onPick` called with a route's index as its line is tapped; none to clear them. */
export function showOfferedRoutes(lines: Point[][], picked: number | null, onPick?: (index: number) => void) {
  const source = live?.map.getSource<GeoJSONSource>(OFFERED_SOURCE)
  if (!live || !source) return
  live.offeredPick = lines.length > 0 ? (onPick ?? null) : null
  // Offered, the map shows them all, from above (as Apple Maps' Directions), in the part the search panel
  // leaves free; gone, it's back on the truck.
  if (lines.length > 0 && !live.overview) {
    browse(live)
    live.overview = true
    live.ownView = true
    frameOn(live, lines.flat())
  } else if (lines.length === 0 && live.overview) {
    live.overview = false
    // Back on the truck at the zoom the player had before the routes were offered: zooming out to show them
    // all was the map's doing, not a zoom they chose (owner 2026-10-21). (A place looked at stays.)
    if (!live.looking) recentreLiveMap()
  }
  // The picked one last: drawn over the others where they share roads.
  const order = lines
    .map((line, index) => ({ line, index, picked: index === picked }))
    .sort((a, b) => +a.picked - +b.picked)
  source.setData({
    type: 'FeatureCollection',
    features: order
      .filter(({ line }) => line.length > 1)
      .map(({ line, index, picked }) => ({
        type: 'Feature',
        properties: { picked, index },
        geometry: { type: 'LineString', coordinates: line.map(([x, z]) => toLngLat(x, z)) },
      })),
  })
}

/** The route as the map draws it, and where the truck is along it this frame (`null`: no route, or the
 * truck not placed on it yet). */
export function liveRouteProgress(): { spans: Spans; progress: Progress } | null {
  const spans = live?.routeShown?.spans
  const progress = live?.progress
  return spans && spans.length > 0 && progress ? { spans, progress } : null
}

export function setLiveMapAppearance(appearance: Appearance) {
  if (!live) return
  live.wanted = appearance
  syncAppearance(live)
}

/** Glides the map back onto the truck, behind it (the arrow): from a map moved away, or from north up. */
export function recentreLiveMap() {
  if (!live || (live.mode !== 'browse' && !live.northUp)) return
  live.northUp = false
  glideToTruck(live)
  useMapBrowsing.setState({ browsing: false })
}

/** Turns the map north up and looks down from above, following the truck still (the compass tapped, as
 * CarPlay's Maps does); the arrow appears, and brings the chase view back (owner 2026-10-21). */
export function northUpLiveMap() {
  if (!live || live.northUp) return
  live.northUp = true
  glideToTruck(live)
  useMapBrowsing.setState({ browsing: true })
}

/** Glides from where the map is to the following camera ([`updateCamera`]): behind the truck, or north up. */
function glideToTruck(target: LiveMap) {
  // By itself, after a while browsed: glided, not in steps.
  stir()
  const { map } = target
  // A zoom the player chose while browsing (the wheel, the buttons) stays: the camera follows at it.
  if (target.mode === 'browse' && !target.ownView && Math.abs(map.getZoom() - target.browsedFrom) > 0.01) {
    const speed = truckAt(samples, performance.now() - FOLLOW_DELAY_MS)?.speed ?? 0
    target.zoomOffset = zoomOffsetFor(map.getZoom(), speed)
  }
  target.glide = {
    from: {
      center: map.getCenter().toArray() as [number, number],
      zoom: map.getZoom(),
      bearing: map.getBearing(),
      pitch: map.getPitch(),
    },
    fromTop: map.getPadding().top ?? 0,
    started: performance.now(),
  }
  target.mode = 'return'
  map.scrollZoom.disable()
}

/** Zooms in (1) or out (-1) a step: the following camera closer or further, or the browsed map. */
export function zoomLiveMap(direction: 1 | -1) {
  if (!live) return
  live.touched = performance.now()
  // Browsing, or with no truck to follow (none yet: the camera only follows one), the map itself zooms.
  const following = truckAt(samples, performance.now() - FOLLOW_DELAY_MS) !== null
  if (live.mode === 'browse' || !following) {
    live.map.easeTo({ zoom: live.map.getZoom() + direction, duration: 300 })
  } else {
    live.zoomOffset = clampZoomOffset(live.zoomOffset + direction)
  }
}

/**
 * Shows the place names that fit: only places near enough to matter at this zoom (the tilted view reaches
 * to the horizon, where everything far away would pile up, and the game's distances between cities are
 * short), and of those, none overlapping a more important one.
 */
function showLabels(target: LiveMap) {
  const { map, labels } = target
  const centre = map.getCenter().toArray() as [number, number]
  const { clientWidth: width, clientHeight: height } = map.getContainer()
  // Only when the view has changed: placing them projects every name.
  const view = `${centre} ${map.getZoom()} ${map.getBearing()} ${map.getPitch()} ${width}x${height}`
  if (view === target.labelsPlacedFor) return
  target.labelsPlacedFor = view
  const range = labelRange(map.getZoom(), width)
  const boxes = labels.map((label) => {
    if (metresBetween(centre, label.at) > range) return null
    const { x, y } = map.project(label.at)
    if (x < -label.width || x > width + label.width || y < -label.height || y > height + label.height) return null
    return { x, y, width: label.width, height: label.height }
  })
  const shown = placeLabels(boxes, LABEL_GAP)
  labels.forEach(({ marker }, index) => {
    const visible = marker.getElement().isConnected
    if (shown.has(index) && !visible) marker.addTo(map)
    else if (!shown.has(index) && visible) marker.remove()
  })
}

/** A unit direction on the ground (x east, z south) for a compass bearing (degrees). */
function along(bearing: number): Point {
  const radians = (bearing * Math.PI) / 180
  return [Math.sin(radians), -Math.cos(radians)]
}

/** A route source's data. */
type LineData = Parameters<GeoJSONSource['setData']>[0]

const NO_LINE: LineData = { type: 'FeatureCollection', features: [] }

/** The route line, in its stretches `lines`. */
function linesOf(lines: Point[][]): LineData {
  if (lines.length === 0) return NO_LINE
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'MultiLineString', coordinates: lines.map((line) => line.map(([x, z]) => toLngLat(x, z))) },
  }
}

/** How often the canopies over the truck are looked for, ms. */
const CANOPIES_EVERY_MS = 400

/**
 * Leaves the canopies the truck is under out of the raised buildings, and every other one in (owner
 * 2026-10-22: a filling station's or a border crossing's roof would cover the truck). From the tiles loaded;
 * the layer's filter changed only when they change.
 */
function syncCanopies(target: LiveMap, now: number) {
  const { canopies, map } = target
  if (now - canopies.at < CANOPIES_EVERY_MS || !map.getLayer(BUILDING_LAYER)) return
  canopies.at = now
  const truck = samples.at(-1)
  if (!truck) return
  const found = map.querySourceFeatures(MAP_SOURCE, {
    sourceLayer: 'building',
    filter: ['==', ['get', 'kind'], 'canopy'],
  })
  const shapes: Canopy[] = found.flatMap((feature) => {
    const id = feature.properties?.id
    const geometry = feature.geometry
    if (typeof id !== 'number') return []
    if (geometry.type === 'Polygon') return [{ id, rings: geometry.coordinates as [number, number][][] }]
    if (geometry.type === 'MultiPolygon') {
      return geometry.coordinates.map((rings: number[][][]) => ({ id, rings: rings as [number, number][][] }))
    }
    return []
  })
  const hidden = canopiesOver(shapes, toLngLat(truck.x, truck.z))
  const key = hidden.join(',')
  if (key === canopies.hidden) return
  canopies.hidden = key
  map.setFilter(BUILDING_LAYER, buildingFilter(hidden))
}

/**
 * Draws the game's GPS route (route.ts) as it changes, and the part ahead of the truck as it moves: the
 * rest of the route only when the truck reaches its next span, the head (to the end of the truck's span)
 * every half metre, so a parked truck leaves the map idle. Until the style has loaded, its sources aren't
 * there, and the next frame tries again.
 */
function syncRoute(target: LiveMap) {
  const { map, destination } = target
  const rest = map.getSource<GeoJSONSource>(ROUTE_SOURCE)
  const head = map.getSource<GeoJSONSource>(ROUTE_HEAD_SOURCE)
  target.progress = null
  if (!rest || !head) return
  syncStops(target)
  const { route, routeNext } = useLive.getState()
  if (target.routeShown?.route !== route) {
    target.routeShown = {
      route,
      spans: route ? routeSpans(route.nodes, route.paths, route.shifts) : [],
      restAfter: null,
      headFrom: null,
      heights: new Map(),
      heightsFor: null,
      restRaised: [],
      headRaised: [],
    }
    const end = route?.nodes.at(-1)
    if (end) {
      destination.setLngLat(toLngLat(...end.position))
      if (!destination.getElement().isConnected) destination.addTo(map)
    } else {
      rest.setData(NO_LINE)
      head.setData(NO_LINE)
      target.raised?.showRoute([])
      destination.remove()
    }
  }
  const shown = target.routeShown
  // The raised roads the route is on come and go with the tiles round the view.
  if (route && target.raised && shown.heightsFor !== target.raised.tilesChanged()) {
    shown.heightsFor = target.raised.tilesChanged()
    shown.heights = routeHeights(shown.spans, route.heights, target.raised.surfaceAt)
    shown.restAfter = null
    shown.headFrom = null
  }
  const truck = truckShown
  // The way the truck faces, on the ground (x east, z south), from its compass bearing.
  const facing = truck && along(bearingOf(truck.heading))
  const found = route && truck ? progressOf(shown.spans, routeNext, [truck.x, truck.z], facing ?? undefined) : null
  // Short of the route's start, the line runs from the truck to it, and the truck is shown where it is.
  const approach = found && truck && facing ? approachLine(shown.spans, found, [truck.x, truck.z], facing) : null
  target.progress = found && truck && approach ? { ...found, at: [truck.x, truck.z], distance: 0 } : found
  const progress = target.progress
  if (!progress) return
  const { heights } = shown
  if (progress.span !== shown.restAfter) {
    const { flat, raised } = cutRaised(restLine(shown.spans, progress.span), (point) => heights.get(point) ?? 0)
    rest.setData(linesOf(flat))
    shown.restRaised = raised
    shown.restAfter = progress.span
    shown.headFrom = null
  }
  const moved = shown.headFrom
    ? Math.hypot(progress.at[0] - shown.headFrom[0], progress.at[1] - shown.headFrom[1])
    : Infinity
  if (moved >= Math.max(ROUTE_HEAD_LEAST, ROUTE_HEAD_STEP / pixelsPerMetre(map.getZoom()))) {
    const line = approach ? [...approach, ...shown.spans[0].slice(1)] : headLine(shown.spans, progress)
    const atHeight = heightOnSpan(shown.spans[progress.span], progress, heights)
    const { flat, raised } = cutRaised(line, (point) => (point === progress.at ? atHeight : (heights.get(point) ?? 0)))
    head.setData(linesOf(flat))
    shown.headRaised = raised
    shown.headFrom = progress.at
    target.raised?.showRoute([...shown.headRaised, ...shown.restRaised])
  }
}

/** How quickly the map tilts between flat and slanted, ms; this near (degrees) it's there. */
const PITCH_TAU_MS = 220
const PITCH_THERE = 0.2

function tilted(from: number, to: number, dt: number): number {
  const next = damp(from, to, dt, PITCH_TAU_MS)
  return Math.abs(next - to) < PITCH_THERE ? to : next
}

/** What the route's next turn adds to the camera's zoom (camera.ts `turnZoom`), the truck at `at`. */
function nextTurnZoom(at: Point, speed: number): number {
  const { route, routeNext } = useLive.getState()
  // In order along the route: the first not passed (the truck's in its junction until the node after it).
  const turn = route?.maneuvers.find(({ node }) => node >= routeNext - 1)
  const place = turn && route?.nodes[turn.node]?.position
  return place ? turnZoom(Math.hypot(place[0] - at[0], place[1] - at[1]), speed) : 0
}

/** The map slanted behind the truck, or flat from above, from now on; back on the truck if it was moved away. */
export function tiltLiveMap(on: boolean) {
  useCabin.setState({ map3d: on })
  stir()
  recentreLiveMap()
}

function updateCamera(target: LiveMap, now: number, dt: number) {
  const truck = truckShown
  const { map, puck } = target
  if (!truck) return

  // The puck goes with the truck whatever the camera does: on the route, in the middle of its road.
  const shown: Point = target.progress ? snapToRoute(target.progress, [truck.x, truck.z]) : [truck.x, truck.z]
  const position = toLngLat(...shown)
  const bearing = bearingOf(truck.heading)
  let lift: [number, number] = [0, 0]
  if (target.raised) {
    // On a raised road, up there with it. Eased: a point off a road's edge isn't a drop.
    const surface = target.raised.surfaceAt(shown[0], shown[1], truck.y, TRUCK_ON_SURFACE)
    target.puckHeight += ((surface?.drawn ?? 0) - target.puckHeight) * Math.min(dt / PUCK_RISE_MS, 1)
    lift = target.raised.screenLift(shown[0], shown[1], target.puckHeight)
    // The flag at the end of the route too, on the road the route ends on.
    const end = target.routeShown?.spans.at(-1)?.at(-1)
    if (end) target.destination.setOffset(target.raised.screenLift(end[0], end[1], target.routeShown?.heights.get(end) ?? 0))
  }
  puck.at(position, bearing, lift)

  if (target.mode === 'browse') {
    const kept = target.overview || target.looking || target.choosing
    if (!target.pressed && !kept && now - target.touched > AUTO_RECENTRE_MS) recentreLiveMap()
    return
  }

  const closer = target.zoomOffset > -1 ? nextTurnZoom(shown, truck.speed) : 0
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoomForSpeed(truck.speed) + target.zoomOffset + closer))
  const height = map.getContainer().clientHeight
  // Behind the truck: facing its way, tilted, the truck low on the screen. North up: from above, the truck in
  // the middle.
  const wanted = target.northUp
    ? { bearing: 0, pitch: 0, top: 0 }
    : { bearing, pitch: useCabin.getState().map3d ? PITCH : 0, top: height * (PUCK_FROM_TOP - 0.5) * 2 }
  const padding = { top: wanted.top, bottom: 0, left: 0, right: 0 }

  if (target.mode === 'return' && target.glide) {
    // Towards where the following camera is now (the truck moves on while it glides).
    const t = (now - target.glide.started) / GLIDE_MS
    const eased = easeInOut(t)
    const towards = { center: position, zoom, bearing: wanted.bearing, pitch: wanted.pitch }
    const top = target.glide.fromTop + (wanted.top - target.glide.fromTop) * eased
    moveCamera(map, blendPose(target.glide.from, towards, eased), { ...padding, top })
    if (t >= 1) {
      follow(target)
      target.camera = { bearing: wanted.bearing, zoom, pitch: wanted.pitch }
    }
    return
  }

  target.camera = target.camera
    ? {
        bearing: dampBearing(target.camera.bearing, wanted.bearing, dt, BEARING_TAU_MS),
        zoom: damp(target.camera.zoom, zoom, dt, ZOOM_TAU_MS),
        pitch: tilted(target.camera.pitch, wanted.pitch, dt),
      }
    : { bearing: wanted.bearing, zoom, pitch: wanted.pitch }
  // Held still while a button is down, so a drag can start (moving the camera cancels it).
  if (target.pressed) return
  const pose = { center: position, bearing: target.camera.bearing, zoom: target.camera.zoom, pitch: target.camera.pitch }
  moveCamera(map, pose, padding)
}

/**
 * Moves the map to `pose`, unless it's there already: every move draws the whole map again, so a parked
 * truck (and a camera that has settled) leaves the map, and the GPU the game shares, idle.
 */
function moveCamera(
  map: maplibregl.Map,
  pose: CameraPose,
  padding: { top: number; bottom: number; left: number; right: number },
) {
  const current = {
    center: map.getCenter().toArray() as [number, number],
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
  }
  if (samePose(current, pose) && Math.abs((map.getPadding().top ?? 0) - padding.top) < 0.01) return
  map.jumpTo({ ...pose, padding })
  // The truck put somewhere else while the screen rested (a ferry, a teleport): the way there is shown as any other.
  // (Not for the last of a stop's easing, too little to be seen.)
  if (useRest.getState().calm && farPose(current, pose)) stir()
}

// Development: when this module is replaced (Vite hot reload), the old map goes with it, so a new one
// doesn't land on top.
import.meta.hot?.dispose(() => {
  stopLoop()
  stopTextSize?.()
  live?.element.remove()
  live?.map.remove()
})
