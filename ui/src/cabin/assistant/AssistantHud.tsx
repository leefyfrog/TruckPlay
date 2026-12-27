import { useEffect } from 'react'
import { useMapData } from '../maps/mapData'
import { useClockStyle } from '../state/hooks'
import { tellAssistant, useAssistant } from './assistant'
import './assistantHud.css'

/** The voice assistant, while it's in use: a glass card at the top of the apps, with a microphone, what it heard and
 * what it says. */
export function AssistantHud() {
  const { shown, phase, heard, text } = useAssistant()
  const map = useMapData()
  const clock = useClockStyle()
  useEffect(() => tellAssistant({ map: map ?? null, clock }), [map, clock])
  return (
    <div className={shown ? 'assistant-hud shown' : 'assistant-hud'} aria-hidden={!shown} role="status">
      <div className="assistant-card glass">
        <span className={`assistant-mic ${phase}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
            <path
              d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </span>
        <span className="assistant-text">
          {phase === 'answer' && heard && <small>{heard}</small>}
          {text}
        </span>
      </div>
    </div>
  )
}
