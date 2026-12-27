import { beforeEach, describe, expect, it } from 'vitest'
import type { SafariTabState } from '../../../shared/host'
import {
  addressOf,
  appOf,
  back,
  HOMES,
  isWebApp,
  pageOf,
  receiveAccounts,
  receiveClosed,
  receiveLetGo,
  receiveOpened,
  receiveTab,
  resize,
  shownPage,
  useWebApps,
  WEB_APPS,
} from './webApps'

const page = (url: string, more: Partial<SafariTabState> = {}): SafariTabState => ({
  url,
  title: '',
  loading: false,
  back: false,
  forward: false,
  fullScreen: false,
  ...more,
})
const now = () => useWebApps.getState()

describe('the web apps', () => {
  beforeEach(() => useWebApps.setState({ pages: {}, addresses: {}, windows: {}, sizes: {}, signedIn: {}, signingIn: null }))

  it('are numbered as the host numbers them, from 1', () => {
    expect(WEB_APPS.map(pageOf)).toEqual([1, 2, 3, 4, 5])
    expect(isWebApp('kick')).toBe(true)
    expect(isWebApp('youtube')).toBe(false)
  })

  it('open at their start, and again where they were once their page has been let go', () => {
    expect(addressOf(now(), 'twitch', 1)).toBe(HOMES.twitch)
    receiveTab(1, page('https://www.twitch.tv/directory'))
    receiveLetGo(1)
    expect(now().pages[1]).toBeUndefined()
    expect(addressOf(now(), 'twitch', 1)).toBe('https://www.twitch.tv/directory')
  })

  it('show a window a page opened over it, and what was under it once it goes', () => {
    receiveOpened(77, 2)
    receiveTab(77, page('https://accounts.example/signin'))
    expect(shownPage(now(), 'kick')).toBe(77)
    expect(appOf(now(), 77)).toBe('kick')
    expect(shownPage(now(), 'twitch')).toBe(1)
    // One of a window of its own, too.
    receiveOpened(78, 77)
    expect(shownPage(now(), 'kick')).toBe(78)
    receiveClosed(78)
    expect(shownPage(now(), 'kick')).toBe(77)
    // Back, with nowhere to go back to in it: out of it.
    back('kick')
    expect(shownPage(now(), 'kick')).toBe(2)
    expect(now().addresses[77]).toBeUndefined()
  })

  it('take no page that is none of theirs', () => {
    receiveTab(99, page('https://example.com/'))
    receiveOpened(100, 99)
    expect(now().pages).toEqual({})
    expect(now().windows).toEqual({})
  })

  it('keep a size for each, a step at a time', () => {
    resize('vimeo', 1)
    resize('vimeo', 1)
    expect(now().sizes).toEqual({ vimeo: 130 })
    for (let i = 0; i < 20; i++) resize('vimeo', -1)
    expect(now().sizes.vimeo).toBe(70)
  })

  it('know who is signed in, of their own', () => {
    receiveAccounts({ twitch: true, facebook: false, somewhere: true }, 'kick')
    expect(now().signedIn).toEqual({ twitch: true, facebook: false })
    expect(now().signingIn).toBe('kick')
    receiveAccounts({}, null)
    expect(now().signingIn).toBe(null)
  })
})
