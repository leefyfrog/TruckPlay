import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { keptStorage } from '../../state/keptStorage'

/** The Tools app's workings: the calculator, the converter's units, and the notes, kept. */

// ---------- Calculator ----------

export type Operator = '+' | '−' | '×' | '÷'

export interface Calculator {
  /** What's shown, as typed. */
  shown: string
  /** What it's to be worked out with, and how. */
  before: number | null
  operator: Operator | null
  /** The next digit starts a new number. */
  fresh: boolean
}

export const CLEARED: Calculator = { shown: '0', before: null, operator: null, fresh: true }

const work = (a: number, b: number, operator: Operator) =>
  operator === '+' ? a + b : operator === '−' ? a - b : operator === '×' ? a * b : a / b

/** A result as it's shown: at most 10 figures, without the ends of binary fractions (0.1 + 0.2 is 0.3). */
export function figures(value: number): string {
  if (!Number.isFinite(value)) return 'Error'
  if (value !== 0 && (Math.abs(value) >= 1e12 || Math.abs(value) < 1e-9)) return value.toExponential(5)
  return String(Number(value.toPrecision(10)))
}

/** After a key: a digit, '.', an operator, '=', 'C', '±' or '%'. */
export function pressKey(now: Calculator, key: string): Calculator {
  if (key === 'C' || now.shown === 'Error')
    return /^[0-9]$/.test(key) ? { ...CLEARED, shown: key, fresh: key === '0' } : CLEARED
  if (/^[0-9]$/.test(key)) {
    if (now.fresh) return { ...now, shown: key, fresh: key === '0' && now.operator === null }
    return now.shown.replace(/\D/g, '').length >= 12
      ? now
      : { ...now, shown: now.shown === '0' ? key : now.shown + key }
  }
  if (key === '.') {
    if (now.fresh) return { ...now, shown: '0.', fresh: false }
    return now.shown.includes('.') ? now : { ...now, shown: `${now.shown}.` }
  }
  const value = Number(now.shown)
  if (key === '±') return { ...now, shown: figures(-value) }
  if (key === '%') return { ...now, shown: figures(value / 100), fresh: true }
  const result =
    now.operator !== null && now.before !== null && !(now.fresh && key !== '=')
      ? work(now.before, value, now.operator)
      : value
  if (key === '=') return { shown: figures(result), before: null, operator: null, fresh: true }
  return { shown: figures(result), before: result, operator: key as Operator, fresh: true }
}

// ---------- Converter ----------

/** Two units each, and how many of the second go in one of the first. */
export const UNITS = [
  { name: 'Distance', from: 'km', to: 'mi', rate: 0.621371 },
  { name: 'Speed', from: 'km/h', to: 'mph', rate: 0.621371 },
  { name: 'Weight', from: 't', to: 'lb', rate: 2204.623 },
  { name: 'Volume', from: 'L', to: 'gal', rate: 0.264172 },
  { name: 'Pressure', from: 'bar', to: 'psi', rate: 14.50377 },
  { name: 'Temperature', from: '°C', to: '°F', rate: 1.8, plus: 32 },
] as const

export function convert(value: number, unit: number, back: boolean): number {
  const each = UNITS[unit]
  const plus = 'plus' in each ? each.plus : 0
  return back ? (value - plus) / each.rate : value * each.rate + plus
}

// ---------- Notes ----------

export interface Note {
  text: string
  done: boolean
}

export const MOST_NOTES = 60

export const useNotes = create<{ notes: Note[] }>()(
  persist(() => ({ notes: [] as Note[] }), {
    name: 'truckplay.notes',
    version: 1,
    storage: keptStorage(),
    merge: (stored, current) => {
      const notes = (stored as { notes?: unknown } | null)?.notes
      const kept = (Array.isArray(notes) ? notes : []).filter((note) => typeof note?.text === 'string')
      return { ...current, notes: kept.slice(0, MOST_NOTES).map(({ text, done }) => ({ text, done: done === true })) }
    },
  }),
)

export function addNote(text: string): void {
  const { notes } = useNotes.getState()
  if (text.trim()) useNotes.setState({ notes: [{ text: text.trim(), done: false }, ...notes].slice(0, MOST_NOTES) })
}
