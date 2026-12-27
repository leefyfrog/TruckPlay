import { createContext, useContext } from 'react'
import type { SafariCommand, SafariDialog, SafariTabState } from '../../../shared/host'
import { siteOf } from './address'
import { answer, pictureOf, send, useSafari, zoomOf } from './safari'

/** What's known of a browser's pages, whoever's they are. */
export interface PagesState {
  /** Each live tab's page, as the host said it last. */
  pages: Record<number, SafariTabState>
  /** Each tab's picture's version, as the host wrote it. */
  pictures: Record<number, number>
  /** A page's dialog waiting for the player. */
  dialog: { tab: number; dialog: SafariDialog } | null
}

/**
 * The browser a page (WebPage.tsx) and what's drawn for it (its keyboard, its lists, its dialogs) belong to: Safari's, or the
 * web apps' own (apps/webApps/webApps.ts). The host runs each by itself.
 */
export interface PageEngine {
  send(command: SafariCommand): void
  use<T>(selector: (state: PagesState) => T): T
  pictureOf(tab: number, version: number | undefined): string | null
  /** The size of `url`'s page, on top of the cab's (1: as large as the cab's own words). */
  useZoom(url: string): number
  answer(accept: boolean, text?: string): void
  /** Whose dialog it is: its page's site. */
  useSite(tab: number): string
}

/** A web page's text as large as the cab's own (a page's body text is 16 px, the cab's 21). */
const PAGE_ZOOM = 1.3

export const safariEngine: PageEngine = {
  send,
  use: (selector) => useSafari(selector),
  pictureOf,
  useZoom: (url) => useSafari((state) => (zoomOf(state, url) * state.pageSize) / 100) * PAGE_ZOOM,
  answer,
  useSite: (tab) => siteOf(useSafari((state) => state.tabs).find((each) => each.id === tab)?.url ?? ''),
}

export const PageEngineContext = createContext<PageEngine>(safariEngine)

export function usePageEngine(): PageEngine {
  return useContext(PageEngineContext)
}
