import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import {
  CABIN_FILES,
  type Customizations,
  fileUrl,
  type IconSet,
  type IconStyle,
  NO_CUSTOMIZATIONS,
} from '../../shared/customize'
import { type AppIconRole, appIcon } from '../../shared/icons'
import { BUILT_IN_WALLPAPERS, customWallpaper, type Wallpaper } from '../wallpapers'
import { animateAppearance } from './launch'

/**
 * The player's own wallpapers and icon sets (the companion's Customize), and the icon set chosen: from the
 * host (`customize`, `settings`), or in the companion's demo from the companion itself (demo.ts), whose files
 * are at its own address.
 */
interface Looks {
  custom: Customizations
  iconSet: string | null
  iconStyle: IconStyle
  /** Where the files are. */
  base: string
  /** How many times the player's own icons have been asked for again: a file asked for before the host had its folder
   * ready failed for good otherwise (the browser keeps it as failed), and its app showed no icon until a restart. */
  again: number
}

export const useLooks = create<Looks>()(() => ({
  custom: NO_CUSTOMIZATIONS,
  iconSet: null,
  iconStyle: 'auto',
  base: CABIN_FILES,
  again: 0,
}))

export function isIconStyle(style: unknown): style is IconStyle {
  return style === 'auto' || style === 'light' || style === 'dark'
}

const ROLES: AppIconRole[] = [
  'maps',
  'music',
  'spotify',
  'podcasts',
  'messages',
  'phone',
  'calendar',
  'settings',
  'weather',
  'youtube',
  'youtubeMusic',
  'player',
  'radio',
  'truck',
  'clock',
  'games',
  'tools',
  'twitch',
  'kick',
  'vimeo',
  'instagram',
  'facebook',
  'safari',
]

/** The address of one of the player's icon files, asked for anew each time it's asked for again (`Looks.again`). */
export function iconUrl(state: Pick<Looks, 'base' | 'again'>, set: IconSet, path: string): string {
  return `${fileUrl(state.base, path)}?v=${set.written ?? 0}.${state.again}`
}

/** The address of a web app's own icon, as its service gives it (the host gets it: `truckplay_host::app_icons`); `null`
 * while it isn't there. The same in both looks. */
export function serviceIcon(state: Pick<Looks, 'base' | 'again' | 'custom'>, role: AppIconRole): string | null {
  const written = state.custom.appIcons?.[role]
  return written ? `${fileUrl(state.base, `apps/${role}.png`)}?v=${written}.${state.again}` : null
}

/** Every icon file an icon set (`null`: TruckPlay's own) can show, in both looks. */
function iconFiles(state: Looks, set: string | null): string[] {
  const chosen = state.custom.iconSets.find((iconSet) => iconSet.name === set)
  return ROLES.flatMap((role) =>
    (['light', 'dark'] as const).map((look) => {
      const path = chosen?.icons[role]?.[look]
      return chosen && path ? iconUrl(state, chosen, path) : (serviceIcon(state, role) ?? appIcon(role, look))
    }),
  )
}

/** Icons loaded and decoded, kept so they stay ready: a change of look shows them at once, inside its crossfade,
 * rather than popping in after it. */
const ready = new Map<string, Promise<boolean>>()

/** Loads `files`; whether every one came. */
function prepare(files: string[]): Promise<boolean> {
  return Promise.all(
    files.map((file) => {
      let made = ready.get(file)
      if (!made) {
        const image = new Image()
        image.src = file
        made = image.decode().then(
          () => true,
          // Loaded, though it can't be decoded ahead (some SVGs): it shows all the same.
          () => image.naturalWidth > 0,
        )
        ready.set(file, made)
      }
      return made
    }),
  ).then((came) => came.every(Boolean))
}

/** For the shell: the icons on show, ready in both looks, so the screen's Light/Dark crossfade takes them along. */
export function usePreparedIcons(): void {
  const files = useLooks((state) => iconFiles(state, state.iconSet).join('\n'))
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let current = true
    void prepare(files.split('\n')).then((all) => {
      const { again } = useLooks.getState()
      if (current && !all && again < AGAIN_MOST) {
        timer = setTimeout(() => useLooks.setState({ again: again + 1 }), AGAIN_AFTER_MS * 2 ** again)
      }
    })
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [files])
}

/** Icons that didn't come are asked for again after this long, then twice as long each time, at most so many times. */
const AGAIN_AFTER_MS = 1000
const AGAIN_MOST = 5

/** How long a change of icons waits for its new ones to be ready, before it shows them anyway. */
const READY_WAIT_MS = 800

/**
 * Changes the icon set or the icons' look as the screen changes its appearance: one crossfade of the whole
 * screen (launch.ts), once the new icons are ready.
 */
export function setIcons(change: Partial<Pick<Looks, 'iconSet' | 'iconStyle'>>): void {
  const now = useLooks.getState()
  const set = change.iconSet === undefined ? now.iconSet : change.iconSet
  const style = change.iconStyle ?? now.iconStyle
  const call = ++latest
  // The first, as the page loads: what it is, no crossfade.
  if (!settled) {
    settled = true
    useLooks.setState({ iconSet: set, iconStyle: style })
    return
  }
  if (set === now.iconSet && style === now.iconStyle) return
  const wait = new Promise((resolve) => setTimeout(resolve, READY_WAIT_MS))
  void Promise.race([prepare(iconFiles(now, set)), wait]).then(() => {
    // A newer change came meanwhile: it's the one shown.
    if (call === latest) animateAppearance(() => useLooks.setState({ iconSet: set, iconStyle: style }))
  })
}

/** The icons have been set once (the page's first settings). */
let settled = false
/** The latest change of icons asked for. */
let latest = 0

/** Every wallpaper there is to choose: TruckPlay's own, then the player's. */
export function useWallpapers(): Wallpaper[] {
  const custom = useLooks((state) => state.custom.wallpapers)
  const base = useLooks((state) => state.base)
  return useMemo(() => [...BUILT_IN_WALLPAPERS, ...custom.map((w) => customWallpaper(w, base))], [custom, base])
}
