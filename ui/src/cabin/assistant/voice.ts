import { isInHost, postToHost } from '../../shared/host'
import { duckMusic } from '../apps/loudness'
import { notify } from '../state/notice'
import { assistantBusy } from './assistant'
import { NOBODY } from './nobody'

/** Says `text` aloud (the helpers, a timer), the music lower meanwhile, and shows it too unless told not to; `false`
 * while the assistant is at it. */
export function sayAloud(text: string, show = true): boolean {
  if (assistantBusy()) return false
  if (show) notify(text)
  if (isInHost()) {
    duckMusic()
    postToHost({ type: 'assistant', command: { say: { id: NOBODY, text, always: true } } })
  }
  return true
}
