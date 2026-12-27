import { describe, expect, it } from 'vitest'
import type { JobInfo, Telemetry, Vehicle } from '../../shared/host'
import { tripNotes } from './tripNotes'
import { turnZoom } from './camera'

const words = { minutes: (m: number) => `${m} min`, hours: (h: number, m: string) => `${h} h ${Number(m)} min` } as never
const at = (over: Partial<Telemetry>) =>
  ({ navigationDistance: 200_000, navigationTime: 3 * 3600, gameTime: 1000, fuelRange: 900, ...over }) as Telemetry
const job = (deliveryTime: number) => ({ cargoLoaded: true, deliveryTime }) as JobInfo
const notes = (t: Telemetry, j: JobInfo | null = null, v: Vehicle | null = null) => tripNotes(t, j, v, false, words, '.')

describe('what to know of the trip', () => {
  it('says whether the delivery will be in time', () => {
    expect(notes(at({}), job(1000 + 180 + 200))[0]).toMatchObject({ of: 'delivery', tone: 'good' })
    expect(notes(at({}), job(1000 + 180 + 30))[0].tone).toBe('warn')
    expect(notes(at({}), job(1000 + 180 - 30))[0]).toMatchObject({ tone: 'bad', text: 'Delivery 30 min late' })
    expect(notes(at({}), { ...job(1), cargoLoaded: false } as JobInfo).some(({ of }) => of === 'delivery')).toBe(false)
  })
  it('says whether the fuel goes that far, and when the driver must rest', () => {
    expect(notes(at({})).map(({ of, tone }) => [of, tone])).toEqual([['fuel', 'good']])
    expect(notes(at({ fuelRange: 210 }))[0].tone).toBe('warn')
    const rest = (restIn: number) => ({ restKnown: true, restIn }) as Vehicle
    expect(notes(at({}), null, rest(300)).some(({ of }) => of === 'rest')).toBe(false)
    expect(notes(at({}), null, rest(90)).at(-1)).toMatchObject({ of: 'rest', tone: 'warn' })
    expect(notes(at({}), null, rest(-5)).at(-1)?.tone).toBe('bad')
    expect(notes(at({ navigationDistance: 0 }))).toEqual([])
  })
})

describe('the map at a turn', () => {
  it('comes closer as the turn does, sooner the faster', () => {
    expect(turnZoom(400, 14)).toBe(0)
    expect(turnZoom(10, 14)).toBeGreaterThan(1)
    expect(turnZoom(100, 14)).toBeGreaterThan(turnZoom(120, 14))
    expect(turnZoom(150, 25)).toBeGreaterThan(turnZoom(150, 14))
  })
})
