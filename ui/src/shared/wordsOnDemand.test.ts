import { describe, expect, it, vi } from 'vitest'
import { wordsOnDemand } from './wordsOnDemand'

describe('wordsOnDemand', () => {
  it('fetches a language once, as it is first asked for', async () => {
    const german = vi.fn(async () => 'Hallo')
    const words = wordsOnDemand({ './de_de.ts': german }, 'Hello')
    expect(words.codes()).toEqual(['de_de', 'en_us'])
    expect(words.now('de_de')).toBe('Hello')
    expect(german).not.toHaveBeenCalled()
    expect(await Promise.all([words.load('de_de'), words.load('de_de')])).toEqual(['Hallo', 'Hallo'])
    expect(words.now('de_de')).toBe('Hallo')
    expect(german).toHaveBeenCalledTimes(1)
  })

  it('has English for a language without words, and never fetches it', async () => {
    const words = wordsOnDemand<string>({}, 'Hello')
    expect(words.has('xx_xx')).toBe(false)
    expect(await words.load('xx_xx')).toBe('Hello')
    expect(await words.load('en_us')).toBe('Hello')
  })

  it('asks again after a language could not be fetched', async () => {
    const answers = [() => Promise.reject(new Error('gone')), () => Promise.resolve('Hallo')]
    const words = wordsOnDemand({ './de_de.ts': () => answers.shift()!() }, 'Hello')
    expect(await words.load('de_de')).toBe('Hello')
    expect(await words.load('de_de')).toBe('Hallo')
  })
})
