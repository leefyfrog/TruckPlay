import { unseen } from '../../state/stir'
import { useEffect, useState } from 'react'
import { cabClock } from '../../../shared/host'
import { formatGameTime } from '../../../shared/format'
import { useClockStyle } from '../../state/hooks'
import { useLive } from '../../state/store'
import { useText } from '../../state/text'
import { Choice, Page } from '../truck/parts'
import {
  addAlarm,
  type Alarm,
  lapOrReset,
  leftOf,
  minutesInWords,
  MOST_ALARMS,
  MOST_TIMERS,
  ranFor,
  removeAlarm,
  removeTimer,
  sleepIn,
  startTimer,
  toggleAlarm,
  toggleStopwatch,
  toggleTimer,
  useClock,
} from './clock'
import './clock.css'

const TABS = ['Clock', 'Timers', 'Stopwatch', 'Alarms', 'Sleep'] as const
type Tab = (typeof TABS)[number]
let last: Tab = 'Clock'

/** Clock: the game's time and the real one in big figures, timers, a stopwatch, alarms, and the music's sleep timer. */
export function ClockApp() {
  const text = useText()
  const [tab, setTab] = useState<Tab>(last)
  const choose = (next: Tab) => {
    last = next
    setTab(next)
  }
  return (
    <Page name={text.apps.clock} tabs={TABS} tab={tab} onTab={choose}>
      {tab === 'Clock' && <Big />}
      {tab === 'Timers' && <Timers />}
      {tab === 'Stopwatch' && <Stopwatch />}
      {tab === 'Alarms' && <Alarms />}
      {tab === 'Sleep' && <Sleep />}
    </Page>
  )
}

/** The time now, told again every `every` ms. */
function useNow(every: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => unseen() || setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every])
  return now
}

/** "1:05:09", "4:20". */
function running(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
  const two = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`
}

function Big() {
  const text = useText()
  const clock = useClockStyle()
  const game = useLive((state) => (state.telemetry ? Math.floor(cabClock(state.telemetry, state.clockShift)) : null))
  const now = new Date(useNow(1000))
  const real = now.getHours() * 60 + now.getMinutes()
  return (
    <div className="clock-big">
      <strong>{formatGameTime(game ?? real, clock)}</strong>
      <span>{game === null ? 'Your PC’s time' : `${text.days[Math.floor(game / 1440) % 7]}, in the game`}</span>
      {game !== null && (
        <p>
          <b>{formatGameTime(real, clock)}</b> in real life,{' '}
          {now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        </p>
      )}
    </div>
  )
}

const PRESETS = [1, 3, 5, 10, 15, 20, 30, 45, 60, 120]

function Timers() {
  const timers = useClock((state) => state.timers)
  const now = useNow(500)
  const full = timers.length >= MOST_TIMERS
  return (
    <>
      {timers.length > 0 && (
        <ul className="truck-list clock-list">
          {timers.map((timer) => {
            const left = leftOf(timer, now)
            return (
              <li key={timer.id}>
                <span>
                  <b className="clock-left">{running(left)}</b>
                  <small>{minutesInWords(timer.minutes)}</small>
                </span>
                <Small name={timer.endsAt === null ? 'Go on' : 'Pause'} press={() => toggleTimer(timer.id)} />
                <Small name="Cancel" press={() => removeTimer(timer.id)} />
              </li>
            )
          })}
        </ul>
      )}
      <h3>{full ? `That’s ${MOST_TIMERS} timers, the most there can be` : 'Start a timer, in real minutes'}</h3>
      <div className="clock-presets">
        {PRESETS.map((minutes) => (
          <button key={minutes} type="button" disabled={full} onClick={() => startTimer(minutes)}>
            <b>{minutes >= 60 ? minutes / 60 : minutes}</b>
            {minutes >= 60 ? 'hr' : 'min'}
          </button>
        ))}
      </div>
    </>
  )
}

function Small({ name, press }: { name: string; press(): void }) {
  return (
    <button type="button" className="clock-small" onClick={press}>
      {name}
    </button>
  )
}

/** "12:04.7" */
const precise = (ms: number) =>
  `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`

function Stopwatch() {
  const stopwatch = useClock((state) => state.stopwatch)
  const on = stopwatch.startedAt !== null
  const now = useNow(on ? 100 : 60_000)
  const { laps } = stopwatch
  return (
    <div className="clock-watch">
      <strong>{precise(ranFor(stopwatch, on ? now : 0))}</strong>
      <div>
        <button type="button" className="truck-action" onClick={() => toggleStopwatch()}>
          {on ? 'Stop' : 'Start'}
        </button>
        <button
          type="button"
          className="truck-action"
          disabled={!on && stopwatch.ran === 0}
          onClick={() => lapOrReset()}
        >
          {on || stopwatch.ran === 0 ? 'Lap' : 'Reset'}
        </button>
      </div>
      {laps.length > 0 && (
        <ul className="truck-list">
          {laps.map((end, i) => (
            <li key={laps.length - i}>
              <span>Lap {laps.length - i}</span>
              <strong>{precise(end - (laps[i + 1] ?? 0))}</strong>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Alarms() {
  const alarms = useClock((state) => state.alarms)
  const clock = useClockStyle()
  const [at, setAt] = useState(7 * 60)
  const [by, setBy] = useState<Alarm['clock']>('real')
  const move = (minutes: number) => setAt((now) => (now + minutes + 1440) % 1440)
  return (
    <>
      <div className="clock-set">
        <Small name="−1 h" press={() => move(-60)} />
        <Small name="−5 min" press={() => move(-5)} />
        <strong>{formatGameTime(at, clock)}</strong>
        <Small name="+5 min" press={() => move(5)} />
        <Small name="+1 h" press={() => move(60)} />
      </div>
      <div className="clock-by">
        <Choice<Alarm['clock']>
          label="By which clock"
          options={[
            ['real', 'Real time'],
            ['game', 'Game time'],
          ]}
          value={by}
          onChange={setBy}
        />
        <button
          type="button"
          className="truck-action"
          disabled={alarms.length >= MOST_ALARMS}
          onClick={() => addAlarm(at, by)}
        >
          Add alarm
        </button>
      </div>
      {alarms.length > 0 && (
        <ul className="truck-list clock-list">
          {alarms.map((alarm) => (
            <li key={alarm.id}>
              <span>
                <b className="clock-left">{formatGameTime(alarm.at, clock)}</b>
                <small>{alarm.clock === 'real' ? 'Real time' : 'Game time'}, once</small>
              </span>
              <Small name="Delete" press={() => removeAlarm(alarm.id)} />
              <button
                type="button"
                role="switch"
                className="truck-switch"
                aria-label="Alarm"
                aria-checked={alarm.on}
                onClick={() => toggleAlarm(alarm.id)}
              >
                <i />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

const SLEEPS = [15, 30, 45, 60, 90] as const

function Sleep() {
  const sleepAt = useClock((state) => state.sleepAt)
  const now = useNow(1000)
  return (
    <>
      <div className="clock-watch">
        <strong>{sleepAt === null ? 'Off' : running(Math.max(0, sleepAt - now))}</strong>
        <p>{sleepAt === null ? 'Choose when your music, radio or video stops.' : 'until your music stops'}</p>
        {sleepAt !== null && (
          <button type="button" className="truck-action" onClick={() => sleepIn(null)}>
            Keep playing
          </button>
        )}
      </div>
      <div className="clock-presets">
        {SLEEPS.map((minutes) => (
          <button key={minutes} type="button" onClick={() => sleepIn(minutes)}>
            <b>{minutes}</b>
            min
          </button>
        ))}
      </div>
    </>
  )
}
