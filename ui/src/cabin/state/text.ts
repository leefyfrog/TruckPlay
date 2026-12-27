import { type Language, languageOf, STRINGS, type Strings } from './strings'
import { useLive } from './store'

export type { Language, Strings } from './strings'

/** The cabin's language: English, whatever the game's is, or another one chosen in the companion. */
export function useLanguage(): Language {
  return languageOf(useLive((state) => state.chosenLanguage))
}

/** The cabin's words, in its language. */
export function useText(): Strings {
  return STRINGS.use(useLanguage())
}

/** Google's own tags where they aren't a locale's language alone (YouTube's and YouTube Music's `hl`). */
const GOOGLE_LANGUAGES: Record<string, string> = {
  'en-GB': 'en-GB',
  'es-419': 'es-419',
  'fr-CA': 'fr-CA',
  'pt-PT': 'pt-PT',
  'zh-Hans-CN': 'zh-CN',
  'zh-Hant-TW': 'zh-TW',
  'sr-Latn-RS': 'sr-Latn',
  'nb-NO': 'no',
}

/** The language YouTube and YouTube Music are asked to answer in, for the cabin's locale (`de-DE`: `de`,
 * `pt-PT`: `pt-PT`, `zh-Hant-TW`: `zh-TW`). Apple Music is asked in the locale itself. */
export function googleLanguage(locale: string): string {
  return GOOGLE_LANGUAGES[locale] ?? locale.split('-')[0]
}
