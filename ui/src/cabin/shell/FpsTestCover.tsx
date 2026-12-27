import { COUNTED, ROUNDS } from '../apps/tools/fpsMeasure'
import { stopFpsTest, useFpsTest } from '../apps/tools/fpsTest'
import { useLive } from '../state/store'
import './fpsTestCover.css'

/**
 * While the FPS test runs (apps/tools/fpsTest.ts): how far it is, over the map, and for its turns without TruckPlay a
 * black screen. Nothing on that changes while it's up: a change is a frame to draw and to send.
 */
export function FpsTestCover() {
  const running = useFpsTest((state) => state.running)
  const resting = useLive((state) => state.resting)
  if (!running) return null
  // By turns, not by seconds: the words change as little as can be.
  const turn = `${running.turns.length} of ${ROUNDS * 2}`
  return (
    <div className={resting ? 'fps-test resting' : 'fps-test'} role="status">
      <button type="button" onClick={stopFpsTest}>
        <b>{running.held ? 'FPS test: drive on to measure' : resting ? 'Measuring without TruckPlay' : 'Measuring with TruckPlay'}</b>
        <span>{running.held ? 'Press to stop' : `Part ${turn}, ${COUNTED} seconds each. Press to stop`}</span>
      </button>
    </div>
  )
}
