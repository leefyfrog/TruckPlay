import type { PersistStorage, StorageValue } from 'zustand/middleware'

/**
 * Where the cab's stores keep what survives a restart: the browser's own storage, written only when what's kept has
 * changed. Zustand writes at every change of a store, whatever changed: YouTube's place in a video, told several
 * times a second, had its settings and searches written as often, and a page loading in Safari its whole history.
 */
export function keptStorage<S extends object>(open: () => Storage = () => localStorage): PersistStorage<S> | undefined {
  let storage: Storage
  try {
    storage = open()
  } catch {
    // No storage here (tests): nothing's kept.
    return undefined
  }
  // What's kept under each name now: its fields, and as written.
  const kept = new Map<string, { value: StorageValue<S>; text: string }>()
  return {
    getItem: (name) => {
      const text = storage.getItem(name)
      if (text === null) return null
      return JSON.parse(text) as StorageValue<S>
    },
    setItem: (name, value) => {
      const before = kept.get(name)
      if (before && before.value.version === value.version && sameFields(before.value.state, value.state)) return
      const text = JSON.stringify(value)
      if (before?.text !== text) storage.setItem(name, text)
      kept.set(name, { value, text })
    },
    removeItem: (name) => {
      kept.delete(name)
      storage.removeItem(name)
    },
  }
}

/** The same fields, each the very same value (the stores make a new one for each change). */
function sameFields<S extends object>(a: S, b: S): boolean {
  const [ofA, ofB] = [Object.entries(a), Object.entries(b)]
  return ofA.length === ofB.length && ofB.every(([key, value]) => Object.is(a[key as keyof S], value))
}
