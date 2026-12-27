import { useState } from 'react'
import { TextField } from '../../keyboard/TextField'
import { useText } from '../../state/text'
import { Card, Choice, Empty, Page } from '../truck/parts'
import { useCabin } from '../../state/store'
import { advice, levelName, resultWords } from './fpsMeasure'
import { chooseLevel, startFpsTest, stopFpsTest, useFpsResults, useFpsTest } from './fpsTest'
import { addNote, type Calculator, CLEARED, convert, figures, pressKey, UNITS, useNotes } from './tools'
import '../clock/clock.css'
import './tools.css'

const TABS = ['Calculator', 'Converter', 'Notes', 'FPS test'] as const
type Tab = (typeof TABS)[number]
let last: Tab = 'Calculator'

/** Tools: a calculator, a converter between the two games' units, notes to tick off, and the FPS test. */
export function ToolsApp() {
  const text = useText()
  const [tab, setTab] = useState<Tab>(last)
  const choose = (next: Tab) => {
    last = next
    setTab(next)
  }
  return (
    <Page name={text.apps.tools} tabs={TABS} tab={tab} onTab={choose}>
      {tab === 'Calculator' && <CalculatorPage />}
      {tab === 'Converter' && <Converter />}
      {tab === 'Notes' && <Notes />}
      {tab === 'FPS test' && <FpsTest />}
    </Page>
  )
}

const KEYS = ['C', '±', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '.', '=']

function CalculatorPage() {
  const [now, setNow] = useState<Calculator>(CLEARED)
  return (
    <div className="tools-calculator">
      <output>{now.shown.replace('-', '−')}</output>
      <div>
        {KEYS.map((key) => (
          <button
            key={key}
            type="button"
            data-kind={'÷×−+='.includes(key) ? 'do' : 'C±%'.includes(key) ? 'top' : undefined}
            data-zero={key === '0' || undefined}
            aria-pressed={now.operator === key && now.fresh ? true : undefined}
            onClick={() => setNow(pressKey(now, key))}
          >
            {key}
          </button>
        ))}
      </div>
    </div>
  )
}

function Converter() {
  const [unit, setUnit] = useState(0)
  const [back, setBack] = useState(false)
  const [typed, setTyped] = useState('100')
  const each = UNITS[unit]
  const [from, to] = back ? [each.to, each.from] : [each.from, each.to]
  const result = convert(Number(typed) || 0, unit, back)
  const press = (key: string) => {
    if (key === '⌫') setTyped(typed.length > 1 ? typed.slice(0, -1) : '0')
    else if (key === '.') setTyped(typed.includes('.') ? typed : `${typed}.`)
    else if (typed.length < 9) setTyped(typed === '0' ? key : typed + key)
  }
  return (
    <>
      <Choice<number>
        label="What to convert"
        options={UNITS.map(({ name }, i) => [i, name] as const)}
        value={unit}
        onChange={setUnit}
      />
      <div className="tools-convert">
        <div className="tools-result">
          <p>
            <b>{typed}</b> {from}
          </p>
          <p>
            <b>{figures(Number(result.toFixed(2)))}</b> {to}
          </p>
          <button type="button" className="truck-action" onClick={() => setBack(!back)}>
            Swap
          </button>
        </div>
        <div className="tools-pad">
          {['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '⌫'].map((key) => (
            <button key={key} type="button" aria-label={key === '⌫' ? 'Delete' : key} onClick={() => press(key)}>
              {key}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

function FpsTest() {
  const running = useFpsTest((state) => state.running)
  const results = useFpsResults((state) => state.results)
  const light = useCabin((state) => state.light)
  const fps = useCabin((state) => state.fps)
  const mapSharpness = useCabin((state) => state.mapSharpness)
  const last = results[0]
  const now = levelName({ light, fps, mapSharpness })
  const next = last && advice(last, { light, fps, mapSharpness })
  // The same drive before the last change, to see what it did.
  const before = results[1]
  const changed = last?.graphics && before?.graphics && levelName(last.graphics) !== levelName(before.graphics)
  return (
    <>
      <p className="tools-fps-text">
        {last
          ? resultWords(last)
          : 'See what TruckPlay costs your game. Press Start, then drive as usual for about two minutes. The screen goes black for a few seconds at a time, to compare.'}
      </p>
      {last && (
        <div className="truck-cards">
          <Card
            title="With TruckPlay"
            value={`${Math.round(last.shown)} FPS`}
            note={`Lowest ${Math.round(last.shownLeast)}`}
          />
          <Card
            title="Screen black"
            value={`${Math.round(last.resting)} FPS`}
            note={`Lowest ${Math.round(last.restingLeast)}`}
          />
        </div>
      )}
      {changed && (
        <p className="tools-fps-note before">
          Last time, on {levelName(before.graphics!)}: {Math.round(before.shown)} FPS with it,{' '}
          {Math.round(before.resting)} without.
        </p>
      )}
      {last?.graphics && levelName(last.graphics) !== now && (
        <p className="tools-fps-note before">Now on {now}. Test again to see the difference.</p>
      )}
      {next && !running && (
        <div className="tools-fps-advice">
          <span>
            <b>{next.lighter ? `Try “${next.level.name}”` : `Your PC can take “${next.level.name}”`}</b>
            <small>{next.level.detail}</small>
          </span>
          <button type="button" className="truck-action" onClick={() => chooseLevel(next.level)}>
            {next.lighter ? 'Make it lighter' : 'Make it look better'}
          </button>
        </div>
      )}
      <button type="button" className="truck-action" onClick={running ? stopFpsTest : startFpsTest}>
        {running ? 'Stop the test' : last ? 'Test again' : 'Start'}
      </button>
      <p className="tools-fps-note">
        With a frame limit or V-Sync on, both can show the same number. Turn them off to see the whole difference.
      </p>
    </>
  )
}

function Notes() {
  const notes = useNotes((state) => state.notes)
  const [typed, setTyped] = useState('')
  const add = () => {
    addNote(typed)
    setTyped('')
  }
  return (
    <>
      <div className="tools-add">
        <TextField id="tools-note" value={typed} onChange={setTyped} onSubmit={add} hint="Write a note" label="Note" />
        <button type="button" className="truck-action" disabled={!typed.trim()} onClick={add}>
          Add
        </button>
      </div>
      {notes.length === 0 ? (
        <Empty title="No notes yet" text="Write something to remember, and tick it off when it’s done." />
      ) : (
        <ul className="truck-list">
          {notes.map((note, i) => (
            <li key={i}>
              <button
                type="button"
                role="checkbox"
                className="tools-note"
                aria-checked={note.done}
                onClick={() =>
                  useNotes.setState({
                    notes: notes.map((each, at) => (at === i ? { ...each, done: !each.done } : each)),
                  })
                }
              >
                <i>{note.done ? '✓' : ''}</i>
                <b>{note.text}</b>
              </button>
              <button
                type="button"
                className="clock-small"
                onClick={() => useNotes.setState({ notes: notes.filter((_, at) => at !== i) })}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
