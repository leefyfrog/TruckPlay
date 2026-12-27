import { formatTripDistance, formatTripTime } from '../../shared/format'
import type { JobInfo, Telemetry, Vehicle } from '../../shared/host'
import type { Strings } from '../state/text'

/** What to know of the trip before it's driven: whether the delivery will be in time, the fuel goes that far, and the
 * driver may drive that long. */
export interface TripNote {
  of: 'delivery' | 'fuel' | 'rest'
  tone: 'good' | 'warn' | 'bad'
  text: string
}

/** Less than this to spare (game minutes) is close. */
const CLOSE = 60
/** What of the fuel's range is counted on: hills and queues take their share. */
const SURE = 0.93

type Words = Parameters<typeof formatTripTime>[1]

export function tripNotes(
  telemetry: Telemetry,
  job: JobInfo | null,
  vehicle: Vehicle | null,
  mph: boolean,
  words: Words,
  decimal: Strings['decimal'],
): TripNote[] {
  const { navigationDistance: left, navigationTime, gameTime, fuelRange } = telemetry
  if (left <= 0) return []
  const minutes = navigationTime / 60
  const time = (value: number) => formatTripTime(Math.max(1, value), words)
  const notes: TripNote[] = []
  // On the way to the pickup the route ends there, not where it's due.
  if (job?.cargoLoaded && job.deliveryTime > 0) {
    const spare = job.deliveryTime - gameTime - minutes
    if (spare < 0) notes.push({ of: 'delivery', tone: 'bad', text: `Delivery ${time(-spare)} late` })
    else {
      const close = spare < CLOSE
      notes.push({ of: 'delivery', tone: close ? 'warn' : 'good', text: `${time(spare)} to spare for your delivery` })
    }
  }
  if (fuelRange > 0) {
    const enough = fuelRange * 1000 * SURE >= left
    const range = formatTripDistance(fuelRange * 1000, decimal, mph)
    notes.push({
      of: 'fuel',
      tone: enough ? 'good' : 'warn',
      text: enough ? 'Enough fuel to get there' : `Fuel lasts ${range}, so fill up`,
    })
  }
  if (vehicle?.restKnown && vehicle.restIn < minutes) {
    const due = vehicle.restIn <= 0
    notes.push({ of: 'rest', tone: due ? 'bad' : 'warn', text: due ? 'You need to rest now' : `Rest needed in ${time(vehicle.restIn)}` })
  }
  return notes
}
