import { create } from 'zustand'

/** What's said over the map for a moment: that the game took a change of the route, or why nothing came of a press. */
export const useConfirmation = create<{ said: { text: string; id: number } | null }>()(() => ({ said: null }))

let nextId = 1

export function say(text: string) {
  useConfirmation.setState({ said: { text, id: nextId++ } })
}
