import type { AppId } from '../state/apps'
import { useShut } from '../state/driving'
import { useLive } from '../state/store'
import { useText } from '../state/text'
import './drivingCover.css'

/** Over an app that's only for standing still, while the truck drives (state/driving.ts). */
export function DrivingCover({ app }: { app: AppId }) {
  const shut = useShut(app)
  const text = useText()
  const mph = useLive((state) => state.mph)
  if (!shut) return null
  return (
    <div className="app-panel driving-cover" role="status">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <h2>{text.apps[app]} isn’t available while driving</h2>
      <p>Slow down below {mph ? '5 mph' : '8 km/h'} and it opens again, as you left it.</p>
    </div>
  )
}
