import { useEffect } from 'react'
import { create } from 'zustand'
import type { AppId } from './apps'
import { useKeyboard } from '../keyboard/store'
import { useLive } from './store'

/**
 * What's only for standing still, as in a real car: Settings, Games, Clock and Tools shut above 9 mph and open again
 * under 5 (between the two they stay as they are, so crawling along doesn't flick them to and fro). They wait under the
 * cover (shell/DrivingCover.tsx) as they were left.
 */

export const PARKED_ONLY: ReadonlySet<AppId> = new Set<AppId>(['settings', 'games', 'clock', 'tools'])

const MPH = 0.44704
const SHUTS = 9 * MPH
const OPENS = 5 * MPH

/** Whether they're shut at `speed` (m/s, either way), having been so or not. */
export function shutAt(speed: number, was: boolean): boolean {
  const going = Math.abs(speed)
  return was ? going >= OPENS : going > SHUTS
}

export const useDriving = create<{ shut: boolean }>()(() => ({ shut: false }))

/** Whether `app` can't be used now. */
export const isShut = (app: AppId) => useDriving.getState().shut && PARKED_ONLY.has(app)

/** Follows the truck's speed; returns how to stop. */
export function followDriving(): () => void {
  return useLive.subscribe((live, before) => {
    if (live.telemetry === before.telemetry) return
    const was = useDriving.getState().shut
    const { telemetry } = live
    // No truck, or its electrics off: nobody's driving.
    const shut = telemetry !== null && telemetry.electricEnabled && shutAt(telemetry.speed, was)
    if (shut !== was) useDriving.setState({ shut })
  })
}

/** Whether `app` can't be used now, putting the keyboard away as it shuts. */
export function useShut(app: AppId): boolean {
  const shut = useDriving((state) => state.shut) && PARKED_ONLY.has(app)
  useEffect(() => {
    const { field, detach } = useKeyboard.getState()
    if (shut && field) detach(field.id)
  }, [shut])
  return shut
}
