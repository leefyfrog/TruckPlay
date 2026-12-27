import { useEffect, useSyncExternalStore } from 'react'

/** A page's words in every language, each language's fetched as it's first spoken (English is always there). */
export interface WordsOnDemand<T> {
  /** Whether there are words in the language `code`. */
  has(code: string): boolean
  /** The languages there are words in, sorted. */
  codes(): string[]
  /** `code`'s words, once `load` has them (English until then, and for a language without). */
  now(code: string): T
  /** `code`'s words, fetched if they weren't yet. English if they can't be. */
  load(code: string): Promise<T>
  /** `code`'s words in a component. While they're on their way: the ones last shown, not English between. */
  use(code: string): T
}

/**
 * The words in `files` (from `import.meta.glob`, by `./xx_yy.ts`), with English there from the start. All 43
 * languages were a third of the cabin's code and over half of the companion's, read in at every start for one of
 * them to be used.
 */
export function wordsOnDemand<T>(files: Record<string, () => Promise<T>>, english: T): WordsOnDemand<T> {
  const ENGLISH = 'en_us'
  const fetchers = new Map(Object.entries(files).map(([path, fetcher]) => [path.slice(2, -3), fetcher]))
  const loaded = new Map<string, T>([[ENGLISH, english]])
  const coming = new Map<string, Promise<T>>()
  const listeners = new Set<() => void>()
  let shown = english

  const has = (code: string) => loaded.has(code) || fetchers.has(code)

  function load(code: string): Promise<T> {
    const words = loaded.get(code)
    if (words) return Promise.resolve(words)
    const fetcher = fetchers.get(code)
    if (!fetcher) return Promise.resolve(english)
    let promise = coming.get(code)
    if (!promise) {
      promise = fetcher().then(
        (fetched) => {
          loaded.set(code, fetched)
          coming.delete(code)
          for (const listener of listeners) listener()
          return fetched
        },
        () => {
          // Asked for again the next time it's needed.
          coming.delete(code)
          return english
        },
      )
      coming.set(code, promise)
    }
    return promise
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  function use(code: string): T {
    const words = useSyncExternalStore(subscribe, () => (has(code) ? loaded.get(code) : english))
    useEffect(() => {
      if (words) shown = words
      else void load(code)
    }, [words, code])
    return words ?? shown
  }

  return {
    has,
    codes: () => [...new Set([ENGLISH, ...fetchers.keys()])].sort(),
    now: (code) => loaded.get(code) ?? english,
    load,
    use,
  }
}
