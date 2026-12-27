import { useEffect, useRef, useState } from 'react'
import { call } from '../bridge'
import type { Checked, Item } from '../installCheck'
import { Button, Checking, Cross, Group, Note, Row, Tick } from '../room/parts'

/** Is everything installed: each part ticked, crossed, or on its way, and looking again (the Setup page). */
export function Checklist({ checked, place }: { checked: Checked; place: number }) {
  const { items, looking, error, again } = checked
  return (
    <>
      <Group title="Installation checklist" place={place}>
        {(items ?? []).map((item) => (
          <Row key={item.id} title={item.title} detail={item.detail} wrap accessory={<Mark state={item.state} />} />
        ))}
        <Row
          title={looking ? 'Checking' : 'Check again'}
          link={!looking}
          onClick={looking ? undefined : again}
          accessory={looking ? <Checking /> : undefined}
        />
      </Group>
      {error && (
        <Note tone="bad">
          <b>Couldn’t check.</b> {error}
        </Note>
      )}
    </>
  )
}

function Mark({ state }: { state: Item['state'] }) {
  if (state === 'ok') return <Tick done />
  if (state === 'bad') return <Cross />
  return (
    <span className="cp-mark" data-state={state} role="img" aria-label={state === 'warn' ? 'Needs attention' : 'Waiting'}>
      {state === 'warn' ? '!' : '…'}
    </span>
  )
}

/**
 * The warning, over the companion: what isn't installed right, and putting it right. Up once for each new set of
 * problems; put off, the Setup page still lists them. `quiet`: something else is at it already (an update going in).
 */
export function InstallWarning({
  checked,
  running,
  quiet,
  fix,
}: {
  checked: Checked
  running: boolean | null
  quiet: boolean
  fix(reinstall: boolean): void
}) {
  const [seen, setSeen] = useState('')
  const problems = (checked.items ?? []).filter((item) => item.state === 'bad')
  const key = problems.map(({ id }) => id).join()
  // Told only once it's been looked at after whatever changed.
  const shown = key !== '' && key !== seen && !quiet && !checked.looking
  const raised = useRef('')
  useEffect(() => {
    if (!shown || raised.current === key) return
    raised.current = key
    // Started minimized or in the tray, the window comes up: a warning nobody sees is none.
    call('show_window').catch(() => {})
  }, [shown, key])
  if (!shown) return null
  const reinstall = problems.some((item) => item.reinstall)
  return (
    <div className="cp-veil">
      <section className="cp-sheet" role="alertdialog" aria-label="TruckPlay isn’t fully installed">
        <h2>
          <span className="cp-warning" aria-hidden="true">
            !
          </span>
          TruckPlay isn’t fully installed
        </h2>
        <Group place={0}>
          {problems.map((item) => (
            <Row key={item.id} title={item.title} detail={item.detail} wrap accessory={<Cross />} />
          ))}
        </Group>
        {reinstall && running && (
          <Note>
            <b>Close the game first.</b> Then press Fix it.
          </Note>
        )}
        <div className="cp-sheet-actions">
          <Button glass onClick={() => setSeen(key)}>
            Later
          </Button>
          <Button
            disabled={reinstall && running !== false}
            onClick={() => {
              setSeen(key)
              fix(reinstall)
            }}
          >
            {reinstall ? 'Fix it' : 'Show checklist'}
          </Button>
        </div>
      </section>
    </div>
  )
}
