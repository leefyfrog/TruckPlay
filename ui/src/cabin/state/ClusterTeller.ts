import { useEffect, useRef } from 'react'
import { isInHost, postToHost } from '../../shared/host'
import { useNowPlayingTrack } from '../dashboard/useNowPlaying'
import { useDrive } from '../apps/truck/drive'
import { clusterRoute, clusterTold, tripRows } from './cluster'
import { type ClusterNotice, clusterNotice } from './clusterNotice'
import { useClockStyle } from './hooks'
import { dimmed } from './nightDim'
import { useNotice } from './notice'
import { useCabin, useLive } from './store'
import { useText } from './text'

/** How often it's worked out, ms: each second of a turn coming up, a few times. */
const TOLD_EVERY = 250
/** How long a notification is news, ms: not shown after, the truck's display dark until then. */
const NEWS_FOR = 4000

/** Keeps the cluster told, while there's one: each time something it shows changes. */
export function ClusterTeller() {
  const on = useCabin((state) => state.cluster)
  const trip = useCabin((state) => state.clusterView === 'trip')
  const text = useText()
  const clock = useClockStyle(false)
  const track = useNowPlayingTrack()
  const media = track?.playing ? [track.title, track.by].filter(Boolean).join(' – ') : ''
  const notices = useCabin((state) => state.clusterNotices)
  // Another number each time, a page loaded anew too.
  const news = useRef({ id: Date.now() % 1_000_000_000, at: Number.NEGATIVE_INFINITY, notice: null as ClusterNotice | null })
  const say = (notice: ClusterNotice) => {
    news.current = { id: news.current.id + 1, at: performance.now(), notice }
  }
  const sayIt = useRef(say)
  sayIt.current = say
  // What the screen has to say, and each song as it starts.
  useEffect(
    () =>
      useNotice.subscribe((state, before) => {
        const last = state.notices.at(-1)
        if (last && last.id > (before.notices.at(-1)?.id ?? 0) && !before.notices.includes(last)) sayIt.current(clusterNotice(last.text))
      }),
    [],
  )
  const [song, by] = track?.playing ? [track.title, track.by] : ['', '']
  useEffect(() => {
    if (song) sayIt.current({ icon: 'music', title: song, words: by })
  }, [song, by])
  useEffect(() => {
    if (!on || !isInHost()) return
    let said = ''
    let routed: boolean | null = null
    const tell = () => {
      const words = clusterTold(useLive.getState(), text, clock, media)
      if (routed === false && words.arrival) sayIt.current({ icon: 'route', title: 'Route set', words: `${words.remaining}, ${words.arrival}` })
      // Nothing known of the truck yet: a route it had all along is no news.
      if (useLive.getState().telemetry) routed = words.arrival !== ''
      const { id, at, notice } = news.current
      const told = {
        ...words,
        notice: notices && notice && performance.now() - at < NEWS_FOR ? { id, ...notice } : null,
        trip: trip ? tripRows(useDrive.getState(), useLive.getState().mph, text) : [],
        light: dimmed(1),
      }
      const now = JSON.stringify(told)
      if (now === said) return
      said = now
      postToHost({ type: 'cluster', told })
    }
    tell()
    const timer = window.setInterval(tell, TOLD_EVERY)
    return () => window.clearInterval(timer)
  }, [on, trip, text, clock, media, notices])
  const map = useCabin((state) => state.clusterView === 'map')
  useEffect(() => {
    if (!on || !map || !isInHost()) return
    const tell = ({ route, routeNext } = useLive.getState()) =>
      postToHost({ type: 'clusterRoute', line: clusterRoute(route, routeNext) })
    tell()
    return useLive.subscribe((state, before) => {
      if (state.route !== before.route || state.routeNext !== before.routeNext) tell(state)
    })
  }, [on, map])
  return null
}
