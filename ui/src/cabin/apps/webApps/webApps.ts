import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { isInHost, postToHost, type SafariCommand, type SafariDialog, type SafariTabState } from '../../../shared/host'
import type { AppId } from '../../state/apps'
import { keptStorage } from '../../state/keptStorage'
import { toStep } from '../../state/zoom'
import type { MusicPlayer } from '../musicWithGame'
import type { PageEngine } from '../safari/engine'

/**
 * Twitch, Kick, Vimeo, Instagram and Facebook: apps of their own, each its service's own pages filling it, in a browser of
 * theirs the host runs apart from Safari's (`truckplay_host::web_apps`). Each is numbered as the host numbers it: its place
 * here, from 1. A window one of its pages opens (a video, another account's sign-in) comes over it, and goes with Back.
 */
export const WEB_APPS = ['twitch', 'kick', 'vimeo', 'instagram', 'facebook'] as const satisfies readonly AppId[]

export type WebAppId = (typeof WEB_APPS)[number]

/** Where each app starts. */
export const HOMES: Record<WebAppId, string> = {
  twitch: 'https://www.twitch.tv/',
  kick: 'https://kick.com/',
  vimeo: 'https://vimeo.com/',
  instagram: 'https://www.instagram.com/',
  facebook: 'https://www.facebook.com/',
}

export function isWebApp(app: AppId): app is WebAppId {
  return (WEB_APPS as readonly AppId[]).includes(app)
}

/** The number of `app`'s own page. */
export const pageOf = (app: WebAppId): number => WEB_APPS.indexOf(app) + 1

/** Each app's sizes, percent. */
export const APP_SIZES = [70, 80, 90, 100, 115, 130, 150, 175, 200] as const

interface WebAppsState {
  /** Each app's page size, as the player set it (kept). */
  sizes: Partial<Record<WebAppId, number>>
  // Not kept:
  pages: Record<number, SafariTabState>
  pictures: Record<number, number>
  dialog: { tab: number; dialog: SafariDialog } | null
  /** Where each page is (to load it from again once the host has let it go). */
  addresses: Record<number, string>
  /** The windows each app's pages opened, the newest last: it shows. */
  windows: Partial<Record<WebAppId, number[]>>
  playing: boolean
  /** Which are signed in, as far as known, and the one whose sign-in is open on the PC. */
  signedIn: Partial<Record<WebAppId, boolean>>
  signingIn: WebAppId | null
}

export const useWebApps = create<WebAppsState>()(
  persist(
    (): WebAppsState => ({
      sizes: {},
      pages: {},
      pictures: {},
      dialog: null,
      addresses: {},
      windows: {},
      playing: false,
      signedIn: {},
      signingIn: null,
    }),
    {
      name: 'truckplay.webApps',
      version: 1,
      storage: keptStorage(),
      partialize: (state) => ({ sizes: state.sizes }),
      merge: (kept, current) => {
        const sizes = ((kept ?? {}) as Partial<WebAppsState>).sizes
        const known = WEB_APPS.filter((app) => typeof sizes?.[app] === 'number')
        return { ...current, sizes: Object.fromEntries(known.map((app) => [app, toStep(APP_SIZES, sizes?.[app])])) }
      },
    },
  ),
)

const IN_HOST = typeof window !== 'undefined' && isInHost()

function send(command: SafariCommand): void {
  if (IN_HOST) postToHost({ type: 'webApp', command: { action: 'page', command } })
}

export function signIn(app: WebAppId): void {
  if (IN_HOST) postToHost({ type: 'webApp', command: { action: 'signIn', app } })
}

export function signOut(app: WebAppId): void {
  if (IN_HOST) postToHost({ type: 'webApp', command: { action: 'signOut', app } })
}

/** The page of `app` on show: the last window its pages opened, else its own. */
export function shownPage(state: Pick<WebAppsState, 'windows'>, app: WebAppId): number {
  return state.windows[app]?.at(-1) ?? pageOf(app)
}

/** Where page `tab` is, to load it from. */
export function addressOf(state: Pick<WebAppsState, 'addresses'>, app: WebAppId, tab: number): string {
  return state.addresses[tab] ?? (tab === pageOf(app) ? HOMES[app] : '')
}

/** Back: in the page, or out of the window over it. */
export function back(app: WebAppId): void {
  const state = useWebApps.getState()
  const tab = shownPage(state, app)
  if (state.pages[tab]?.back) send({ action: 'back', tab })
  else if (tab !== pageOf(app)) {
    send({ action: 'close', tab })
    receiveClosed(tab)
  }
}

/** To the app's start, its windows closed. */
export function home(app: WebAppId): void {
  for (const tab of useWebApps.getState().windows[app] ?? []) {
    send({ action: 'close', tab })
    receiveClosed(tab)
  }
  const tab = pageOf(app)
  useWebApps.setState(({ addresses }) => ({ addresses: { ...addresses, [tab]: HOMES[app] } }))
  send({ action: 'open', tab, url: HOMES[app] })
}

export function reload(app: WebAppId): void {
  const state = useWebApps.getState()
  const tab = shownPage(state, app)
  const page = state.pages[tab]
  if (page?.failed) send({ action: 'open', tab, url: addressOf(state, app, tab) })
  else send({ action: page?.loading ? 'stop' : 'reload', tab })
}

/** The app's page a step smaller (`-1`) or larger (`1`). */
export function resize(app: WebAppId, step: 1 | -1): void {
  useWebApps.setState(({ sizes }) => {
    const at = APP_SIZES.findIndex((size) => size === toStep(APP_SIZES, sizes[app] ?? 100))
    return { sizes: { ...sizes, [app]: APP_SIZES[Math.min(APP_SIZES.length - 1, Math.max(0, at + step))] } }
  })
}

/** Whose page `tab` is: its own, or a window one of its pages opened. */
export function appOf(state: Pick<WebAppsState, 'windows'>, tab: number): WebAppId | null {
  return WEB_APPS.find((app) => pageOf(app) === tab || state.windows[app]?.includes(tab)) ?? null
}

/** The pages laid out as a tablet's: a little larger than on a PC, with room for a video beside its chat. */
const PAGE_ZOOM = 1.1

export const webAppsEngine: PageEngine = {
  send,
  use: (selector) => useWebApps(selector),
  pictureOf: (tab, version) => (version ? `https://westplay.app-pages/tab-${tab}.png?v=${version}` : null),
  useZoom: (url) =>
    useWebApps((state) => {
      const app = WEB_APPS.find((each) => sameSite(url, HOMES[each]))
      return ((app && state.sizes[app]) ?? 100) / 100
    }) * PAGE_ZOOM,
  answer: (accept, text) => {
    const { dialog } = useWebApps.getState()
    if (!dialog) return
    useWebApps.setState({ dialog: null })
    send({ action: 'answer', tab: dialog.tab, accept, ...(text !== undefined ? { text } : {}) })
  },
  useSite: (tab) =>
    useWebApps((state) => {
      try {
        return new URL(state.addresses[tab] ?? '').hostname.replace(/^www\./, '')
      } catch {
        return ''
      }
    }),
}

/** Whether `url` is a page of the site at `home`, a part of it (`clips.twitch.tv`) included. */
function sameSite(url: string, home: string): boolean {
  try {
    const site = new URL(home).hostname.replace(/^www\./, '')
    const host = new URL(url).hostname
    return host === site || host.endsWith(`.${site}`)
  } catch {
    return false
  }
}

// ---------- What the host says ----------

export function receiveTab(tab: number, page: SafariTabState): void {
  const state = useWebApps.getState()
  if (!appOf(state, tab)) {
    // A window let go of meanwhile.
    send({ action: 'close', tab })
    return
  }
  const kept = page.url && page.url !== 'about:blank' && !page.failed ? { [tab]: page.url } : {}
  useWebApps.setState({ pages: { ...state.pages, [tab]: page }, addresses: { ...state.addresses, ...kept } })
}

export function receiveOpened(tab: number, opener: number): void {
  const { windows } = useWebApps.getState()
  const app = appOf({ windows }, opener)
  if (!app) {
    send({ action: 'close', tab })
    return
  }
  if (!windows[app]?.includes(tab)) useWebApps.setState({ windows: { ...windows, [app]: [...(windows[app] ?? []), tab] } })
}

/** A window of an app's gone: back to what was under it. (An app's own page closing itself starts it again.) */
export function receiveClosed(tab: number): void {
  const own = WEB_APPS.find((app) => pageOf(app) === tab)
  if (own) {
    home(own)
    return
  }
  useWebApps.setState((state) => {
    const { [tab]: _page, ...pages } = state.pages
    const { [tab]: _address, ...addresses } = state.addresses
    const windows = Object.fromEntries(
      Object.entries(state.windows).map(([app, open]) => [app, open.filter((each) => each !== tab)]),
    )
    return { pages, addresses, windows }
  })
}

/** A page let go: an app's own is loaded again as it's shown; a window over it can't be (what opened it is gone). */
export function receiveLetGo(tab: number): void {
  if (tab > WEB_APPS.length) {
    receiveClosed(tab)
    return
  }
  useWebApps.setState((state) => {
    const { [tab]: _, ...pages } = state.pages
    return { pages }
  })
}

export function receiveDialog(tab: number, dialog: SafariDialog): void {
  useWebApps.setState({ dialog: { tab, dialog } })
}

export function receivePicture(tab: number, version: number): void {
  useWebApps.setState((state) => ({ pictures: { ...state.pictures, [tab]: version } }))
}

export function receivePlaying(playing: boolean): void {
  useWebApps.setState({ playing })
}

export function receiveAccounts(signedIn: Partial<Record<string, boolean>>, signingIn: string | null): void {
  useWebApps.setState({
    signedIn: Object.fromEntries(WEB_APPS.filter((app) => app in signedIn).map((app) => [app, signedIn[app]])),
    signingIn: WEB_APPS.find((app) => app === signingIn) ?? null,
  })
}

// ---------- Their sound ----------

let chosen = 1

/** The web apps as one of the cab's players, as Safari is (safari/pauseWithGame.ts): paused with the game and for another. */
export const webAppsPlayer: MusicPlayer = {
  name: 'webApps',
  playingHere: () => useWebApps.getState().playing,
  pauseHere: () => send({ action: 'pause' }),
  resumeHere: () => send({ action: 'resume' }),
  volume: () => chosen,
  sendVolume: (share) => send({ action: 'level', level: share }),
  setVolume: (share) => {
    chosen = Math.min(1, Math.max(0, share))
    send({ action: 'level', level: chosen })
  },
  skip: () => {},
  subscribe: (changed) => useWebApps.subscribe((state, before) => changed(state.playing && !before.playing)),
}
