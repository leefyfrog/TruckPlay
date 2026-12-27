import { create } from 'zustand'

/** A word at the top of the screen (shell/NoticeHud.tsx): a timer done, a helper's warning, an achievement. */
export interface Notice {
  id: number
  text: string
}

export const useNotice = create<{ notices: Notice[] }>()(() => ({ notices: [] }))

/** The most waiting: older ones go. */
const MOST = 4
let last = 0

export function notify(text: string): void {
  const id = ++last
  useNotice.setState(({ notices }) => ({ notices: [...notices, { id, text }].slice(-MOST) }))
}

export function dismiss(id: number): void {
  useNotice.setState(({ notices }) => ({ notices: notices.filter((notice) => notice.id !== id) }))
}
