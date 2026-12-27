import { expect, it, vi } from 'vitest'

/** What an earlier run left, there as the stores are made. */
const kept = vi.hoisted(() => {
  const deliveries = [
    { cargo: 'Milk', from: 'Bern', to: 'Graz', at: 5, amount: 8000, distance: 700, xp: 1, damage: 0, game: 'ets2' },
  ]
  const items = new Map<string, string>()
  const put = (name: string, state: unknown) => items.set(name, JSON.stringify({ version: 1, state }))
  put('truckplay.drive', {
    deliveries,
    totals: { deliveries: 1, earned: 8000 },
    helpers: { welcome: true },
    records: { cities: ['Graz', 3] },
    over: 10,
  })
  put('truckplay.clock', {
    timers: [{ id: 1, minutes: 5, endsAt: null, left: 9 }],
    alarms: [{ id: 1, at: 420, clock: 'real', on: true }, 'x'],
    sleepAt: 'x',
  })
  put('truckplay.games', { best: { merge: 512, mines: 'x' } })
  put('truckplay.notes', { notes: [{ text: 'Buy milk' }, null] })
  put('truckplay.saved', { places: [{ kind: 'fuel', node: 'a', at: [1, 2] }, {}] })
  put('westplay.radio', {
    recent: [{ url: 'http://a.b/c', name: 'A' }],
    songs: [{ title: 'T', station: 'A', at: 1 }, {}],
  })
  vi.stubGlobal('window', {})
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('localStorage', {
    getItem: (name: string) => items.get(name) ?? null,
    setItem: (name: string, value: string) => items.set(name, value),
    removeItem: (name: string) => items.delete(name),
  })
  return { deliveries }
})

import { useSaved } from '../../maps/saved'
import { useClock } from '../clock/clock'
import { useScores } from '../games/games'
import { useRadio } from '../radio/radio'
import { useNotes } from '../tools/tools'
import { useDrive } from './drive'

it('everything kept is there again after a restart, less what makes no sense', () => {
  const drive = useDrive.getState()
  expect(drive.deliveries).toEqual(kept.deliveries)
  expect(drive.totals).toMatchObject({ deliveries: 1, earned: 8000, fines: 0 })
  expect(drive.helpers).toMatchObject({ welcome: true, reminders: true, speeding: false })
  expect(drive.records.cities).toEqual(['Graz'])
  expect(drive.over).toBe(10)
  expect(useClock.getState().timers).toHaveLength(1)
  expect(useClock.getState().alarms).toHaveLength(1)
  expect(useClock.getState().sleepAt).toBeNull()
  expect(useScores.getState().best).toEqual({ merge: 512 })
  expect(useNotes.getState().notes).toEqual([{ text: 'Buy milk', done: false }])
  expect(useSaved.getState().places).toHaveLength(1)
  expect(useRadio.getState().recent).toHaveLength(1)
  expect(useRadio.getState().songs).toHaveLength(1)
})
