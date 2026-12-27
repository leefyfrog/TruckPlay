import { useEffect, useState } from 'react'
import { call } from '../bridge'
import { GAME_KINDS, GAME_NAMES, type GameGraphics, gameGraphics, setGameGraphics } from '../setup'
import { type HostStatus, setTruckplayOpen } from '../useHostStatus'
import { Group, Note, Panel, Row, Slider, Status, Switch, Tick } from '../room/parts'
import { banner, useGameRunning } from '../room/room'
import { GLOW, useScreenAt } from '../room/screen'
import { type PageProps, screenState } from './page'
import { CURSOR_SIZES, toStep, ZOOMS } from '../../cabin/state/zoom'
import { ClusterPreview, ClusterThemes } from '../../shared/ClusterPreview'
import { CLUSTER_THEMES, CLUSTER_VIEW_NAMES, CLUSTER_VIEWS, type ClusterView, type Units } from '../../shared/host'
import type { CoachSpeakers } from '../useSettings'
import { LEVELS, levelOf } from '../../shared/performance'

/**
 * The truck's screen: where TruckPlay is now (its headline), TruckPlay on it or the truck's own, and the
 * connection from TruckPlay to the game to the screen. On the room's screen, Home, and TruckPlay saying the
 * same in a banner.
 */
export function ScreenPage({ status, settings, setup, cw }: PageProps) {
  const w = cw.screen
  const state = screenState(status)
  // Known once the cabin page has said (it owns the state): the switch waits for it.
  const open = status?.truckplayOpen ?? null
  useScreenAt(
    state === 'original' ? 'dashboard' : 'home',
    GLOW.home,
    state === 'live'
      ? banner(w.banners.live)
      : state === 'original'
        ? banner(w.banners.original)
        : state === 'unsupported'
          ? banner(w.banners.unsupported)
          : state === 'notInCab'
            ? banner(w.banners.notInCab)
            : state === 'noGame'
              ? banner(w.banners.noGame, true)
              : null,
  )
  const fps = status?.framesPerSecond ?? 0
  // The game connected; else the games set up (else both).
  const kinds = status?.game ? [status.game] : setup.games.length ? setup.games.map((game) => game.kind) : GAME_KINDS
  const gameName = kinds.map((kind) => GAME_NAMES[kind]).join(' · ')
  return (
    <Panel place="page" title={w.titles[state]} sub={w.subs[state]}>
      <Group place={4}>
        <Row
          title={w.show}
          detail={w.showDetail}
          accessory={
            <Switch
              on={open ?? false}
              disabled={open === null || !status?.screenDrawing}
              label={w.show}
              change={(on) => {
                setTruckplayOpen(on).catch((error: unknown) => console.error('TruckPlay could not be switched', error))
              }}
            />
          }
        />
      </Group>
      <Group title={w.connection} place={5}>
        <Row
          title={w.engine}
          value={status?.error ? cw.values.failed : status ? w.engineRunning : w.engineStarting}
          accessory={<Status tone={status?.error ? 'bad' : status ? 'good' : 'busy'} />}
        />
        <Row
          title={gameName}
          value={status?.gameConnected ? w.gameConnected : w.gameNotRunning}
          accessory={<Status tone={status?.gameConnected ? 'good' : 'idle'} />}
        />
        <Row
          title={w.truckScreen}
          value={
            state === 'unsupported'
              ? w.screenUnsupported
              : status?.screenDrawing
                ? w.screenLive.replace('{fps}', String(fps))
                : w.screenNotInView
          }
          accessory={
            <Status
              tone={
                state === 'unsupported'
                  ? 'idle'
                  : status?.screenDrawing
                    ? 'good'
                    : status?.gameConnected
                      ? 'busy'
                      : 'idle'
              }
            />
          }
        />
      </Group>
      {status?.gameElevated && (
        <Note tone="bad">
          <b>{w.elevated.title}</b> {w.elevated.text}
        </Note>
      )}
      <GameGraphicsLevels fps={status?.gameFps ?? []} />
      {settings.settings && (
        <Group title="TruckPlay performance" place={6}>
          {LEVELS.map(({ name, detail, ...level }, i) => (
            <Row
              key={name}
              title={name}
              detail={detail}
              accessory={levelOf(settings.settings!.graphics) === i ? <Tick key={name} /> : undefined}
              onClick={() => {
                const now = settings.settings
                if (now) void settings.update({ ...now, graphics: { ...now.graphics, ...level } })
              }}
            />
          ))}
        </Group>
      )}
      {settings.settings && (
        <Group title="TruckPlay performance, one by one" place={6}>
          <Row
            title="Light mode"
            detail="Uses less of your graphics card, processor and memory. Flat glass, a simpler map, and simpler speaker sound."
            accessory={
              <Switch
                on={settings.settings.graphics.light}
                label="Light mode"
                change={(light) => {
                  const now = settings.settings
                  if (now) void settings.update({ ...now, graphics: { ...now.graphics, light } })
                }}
              />
            }
          />
          <Row
            title="Stop when the game isn’t in front"
            detail="In another window, the truck’s screen and gauges go to 0 pictures a second. Music plays on, and they’re back as soon as you are."
            accessory={
              <Switch
                on={settings.settings.options.focus}
                label="Stop when the game isn’t in front"
                change={(focus) => {
                  const now = settings.settings
                  if (now) void settings.update({ ...now, options: { ...now.options, focus } })
                }}
              />
            }
          />
          <Row
            title="Rest when nothing happens"
            detail="After 5 seconds the truck’s screen drops to 2 pictures a second. Your key, or anything new on it, wakes it at once."
            accessory={
              <Switch
                on={settings.settings.options.rest}
                label="Rest when nothing happens"
                change={(rest) => {
                  const now = settings.settings
                  if (now) void settings.update({ ...now, options: { ...now.options, rest } })
                }}
              />
            }
          />
        </Group>
      )}
      <InstrumentCluster settings={settings} drawing={status?.clusterDrawing === true} />
      <UnitsChoice settings={settings} />
      <Sizes settings={settings} />
      <Options settings={settings} />
      <GpuChooser status={status} settings={settings} cw={cw} />
      <CoachChooser status={status} settings={settings} cw={cw} />
      {status?.wrongRenderer && (
        <Note tone="bad">
          TruckPlay can’t see your game’s picture. It needs DirectX 11. In Steam, right-click the game, choose
          Properties, put -rdevice dx11 in Launch Options, and start the game again.
        </Note>
      )}
      {status?.error && <Note tone="bad">{status.error}</Note>}
    </Panel>
  )
}

const GAME_GRAPHICS: [GameGraphics, string, string][] = [
  ['own', 'My settings', 'The game’s graphics exactly as you had them.'],
  [
    'balanced',
    'Balanced',
    'Shorter mirror distance, lighter shadows, less grass, and no blur or sun rays. Scaling at 100% or less.',
  ],
  [
    'fastest',
    'Fastest',
    'The most FPS. The game is drawn at 75% and looks softer, with simple mirrors and shadows, no grass, and textures a step lower.',
  ],
]

/** The game's own graphics turned down, and put back (`truckplay_setup::game_graphics`). The game must be closed. */
function GameGraphicsLevels({ fps }: { fps: NonNullable<HostStatus['gameFps']> }) {
  const [level, setLevel] = useState<GameGraphics | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null)
  const running = useGameRunning()
  useEffect(() => {
    let active = true
    gameGraphics().then(
      (now) => active && setLevel(now),
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [])
  // No settings of the game's: it's never been started here.
  if (level === null) return null
  const fpsAt = (each: GameGraphics) => {
    const known = fps.find((one) => one.level === each)
    return known && `${known.fps} FPS`
  }
  const choose = (next: GameGraphics) => {
    if (busy || running !== false) return
    setBusy(true)
    setSaid(null)
    setGameGraphics(next)
      .then(
        (changed) => {
          setLevel(next)
          const lower = `${changed} ${changed === 1 ? 'setting' : 'settings'} turned down. Start the game to see it.`
          setSaid({
            text:
              next === 'own'
                ? 'Your own settings are back.'
                : changed === 0
                  ? 'Your game was already set this low, so nothing changed.'
                  : lower,
            bad: false,
          })
        },
        (error: unknown) => setSaid({ text: String(error), bad: true }),
      )
      .finally(() => setBusy(false))
  }
  return (
    <>
      <Group title="Game graphics" place={6} disabled={running !== false || busy}>
        {GAME_GRAPHICS.map(([each, title, detail]) => (
          <Row
            key={each}
            title={title}
            detail={detail}
            wrap
            value={fpsAt(each)}
            accessory={level === each ? <Tick key={each} /> : undefined}
            onClick={() => choose(each)}
          />
        ))}
      </Group>
      {running ? (
        <Note tone="calm">Close the game to change its graphics.</Note>
      ) : (
        said && <Note tone={said.bad ? 'bad' : 'calm'}>{said.text}</Note>
      )}
      <Note tone="calm">
        TruckPlay measures your game’s average FPS on each one while you drive, and shows it here after a minute.
      </Note>
    </>
  )
}

/** Starting with Windows: Windows' own setting (its Run key), asked for as the page opens. */
function WithWindows() {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    let active = true
    call<boolean>('starts_with_windows').then(
      (is) => active && setOn(is),
      () => undefined,
    )
    return () => {
      active = false
    }
  }, [])
  return (
    <Row
      title="Start with Windows"
      detail="TruckPlay comes up minimized as you sign in, ready for the game."
      accessory={
        <Switch
          on={on === true}
          label="Start with Windows"
          change={(next) => {
            setOn(next)
            call('start_with_windows', { on: next }).catch(() => setOn(!next))
          }}
        />
      }
    />
  )
}

/** How large everything on the truck's screen is, and its cursor (the cab's Settings › Appearance has them too). */
function Sizes({ settings: state }: Pick<PageProps, 'settings'>) {
  const { settings, update } = state
  if (!settings) return null
  const { screen } = settings
  const size = (key: 'zoom' | 'cursorSize', steps: readonly number[], title: string, detail: string) => {
    const value = toStep(steps, screen[key])
    // At each step the finger passes, so the truck's screen shows it as it's dragged.
    const set = (at: number) => {
      if (steps[at] !== value) void update({ ...settings, screen: { ...screen, [key]: steps[at] } })
    }
    return (
      <div className="ob-row cp-slider-row">
        <span className="ob-row-text">
          <b>{title}</b>
          <span>{detail}</span>
        </span>
        <span className="ob-row-value">{value}%</span>
        <Slider
          value={steps.indexOf(value)}
          min={0}
          max={steps.length - 1}
          step={1}
          label={title}
          change={set}
          commit={set}
        />
      </div>
    )
  }
  return (
    <Group title="Size" place={6}>
      {size('zoom', ZOOMS, 'Zoom', 'Everything on the screen, websites too. Raise it if a wide field of view makes it small.')}
      {size('cursorSize', CURSOR_SIZES, 'Cursor size', 'The round pointer on the truck’s screen.')}
    </Group>
  )
}

const CLUSTER_SIZES: [key: 'width' | 'height' | 'right' | 'lower', title: string, detail: string, least: number, most: number][] = [
  ['width', 'Width', 'Smaller if the display’s left or right edge is cut off.', 50, 100],
  ['height', 'Height', 'Smaller if its top or bottom is cut off.', 50, 100],
  ['right', 'Left or right', 'Moves it on the display.', -50, 50],
  ['lower', 'Up or down', 'Moves it on the display.', -50, 50],
]

const CLUSTER_DETAILS: Record<ClusterView, string> = {
  map: 'The map across the whole display, with your route and a large next turn.',
  gauges: 'Two large gauges with the next turn between them. Less work for your PC.',
  trip: 'The gauges with your trip between them: distance, average speed, fuel use, rest and score.',
  quiet: 'Only the speed, the limit and what needs you. The least work for your PC.',
}

const UNITS: [Units, string, string][] = [
  ['auto', 'Automatic', 'What the game itself is set to.'],
  ['kmh', 'km/h', 'Kilometers, on the screen and the instrument cluster.'],
  ['mph', 'mph', 'Miles, on the screen and the instrument cluster.'],
]

/** What speeds and distances are shown in. */
function UnitsChoice({ settings: state }: Pick<PageProps, 'settings'>) {
  const { settings, update } = state
  if (!settings) return null
  return (
    <Group title="Units" place={6}>
      {UNITS.map(([units, title, detail]) => (
        <Row
          key={title}
          title={title}
          detail={detail}
          accessory={settings.options.units === units ? <Tick key={title} /> : undefined}
          onClick={() => void update({ ...settings, options: { ...settings.options, units } })}
        />
      ))}
    </Group>
  )
}

/** TruckPlay's instrument cluster over the truck's own, and where on the display. */
function InstrumentCluster({ settings: state, drawing }: Pick<PageProps, 'settings'> & { drawing: boolean }) {
  const { settings, update } = state
  if (!settings) return null
  const { cluster } = settings.options
  const set = (change: Partial<typeof cluster>) =>
    void update({ ...settings, options: { ...settings.options, cluster: { ...cluster, ...change } } })
  return (
    <Group title="Instrument cluster" place={6}>
      <Row
        title="TruckPlay instrument cluster"
        detail={
          drawing
            ? 'Showing in your truck now.'
            : 'Replaces the truck’s own gauges. Scania S and R with a Smart Dash. Off, the truck’s own show.'
        }
        accessory={<Switch on={cluster.on} label="TruckPlay instrument cluster" change={(on) => set({ on })} />}
      />
      {cluster.on &&
        CLUSTER_VIEWS.map((view) => (
          <Row
            key={view}
            title={CLUSTER_VIEW_NAMES[view]}
            detail={CLUSTER_DETAILS[view]}
            accessory={cluster.view === view ? <Tick key={view} /> : undefined}
            onClick={() => set({ view })}
          />
        ))}
      {cluster.on && (
        <div className="cp-themes">
          <span className="ob-row-text">
            <b>Theme: {CLUSTER_THEMES[cluster.theme]}</b>
            <span>
              {cluster.view === 'quiet'
                ? 'The Night view keeps its own look. Pick another view to see your theme.'
                : 'Each has its own gauges, sweep and fuel look. Click the picture to play it again.'}
            </span>
          </span>
          <ClusterPreview theme={cluster.theme} view={cluster.view} className="cp-theme-preview" />
          <div className="cp-theme-list" role="radiogroup" aria-label="Theme">
            <ClusterThemes chosen={cluster.theme} view={cluster.view} className="cp-theme" choose={(theme) => set({ theme, color: 'auto' })} />
          </div>
        </div>
      )}
      {cluster.on && (
        <Row
          title="Notifications"
          detail="Your next song, a new route, and what TruckPlay warns you of pop up on it for a moment."
          accessory={<Switch on={cluster.notices} label="Notifications" change={(notices) => set({ notices })} />}
        />
      )}
      {cluster.on && (
        <Row
          title="Blind spot warnings"
          detail="That side of the cluster glows when the game’s own sensors see something there: yellow and orange, or pulsing red while you’re indicating that way."
          accessory={<Switch on={cluster.blind} label="Blind spot warnings" change={(blind) => set({ blind })} />}
        />
      )}
      {cluster.on &&
        CLUSTER_SIZES.map(([key, title, detail, least, most]) => (
          <div key={key} className="ob-row cp-slider-row">
            <span className="ob-row-text">
              <b>{title}</b>
              <span>{detail}</span>
            </span>
            <span className="ob-row-value">{cluster[key]}%</span>
            <Slider
              value={cluster[key]}
              min={least}
              max={most}
              step={1}
              label={title}
              change={(value) => set({ [key]: value })}
              commit={(value) => set({ [key]: value })}
            />
          </div>
        ))}
      {cluster.on && (cluster.width !== 100 || cluster.height !== 100 || cluster.right !== 0 || cluster.lower !== 0) && (
        <Row title="Back to full size" onClick={() => set({ width: 100, height: 100, right: 0, lower: 0 })} />
      )}
    </Group>
  )
}

const FRAME_RATES: [number | null, string, string][] = [
  [null, 'Automatic', '40 in Light mode, 60 without it, and fewer while the game itself is slow.'],
  [30, '30 a second', 'The least work for your PC.'],
  [60, '60 a second', 'The smoothest. The map moves 60 times a second too.'],
]

const SHARPNESS: [number | null, string, string][] = [
  [null, 'Automatic', 'Full without Light mode, a little softer with it, and softer still while the game is slow.'],
  [100, 'Sharp', 'Full detail, always. The most work for your graphics card.'],
  [80, 'Balanced', 'A little softer. A third less to draw.'],
  [65, 'Fast', 'Softer. Less than half as much to draw.'],
]

/** The frame rate given to the game, and how TruckPlay's window and YouTube behave. */
function Options({ settings: state }: Pick<PageProps, 'settings'>) {
  const { settings, update } = state
  if (!settings) return null
  const { graphics, options } = settings
  const option = (key: 'startMinimized' | 'tray' | 'blockAds', title: string, detail: string) => (
    <Row
      title={title}
      detail={detail}
      accessory={
        <Switch
          on={options[key]}
          label={title}
          change={(on) => void update({ ...settings, options: { ...options, [key]: on } })}
        />
      }
    />
  )
  return (
    <>
      <Group title="Frame rate" place={6}>
        {FRAME_RATES.map(([fps, title, detail]) => (
          <Row
            key={title}
            title={title}
            detail={detail}
            accessory={graphics.fps === fps ? <Tick key={title} /> : undefined}
            onClick={() => void update({ ...settings, graphics: { ...graphics, fps } })}
          />
        ))}
      </Group>
      <Group title="Map sharpness" place={6}>
        {SHARPNESS.map(([mapSharpness, title, detail]) => (
          <Row
            key={title}
            title={title}
            detail={detail}
            accessory={graphics.mapSharpness === mapSharpness ? <Tick key={title} /> : undefined}
            onClick={() => void update({ ...settings, graphics: { ...graphics, mapSharpness } })}
          />
        ))}
      </Group>
      <Group title="Options" place={6}>
        <WithWindows />
        {option(
          'startMinimized',
          'Start minimized',
          'Opens on the taskbar, or only in the tray with the option below.',
        )}
        {option('tray', 'Keep in the system tray', 'Closing or minimizing the window leaves TruckPlay by the clock.')}
        {option(
          'blockAds',
          'Block YouTube ads',
          'With YouTube Premium, turn it off so videos start sooner. Takes effect the next time TruckPlay starts.',
        )}
      </Group>
    </>
  )
}

/**
 * The graphics card TruckPlay's screen is drawn on: TruckPlay's pick (the game's), or one the player chooses
 * when that one stutters, as iOS lists choices (a tick on the chosen, as the onboarding's game folders). The
 * one drawing it now says so; a choice starts TruckPlay's screen again on that card. Only with more than one
 * card to choose from.
 */
function GpuChooser({ status, settings: state, cw }: Pick<PageProps, 'status' | 'settings' | 'cw'>) {
  const w = cw.screen
  const { settings, update } = state
  const adapters = status?.adapters ?? []
  if (!settings || adapters.length < 2) return null
  const chosen = adapters.some((adapter) => adapter.id === settings.graphics.gpu) ? settings.graphics.gpu : null
  const choose = (gpu: string | null) => {
    if (gpu !== settings.graphics.gpu) void update({ ...settings, graphics: { ...settings.graphics, gpu } })
  }
  return (
    <>
      <Group title={cw.about.gpu} place={6}>
        <Row
          title={w.gpuAuto}
          detail={w.gpuAutoDetail}
          accessory={chosen === null ? <Tick key="auto" /> : undefined}
          onClick={() => choose(null)}
        />
        {adapters.map((adapter) => (
          <Row
            key={adapter.id}
            title={adapter.name}
            detail={adapter.id === status?.cabAdapterId ? w.gpuInUse : undefined}
            accessory={chosen === adapter.id ? <Tick key={adapter.id} /> : undefined}
            onClick={() => choose(adapter.id)}
          />
        ))}
      </Group>
      <Note tone="calm">{w.gpuNote}</Note>
    </>
  )
}

/**
 * Which of a coach's speakers play (owner 2026-11-13): the driver's pair round the seat, or every unit over the
 * passengers' seats, as real coaches have a cockpit system and a passengers' one. A choice here, not in the cab; the
 * passengers' are many speakers at once, which a weak processor feels, so the note under it says how many in the coach
 * driven (its own count, from the host). Greyed out outside a coach (owner 2026-11-13).
 */
function CoachChooser({ status, settings: state, cw }: Pick<PageProps, 'status' | 'settings' | 'cw'>) {
  const w = cw.screen
  const { settings, update } = state
  if (!settings) return null
  const chosen = settings.sound.coach
  const count = status?.coachSpeakers ?? null
  const off = count === null
  const choose = (coach: CoachSpeakers) => {
    if (coach !== chosen) void update({ ...settings, sound: { ...settings.sound, coach } })
  }
  return (
    <>
      <Group title={w.coachSpeakers} place={7} disabled={off}>
        <Row
          title={w.coachDriver}
          detail={w.coachDriverDetail}
          accessory={chosen === 'driver' ? <Tick key="driver" /> : undefined}
          onClick={() => choose('driver')}
        />
        <Row
          title={w.coachPassengers}
          detail={w.coachPassengersDetail}
          accessory={chosen === 'passengers' ? <Tick key="passengers" /> : undefined}
          onClick={() => choose('passengers')}
        />
      </Group>
      <Note tone="calm" disabled={off}>
        {off ? w.coachNoteAny : w.coachNote.replace('{n}', String(count))}
      </Note>
    </>
  )
}
