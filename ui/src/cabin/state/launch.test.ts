import { describe, expect, it } from 'vitest'
import { launchFor, transitionKind, windowAt } from './launch'
import type { Route } from './navigation'

const home: Route = { kind: 'home' }
const dashboard: Route = { kind: 'dashboard' }
const music: Route = { kind: 'app', app: 'music' }
const maps: Route = { kind: 'app', app: 'maps' }

describe('launchFor', () => {
  it('opens an app out of the icon that was clicked', () => {
    expect(launchFor(home, music, 'home')).toEqual({ app: 'music', origin: 'home', direction: 'open' })
    expect(launchFor(dashboard, music, 'sidebar')).toEqual({ app: 'music', origin: 'sidebar', direction: 'open' })
    expect(launchFor(maps, music, 'sidebar')).toEqual({ app: 'music', origin: 'sidebar', direction: 'open' })
  })

  it('closes an app into its Home icon, or its sidebar icon when going to the Dashboard', () => {
    expect(launchFor(music, home, null)).toEqual({ app: 'music', origin: 'home', direction: 'close' })
    expect(launchFor(music, dashboard, null)).toEqual({ app: 'music', origin: 'sidebar', direction: 'close' })
  })

  it('crossfades everything else', () => {
    expect(launchFor(home, dashboard, null)).toBeNull()
    expect(launchFor(dashboard, home, null)).toBeNull()
    // An app opened without a clicked icon (no origin) has nothing to grow out of.
    expect(launchFor(home, music, null)).toBeNull()
    expect(launchFor(music, music, 'sidebar')).toBeNull()
  })
})

describe('windowAt', () => {
  const window = { left: 10, top: 20, width: 1200, height: 700 }

  it('scales the window about its icon, to its size', () => {
    expect(windowAt(window, { x: 410, y: 220, width: 240 }, 1)).toEqual({ origin: '400.0px 200.0px', scale: 0.2 })
    // The screen drawn at another zoom: the origin is in its own px.
    expect(windowAt(window, { x: 410, y: 220, width: 240 }, 2).origin).toBe('200.0px 100.0px')
  })

  it('never makes a dot of it, and settles in with no icon to come from', () => {
    expect(windowAt(window, { x: 60, y: 300, width: 40 }, 1).scale).toBe(0.12)
    expect(windowAt(window, null, 1)).toEqual({ origin: '50% 50%', scale: 0.9 })
  })
})

describe('transitionKind', () => {
  it('opens and closes apps, and crossfades the rest', () => {
    expect(transitionKind({ app: 'music', origin: 'home', direction: 'open' })).toBe('open')
    expect(transitionKind({ app: 'music', origin: 'sidebar', direction: 'close' })).toBe('close')
    expect(transitionKind(null)).toBe('switch')
  })
})
