/** A notification on the instrument cluster (`truckplay_host::cluster::ToldNotice`): its icon by name
 * (`truckplay_cluster::Icon`), what it's about, and the rest of it. */
export interface ClusterNotice {
  icon: 'bell' | 'music' | 'fuel' | 'rest' | 'route' | 'award' | 'voice' | 'service' | 'speed' | 'weather'
  title: string
  words: string
}

/** What each is about, by the words in it: the first that fits. */
const ABOUT: [ClusterNotice['icon'], RegExp][] = [
  ['award', /^achievement/i],
  ['speed', /slow down|speed|limit is/i],
  ['fuel', /\bfuel|\bgas\b|adblue/i],
  ['rest', /\brest|\bbreak|\bsleep|tired/i],
  ['weather', /\brain|\bfog|\bdark|\bnight/i],
  ['service', /damage|service|engine|tire|brake|trailer/i],
  ['route', /deliver|arriv|route|\bjob|destination/i],
]

/** A notice of the screen's (state/notice.ts) as the cluster shows it: its first sentence large, the rest under it. */
export function clusterNotice(text: string): ClusterNotice {
  const icon = ABOUT.find(([, words]) => words.test(text))?.[0] ?? 'bell'
  const parts = /^([^:]{2,24}): (.+)$/s.exec(text) ?? /^(.+?[.!?]) (.+)$/s.exec(text)
  const title = (parts?.[1] ?? text).trim().replace(/\.$/, '')
  return { icon, title, words: (parts?.[2] ?? '').trim().replace(/\.$/, '') }
}
