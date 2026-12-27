import { describe, expect, it } from 'vitest'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { keptStorage } from './keptStorage'

function counted() {
  const items = new Map<string, string>()
  let writes = 0
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes++
      items.set(key, value)
    },
    removeItem: (key: string) => void items.delete(key),
  } as unknown as Storage
  return { storage, items, writes: () => writes }
}

describe('what the cab keeps', () => {
  it('is written when it changes, not when something else does', () => {
    const { storage, items, writes } = counted()
    const store = create<{ time: number; volume: number; searches: string[] }>()(
      persist(() => ({ time: 0, volume: 50, searches: [] as string[] }), {
        name: 'test',
        storage: keptStorage<{ volume: number; searches: string[] }>(() => storage),
        partialize: ({ volume, searches }) => ({ volume, searches }),
      }),
    )
    store.setState({ time: 1 })
    const first = writes()
    for (let time = 2; time < 50; time++) store.setState({ time })
    // A new list that says the same is no change either.
    store.setState({ searches: [] })
    expect(writes()).toBe(first)
    store.setState({ volume: 60 })
    expect(writes()).toBe(first + 1)
    expect(JSON.parse(items.get('test')!).state).toEqual({ volume: 60, searches: [] })
  })
})
