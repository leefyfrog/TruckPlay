import type { AppIconRole } from './icons'

/**
 * The player's own wallpapers and icon sets (the companion's Customize), as the app lists them
 * (`truckplay_host::customize`). Their files' paths are relative to TruckPlay's `customize` folder, served to
 * the cabin page at `https://westplay.customize/` and to the companion at its own address.
 */
export interface Customizations {
  wallpapers: CustomWallpaper[]
  iconSets: IconSet[]
  /** The web apps' own icons there (`apps/<app>.png`), as their services give them, and when each was written. */
  appIcons?: Partial<Record<string, number>>
}

export interface CustomWallpaper {
  /** `custom:` and its file's name (a pair's: the name before `.dark`/`.light`). */
  id: string
  name: string
  dark: string | null
  light: string | null
}

export interface IconSet {
  name: string
  /** The icons it has, by role, for a light screen and a dark one (the same file for both when it's one
   * icon); a role (or a look) it leaves out keeps TruckPlay's own icon. */
  icons: Partial<Record<AppIconRole, { light: string | null; dark: string | null }>>
  /** When its files were last written: a set added again has the same files' names, asked for anew by it. */
  written?: number
}

/** Which of an icon's looks shows: as the screen is (`auto`), or always one. */
export type IconStyle = 'auto' | 'light' | 'dark'

export const NO_CUSTOMIZATIONS: Customizations = { wallpapers: [], iconSets: [] }

/** Where the cabin page finds the player's files (the host maps the folder there). */
export const CABIN_FILES = 'https://westplay.customize/'
/** Where the companion finds them (the app's `truckplay-customize` scheme, as WebView2 addresses it). */
export const COMPANION_FILES = 'http://truckplay-customize.localhost/'

/** A file's address at `base`: each part of its path encoded (names have spaces, brackets, any letters). */
export function fileUrl(base: string, path: string): string {
  return base + path.split('/').map(encodeURIComponent).join('/')
}
