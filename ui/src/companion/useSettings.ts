import type { IconStyle } from '../shared/customize'
import type { ClusterColor, ClusterTheme, ClusterView, Equalizer, Units } from '../shared/host'
import { call, on } from './bridge'
import { useCallback, useEffect, useState } from 'react'

/** The player's settings. Mirrors `truckplay_host::settings::Settings`; the app owns and saves them. */
/** TruckPlay's instrument cluster, and where on the truck's display (`truckplay_host::settings::ClusterSettings`), percent. */
export interface Cluster {
  on: boolean
  view: ClusterView
  theme: ClusterTheme
  color: ClusterColor
  /** Notifications on it. */
  notices: boolean
  /** A warning while a vehicle is in a blind spot. */
  blind: boolean
  width: number
  height: number
  right: number
  lower: number
}

export interface Settings {
  interaction: {
    /** The key that uses the screen. */
    key: KeyCode
    /** Held while using the screen, or pressed once to start and again to stop. */
    mode: InteractionMode
    /** Cursor speed multiplier, `SENSITIVITY.min`..`SENSITIVITY.max`. */
    sensitivity: number
  }
  /** What TruckPlay does from the game, by the player's keys. */
  keybinds: Record<KeybindId, Binding>
  screen: {
    truckStrip: TruckStrip
    /** How large everything on the screen is, and the cursor, percent (cabin/state/zoom.ts). */
    zoom: number
    cursorSize: number
  }
  /** How the screen looks (Customize): a wallpaper's id and one of the player's icon sets, by name; `null`:
   * none chosen (the cab's default wallpaper, TruckPlay's own icons). */
  look: {
    wallpaper: string | null
    iconSet: string | null
    /** Light or dark icons, or as the screen is. */
    iconStyle: IconStyle
  }
  /** The graphics card the screen is drawn on: one the player chose (an `Adapter`'s id), or `null`:
   * TruckPlay picks (the game's). */
  graphics: {
    gpu: string | null
    /** Light mode, for weaker PCs. */
    light: boolean
    /** How much of its full size the map is drawn at, percent; `null`: as TruckPlay sees fit. */
    mapSharpness: number | null
    /** The most frames a second given to the game; `null`: as light mode says. */
    fps: number | null
  }
  /** The cab's sound: its Equalizer (the cab's own Settings) and which of a coach's speakers play (here, never in
   * the cab). */
  sound: {
    equalizer: Equalizer
    custom: boolean
    coach: CoachSpeakers
  }
  /** The cab's map: whether its buildings rise from it, and its bridges and ramps; and whether the maps are
   * prepared faster (every processor thread, up to 80% of the memory). */
  map: {
    buildings: boolean
    roads: boolean
    fullSpeed: boolean
  }
  /** The language TruckPlay speaks in the cab and here: one of the game's (`de_de`), or `null`: the game's. */
  language: string | null
  /** Mirrors `truckplay_host::settings::Options`. */
  options: { startMinimized: boolean; tray: boolean; volumeStep: number; blockAds: boolean; microphone: string | null; speak: boolean; rest: boolean; focus: boolean; cluster: Cluster; units: Units }
}

/** Mirrors `truckplay_host::settings::CoachSpeakers`: a coach plays through its driver's pair, or through every
 * unit over the passengers' seats. */
export type CoachSpeakers = 'driver' | 'passengers'

/** Mirrors `truckplay_host::settings::TruckStrip`: the truck's own strip beside TruckPlay, kept or not. */
export type TruckStrip = 'auto' | 'off'

/** Mirrors `truckplay_host::settings::KeyCode`: a key of the keyboard or a button of the mouse, as Windows
 * numbers it (its virtual-key code: 0x05 the mouse's back button, 0x31 the 1 key, 0xA4 Left Alt). */
export type KeyCode = number

/** The keys the onboarding offers to hold (its keycaps), by the names their words have. */
export type KeyPreset = 'leftAlt' | 'rightCtrl' | 'mouseBack' | 'mouseForward'

export const KEY_PRESETS: Record<KeyPreset, KeyCode> = {
  leftAlt: 0xa4,
  rightCtrl: 0xa3,
  mouseBack: 0x05,
  mouseForward: 0x06,
}

/** The key TruckPlay starts with: Left Alt. */
export const DEFAULT_KEY = KEY_PRESETS.leftAlt

/** Mirrors `truckplay_host::settings::InteractionMode`. */
export type InteractionMode = 'hold' | 'toggle'

/** Mirrors `truckplay_host::settings::Keybinds`: the playing music's volume up and down, play/pause, and the
 * screen's brightness down and up. */
export type KeybindId = 'volumeUp' | 'volumeDown' | 'playPause' | 'brightnessDown' | 'brightnessUp' | 'assistant' | 'clusterView'

/** In a row as their default keys are (1 to 5), as on a stereo: volume down, play/pause, volume up; then
 * brightness down and up. */
export const KEYBIND_IDS: KeybindId[] = ['volumeDown', 'playPause', 'volumeUp', 'brightnessDown', 'brightnessUp', 'assistant', 'clusterView']

/** Mirrors `truckplay_host::settings::Binding`: a key, pressed alone or while using the screen (holding its
 * key, or toggled on). */
export interface Binding {
  key: KeyCode
  withInteractionKey: boolean
}

/** The keybind `key` is taken by, if any: the screen's key can't be one, alone or with it (`null`: none). */
export function keybindOf(settings: Settings, key: KeyCode): KeybindId | null {
  return KEYBIND_IDS.find((id) => settings.keybinds[id].key === key) ?? null
}

/** Mirrors `truckplay_host::settings::Sensitivity` (the app corrects anything outside it). */
export const SENSITIVITY = { min: 0.5, max: 3, step: 0.1 }

export interface SettingsState {
  /** `null` until loaded. */
  settings: Settings | null
  /** Saves new settings; the app applies them at once. */
  update(settings: Settings): Promise<void>
  /** Why the last save failed, if it did. */
  error: string | null
}

/** The current settings, kept in step with every change (from this window or another). */
export function useSettings(): SettingsState {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    call<Settings>('get_settings').then((loaded) => active && setSettings(loaded))
    const stop = on<Settings>('settings-changed', setSettings)
    return () => {
      active = false
      stop()
    }
  }, [])

  const update = useCallback(async (next: Settings) => {
    setSettings(next)
    try {
      setSettings(await call<Settings>('update_settings', { settings: next }))
      setError(null)
    } catch (e) {
      setError(String(e))
      setSettings(await call<Settings>('get_settings'))
    }
  }, [])

  return { settings, update, error }
}
