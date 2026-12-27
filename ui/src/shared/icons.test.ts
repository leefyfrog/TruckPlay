import { describe, expect, it } from 'vitest'
import { type AppIconRole, appIcon } from './icons'

// The icon files there are (public/icons/truckplay), as Vite sees them.
const FILES = Object.keys(import.meta.glob('../../public/icons/truckplay/*.svg')).map((path) =>
  path.replace('../../public', ''),
)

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
  'safari',
  'twitch',
  'kick',
  'vimeo',
  'instagram',
  'facebook',
]

describe('appIcon', () => {
  it('gives every role TruckPlay’s icon in the look asked for, and each file is there', () => {
    for (const role of ROLES) {
      for (const look of ['light', 'dark'] as const) {
        expect(FILES).toContain(appIcon(role, look))
      }
    }
    expect(appIcon('youtubeMusic', 'dark')).toBe('/icons/truckplay/youtube-music.dark.svg')
  })
})
