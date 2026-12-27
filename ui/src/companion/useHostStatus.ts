import { call, on } from './bridge'
import type { WebAppId } from '../cabin/apps/webApps/webApps'
import type { GameGraphics, GameKind } from './setup'
import { useEffect, useState } from 'react'
import { followRound } from './mapRound'

/** Emitted by the Tauri backend about once per second (mirrors `truckplay_host::Status`). */
export interface HostStatus {
  webviewVersion: string
  adapter: string | null
  /** The graphics card TruckPlay's screen is drawn on, and the game's (`null` until the game runs). */
  cabAdapter: string | null
  /** Its id among `adapters` (two the same have one name). */
  cabAdapterId?: string | null
  gameAdapter: string | null
  /** The PC's graphics cards, the high-performance ones first (mirrors `truckplay_host::graphics::Adapter`). */
  adapters: Adapter[]
  framesPerSecond: number
  droppedTotal: number
  gameConnected: boolean
  /** Which game is connected (`null`: none). */
  game: GameKind | null
  screenDrawing: boolean
  /** TruckPlay's instrument cluster is being drawn in the truck. */
  clusterDrawing: boolean
  /** The game's own frames a second while driving, at each level of its graphics driven at (a minute or more). */
  gameFps?: { level: GameGraphics; fps: number }[]
  /** Whether the truck the player is in is one TruckPlay shows in, as the plugin last saw (`null`: not known yet). */
  truckSupported: boolean | null
  /** The coach the player drives: how many speakers its passengers' set plays through (`null`: a truck, no game,
   * or the coach's parts not read yet). */
  coachSpeakers: number | null
  /** Whether the game runs as administrator: TruckPlay can't read its route, guidance or weather then. */
  gameElevated: boolean
  /** The game draws with OpenGL or DirectX 12, not the DirectX 11 its screen needs. */
  wrongRenderer?: boolean
  /** Whether TruckPlay is open on the truck's screen (otherwise the truck's original screen shows), as the
   * cabin page last said; `null` until it has. */
  truckplayOpen: boolean | null
  /** Whether YouTube is signed in (`null`: not known yet: YouTube hasn't run), and whether Google's sign-in
   * window is open. Nothing else of the account. */
  youtubeSignedIn: boolean | null
  youtubeSigningIn: boolean
  /** The same of Spotify: signed in or not (`null`: not known yet), and its sign-in window open. */
  spotifySignedIn: boolean | null
  spotifySigningIn: boolean
  /** The same of Apple Music: signed in or not (`null`: not known yet), and Apple's sign-in window open. */
  appleMusicSignedIn: boolean | null
  appleMusicSigningIn: boolean
  /** The web apps' (Twitch, Kick, Vimeo, Instagram, Facebook): which are signed in, as far as known, and which one's
   * sign-in is open. */
  webApps?: { signedIn: Partial<Record<WebAppId, boolean>>; signingIn: WebAppId | null }
  /** The map of the profile played (mirrors `truckplay_host::maps::MapStatus`). */
  map: MapStatus
  /** The map the cab shows: its folder in TruckPlay's maps, and when it was built (seconds since 1970;
   * `null`: none yet). */
  mapFolder: string | null
  mapBuilt: number | null
  /** Every profile's map (mirrors `truckplay_host::maps::ProfileMap`): TruckPlay makes one for each, one by
   * one, the profile played first. */
  profileMaps: ProfileMap[]
  error: string | null
}

export interface Adapter {
  /** What the player's choice is kept as (`Settings.graphics.gpu`). */
  id: string
  name: string
}

export interface ProfileMap {
  /** Its game. */
  game: GameKind
  /** The profile's folder, as the setup's check of the game names it (`ProfileCheck.dir`). */
  dir: string
  /** Its map's folder, by name: profiles sharing a map share it (what `prepareMapsAgain` asks by). */
  folder: string
  status: MapStatus
  /** The map it plays (`europe`, or a standalone map mod's), the mods that change it as the game names them, and
   * how many of those can't be read: as the host worked them out from the profile now (setup's check of the game
   * may be older: a mod turned off since). */
  map?: string
  mapMods?: string[]
  unreadable?: number
  /** The map mods left out of its map, as the Mod Manager names them: their files couldn't be read (a damaged
   * or protected archive), so the map was made from the rest. */
  leftOut?: string[]
  /** TruckersMP's map (`dir`: TruckersMP's installation), one for every profile: not a profile's. */
  truckersmp?: boolean
  /** TruckersMP's ProMods servers' map, beside its other servers'. */
  promods?: boolean
}

/** What a map being built is doing (mirrors `truckplay_host::maps::MapStage`). */
export type MapStage = 'reading' | 'drawing' | 'tiles' | 'saving'

export type MapStatus =
  | { state: 'unknown' }
  /** TruckPlay isn't set up in a game yet. */
  | { state: 'noGame' }
  | { state: 'ready' }
  /** How far, 0 to 1. */
  | { state: 'building'; done: number; stage: MapStage }
  /** To build once the game is closed; `stopped`: its preparation was under way when the game started, and was
   * stopped. */
  | { state: 'waitingForGame'; stopped?: boolean }
  /** To build once the PC has `needed` bytes of memory free (it has `free` now). */
  | { state: 'waitingForMemory'; needed: number; free: number }
  /** Road to Heavy: no map for it. */
  | { state: 'notAllowed' }
  | { state: 'failed'; error: string }
  /** Another profile's map, to make after the maps before it. */
  | { state: 'queued' }

/** Latest host status, or `null` until the first update arrives. */
export function useHostStatus(): HostStatus | null {
  const [status, setStatus] = useState<HostStatus | null>(null)
  useEffect(() => {
    return on<HostStatus>('host-status', (next) => {
      followRound(next)
      setStatus(next)
    })
  }, [])
  return status
}

/** Opens Google's sign-in for YouTube in a window on the desktop. */
export function youtubeSignIn(): Promise<void> {
  return call('youtube_sign_in')
}

/** Signs YouTube out. */
export function youtubeSignOut(): Promise<void> {
  return call('youtube_sign_out')
}

/** Runs YouTube (hidden), so the status says whether it's signed in. */
export function youtubeCheck(): Promise<void> {
  return call('youtube_check')
}

/** Opens Spotify's sign-in in a window on the desktop. */
export function spotifySignIn(): Promise<void> {
  return call('spotify_sign_in')
}

/** Signs Spotify out. */
export function spotifySignOut(): Promise<void> {
  return call('spotify_sign_out')
}

/** Runs Spotify's web player (hidden), so the status says whether it's signed in. */
export function spotifyCheck(): Promise<void> {
  return call('spotify_check')
}

/** Opens Apple's sign-in for Apple Music in a window on the desktop. */
export function appleMusicSignIn(): Promise<void> {
  return call('apple_music_sign_in')
}

/** Signs Apple Music out. */
export function appleMusicSignOut(): Promise<void> {
  return call('apple_music_sign_out')
}

/** Opens a web app's sign-in in a window on the desktop. */
export function webAppSignIn(app: WebAppId): Promise<void> {
  return call('web_app_sign_in', { app })
}

/** Signs a web app out. */
export function webAppSignOut(app: WebAppId): Promise<void> {
  return call('web_app_sign_out', { app })
}

/** Opens the support page (Kreosus) in the player's browser. */
export function openSupportPage(): Promise<void> {
  return call('open_support_page')
}

/** TruckPlay's pages elsewhere, at the foot of the list. */
export type Social = 'patreon'

/** Opens one of TruckPlay's pages elsewhere in the player's browser (the app holds their addresses). */
export function openSocial(site: Social): Promise<void> {
  return call('open_social', { site })
}

/** Where this run's app.log is: Documents\TruckPlay\logs, or TruckPlay's own folder where Documents refused it. */
export function appLogPlace(): Promise<string | null> {
  return call('app_log_place')
}

/** Saves `about` and both logs as one file on the desktop, and shows it there. */
export function saveReport(about: string): Promise<string> {
  return call('save_report', { about })
}

/** Runs Apple Music's web player (hidden), so the status says whether it's signed in. */
export function appleMusicCheck(): Promise<void> {
  return call('apple_music_check')
}

/** Opens or closes TruckPlay on the truck's screen (the status then reports it, once the cabin has). */
export function setTruckplayOpen(open: boolean): Promise<void> {
  return call('set_truckplay_open', { open })
}
