import { useCallback, useEffect, useRef, useState } from 'react'
import { call } from './bridge'
import { GAME_NAMES, GAME_SHORT_NAMES, type GameKind } from './setup'
import type { HostStatus } from './useHostStatus'

/** What's installed and what isn't, as the app looked. Mirrors the app's `setup::InstallCheck`. */
export interface InstallCheck {
  /** TruckPlay's own files that aren't beside it, by name. */
  missingFiles: string[]
  /** Each game it's set up in. */
  games: {
    kind: GameKind
    dir: string
    /** Its plugin there: `different` is another build's. */
    plugin: 'missing' | 'current' | 'different'
    /** The truck screens it draws on (its mod): `old`, not as the game has them now. */
    screens: 'missing' | 'current' | 'old'
    /** Another CarPlay app that takes the same screens. */
    otherApp: boolean
    /** The game's own list of internet stations is there. */
    radio: boolean
  }[]
  /** For the voice assistant: Windows' English speech recognition, and a microphone. */
  speech: boolean
  microphone: boolean
}

/** One line of the checklist. `bad`: TruckPlay won't work right, warned of; `warn`: one feature won't; `wait`: it can't
 * be told yet, or it's on its way. */
export interface Item {
  id: string
  title: string
  state: 'ok' | 'bad' | 'warn' | 'wait'
  detail: string
  /** Reinstalling into the games puts it right. */
  reinstall?: boolean
}

/** How long a game may run before it should have TruckPlay's plugin going, ms (it asks about it as it starts). */
export const CONNECTS_WITHIN = 90_000

/** The checklist, from the last look, the engine's word and the game (`runningFor`: how long, ms; `null`: closed). */
export function checklist(
  check: InstallCheck,
  status: Pick<HostStatus, 'gameConnected' | 'gameElevated' | 'wrongRenderer' | 'map' | 'error'> | null,
  runningFor: number | null,
): Item[] {
  const items: Item[] = []
  const add = (id: string, title: string, state: Item['state'], detail: string, reinstall = false) =>
    items.push({ id, title, state, detail, ...(reinstall ? { reinstall } : {}) })

  if (check.missingFiles.length > 0) {
    add('files', 'TruckPlay’s files', 'bad', `Missing: ${check.missingFiles.join(', ')}. Unzip the whole folder again.`)
  } else add('files', 'TruckPlay’s files', 'ok', 'All here')

  if (check.games.length === 0) {
    add('game', 'Your game', 'bad', 'TruckPlay isn’t installed in a game yet. Install it below.')
  }
  for (const game of check.games) {
    const name = GAME_SHORT_NAMES[game.kind]
    const plugin = {
      current: 'Installed, and it matches this TruckPlay',
      different: 'From another version of TruckPlay. Reinstall it.',
      missing: 'Not in the game. Reinstall it.',
    }[game.plugin]
    add(`${game.kind}-plugin`, `Plugin in ${name}`, game.plugin === 'current' ? 'ok' : 'bad', plugin, game.plugin !== 'current')
    const screens = {
      current: 'Installed',
      old: 'The game changed since they were made. Reinstall them.',
      missing: 'Not installed. Reinstall them.',
    }[game.screens]
    add(`${game.kind}-screens`, `Truck screens in ${name}`, game.screens === 'current' ? 'ok' : 'bad', screens, game.screens !== 'current')
    if (game.otherApp) {
      add(`${game.kind}-other`, `Another CarPlay app in ${name}`, 'bad', `YMN One uses the same truck screens. Remove it from ${GAME_NAMES[game.kind]}.`)
    }
  }

  if (status?.error) add('engine', 'TruckPlay’s engine', 'bad', status.error)
  if (check.games.length > 0) {
    if (status?.gameConnected) {
      if (status.gameElevated) {
        add('link', 'Connected to the game', 'bad', 'The game runs as administrator, so TruckPlay can’t read its route. Start it normally.')
      } else add('link', 'Connected to the game', 'ok', 'Connected now')
    } else if (status?.wrongRenderer) {
      add('link', 'Connected to the game', 'bad', 'TruckPlay can’t see the game’s picture. In Steam, put -rdevice dx11 in the game’s Launch Options and start it again.')
    } else if (runningFor === null) add('link', 'Connected to the game', 'wait', 'Start the game to check this')
    else if (runningFor < CONNECTS_WITHIN) add('link', 'Connected to the game', 'wait', 'The game is starting')
    else {
      add('link', 'Connected to the game', 'bad', 'The game is running without TruckPlay. Restart it, and press OK when it asks about advanced SDK features.')
    }
    add('map', 'Map', ...mapState(status?.map))
  }

  add('speech', 'Voice assistant: speech', check.speech ? 'ok' : 'warn', check.speech ? 'English speech recognition is installed' : 'Add English, with Speech, in Windows’ language settings.')
  add('microphone', 'Voice assistant: microphone', check.microphone ? 'ok' : 'warn', check.microphone ? 'Found' : 'No microphone found. Plug one in, or allow it in Windows’ privacy settings.')
  if (check.games.length > 0) {
    const without = check.games.filter((game) => !game.radio).map((game) => GAME_SHORT_NAMES[game.kind])
    add('radio', 'Radio: the game’s stations', without.length > 0 ? 'warn' : 'ok', without.length > 0 ? `Open the radio in ${without.join(' and ')} once and update its station list. Search works without it.` : 'Found')
  }
  return items
}

function mapState(map: HostStatus['map'] | undefined): [Item['state'], string] {
  switch (map?.state) {
    case 'ready':
      return ['ok', 'Ready']
    case 'building':
    case 'queued':
      return ['wait', 'Being prepared']
    case 'waitingForGame':
      return ['wait', 'Close the game so TruckPlay can prepare it']
    case 'waitingForMemory':
      return ['warn', 'Waiting for free memory. Close some programs.']
    case 'failed':
      return ['warn', `Couldn’t be prepared: ${map.error}`]
    case 'notAllowed':
      return ['warn', 'TruckPlay has no map for this map mod']
    default:
      return ['wait', 'Looking']
  }
}

export interface Checked {
  /** `null` until it's been looked at. */
  items: Item[] | null
  looking: boolean
  /** The look failed. */
  error: string | null
  again(): void
}

/** The checklist, looked at as the companion opens, as the game starts or closes, and when asked (`again`). */
export function useInstallCheck(status: HostStatus | null, running: boolean | null): Checked {
  const [check, setCheck] = useState<InstallCheck | null>(null)
  const [looking, setLooking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)
  const again = useCallback(() => {
    const id = ++latest.current
    setLooking(true)
    setError(null)
    call<InstallCheck>('check_install')
      .then(
        (found) => id === latest.current && setCheck(found),
        (e: unknown) => id === latest.current && setError(String(e)),
      )
      .finally(() => id === latest.current && setLooking(false))
  }, [])
  useEffect(() => {
    if (running !== null) again()
  }, [running, again])

  // How long the game has run, as far as seen from here; looked at again once it should have connected.
  const since = useRef<number | null>(null)
  const [, tick] = useState(0)
  if (running !== true) since.current = null
  else since.current ??= performance.now()
  useEffect(() => {
    if (running !== true) return
    const timer = window.setTimeout(() => tick((n) => n + 1), CONNECTS_WITHIN + 500)
    return () => window.clearTimeout(timer)
  }, [running])
  const runningFor = since.current === null ? null : performance.now() - since.current
  return { items: check && checklist(check, status, runningFor), looking, error, again }
}
