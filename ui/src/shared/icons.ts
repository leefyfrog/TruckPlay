/**
 * App icons by role. The UI only ever asks for a role (and a look, light or dark), so replacing the icon set
 * means changing this file.
 *
 * TruckPlay's own icons (public/icons/truckplay), each in a light and a dark look: drawn in the logo's style, and
 * for the music services their companies' own marks, from their official files (on their own background in the
 * light look, on TruckPlay's dark card in the dark look).
 */
export type AppIconRole =
  | 'maps'
  | 'music'
  | 'spotify'
  | 'podcasts'
  | 'messages'
  | 'phone'
  | 'calendar'
  | 'settings'
  | 'weather'
  | 'youtube'
  | 'youtubeMusic'
  | 'player'
  | 'radio'
  | 'truck'
  | 'clock'
  | 'games'
  | 'tools'
  | 'twitch'
  | 'kick'
  | 'vimeo'
  | 'instagram'
  | 'facebook'
  | 'safari'

/** Each role's files' name. */
const FILES: Record<AppIconRole, string> = {
  maps: 'maps',
  music: 'music',
  spotify: 'spotify',
  podcasts: 'podcasts',
  messages: 'messages',
  phone: 'phone',
  calendar: 'calendar',
  settings: 'settings',
  weather: 'weather',
  youtube: 'youtube',
  youtubeMusic: 'youtube-music',
  player: 'player',
  radio: 'radio',
  truck: 'truck',
  clock: 'clock',
  games: 'games',
  tools: 'tools',
  twitch: 'twitch',
  kick: 'kick',
  vimeo: 'vimeo',
  instagram: 'instagram',
  facebook: 'facebook',
  safari: 'safari',
}

/** TruckPlay's own icon for `role`, for a light or a dark screen. */
export function appIcon(role: AppIconRole, look: 'light' | 'dark' = 'light'): string {
  return `/icons/truckplay/${FILES[role]}.${look}.svg`
}
