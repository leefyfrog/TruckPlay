import { useEffect } from 'react'
import { useAssistant } from '../assistant/assistant'
import { dismiss, useNotice } from '../state/notice'
import '../assistant/assistantHud.css'

/** How long a notice stays, ms: the longer the text, the longer. */
const showing = (text: string) => Math.min(12_000, 3500 + text.length * 50)

/** The notices, one at a time, where the assistant's card comes (it goes first). Pressed, one goes. */
export function NoticeHud() {
  const notice = useNotice((state) => state.notices[0])
  const busy = useAssistant((state) => state.shown)
  useEffect(() => {
    if (!notice || busy) return
    const timer = setTimeout(() => dismiss(notice.id), showing(notice.text))
    return () => clearTimeout(timer)
  }, [notice, busy])
  const shown = notice !== undefined && !busy
  return (
    <div className={shown ? 'assistant-hud shown' : 'assistant-hud'} aria-hidden={!shown} role="status">
      <button
        type="button"
        className="assistant-card glass notice-card"
        tabIndex={shown ? 0 : -1}
        onClick={() => notice && dismiss(notice.id)}
      >
        <span className="assistant-mic">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15ZM10 21h4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className="assistant-text">{notice?.text}</span>
      </button>
    </div>
  )
}
