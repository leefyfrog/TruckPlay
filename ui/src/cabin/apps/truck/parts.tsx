import type { ReactNode } from 'react'
import './truck.css'

/* The Truck app's pieces, for the Clock, Games and Tools too: a title with tabs, cards of figures, rows. */

/** An app's page: its title, its tabs, and what the tab shows. */
export function Page<T extends string>({
  name,
  tabs,
  tab,
  onTab,
  children,
}: {
  name: string
  tabs?: readonly T[]
  tab?: T
  onTab?(tab: T): void
  children: ReactNode
}) {
  return (
    <section className="app-panel truck-app" aria-label={name}>
      <header className="truck-bar">
        <h1>{name}</h1>
        {tabs && (
          <nav className="truck-tabs">
            {tabs.map((each) => (
              <button key={each} type="button" aria-pressed={tab === each} onClick={() => onTab?.(each)}>
                {each}
              </button>
            ))}
          </nav>
        )}
      </header>
      <div className="truck-scroll" key={tab}>
        {children}
      </div>
    </section>
  )
}

export type Tone = 'warn' | 'bad' | 'good'

export function Meter({ share }: { share: number }) {
  return (
    <div className="truck-meter" aria-hidden>
      <i style={{ width: `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%` }} />
    </div>
  )
}

/** A figure on a card, with a bar of how full (0 to 1) if there's one to show. */
export function Card({
  title,
  value,
  note,
  share,
  tone,
}: {
  title: string
  value: string
  note?: string | null
  share?: number
  tone?: Tone
}) {
  return (
    <article className="truck-card" data-tone={tone}>
      <h2>{title}</h2>
      <div className="truck-value">{value}</div>
      {note && <div className="truck-note">{note}</div>}
      {share !== undefined && <Meter share={share} />}
    </article>
  )
}

export function Toggle({
  name,
  detail,
  on,
  onChange,
}: {
  name: string
  detail: string
  on: boolean
  onChange(): void
}) {
  return (
    <li>
      <span>
        <b>{name}</b>
        <small>{detail}</small>
      </span>
      <button
        type="button"
        role="switch"
        className="truck-switch"
        aria-label={name}
        aria-checked={on}
        onClick={onChange}
      >
        <i />
      </button>
    </li>
  )
}

/** One of a few, in a row of buttons. */
export function Choice<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly (readonly [T, string])[]
  value: T
  onChange(value: T): void
}) {
  return (
    <div className="truck-choice" role="group" aria-label={label}>
      {options.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>
          {name}
        </button>
      ))}
    </div>
  )
}

export function Empty({ title, text }: { title: string; text: ReactNode }) {
  return (
    <div className="truck-empty">
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  )
}
