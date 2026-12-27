import { type ReactNode, useEffect, useState } from 'react'
import { CLUSTER_THEME_IDS, CLUSTER_THEMES, type ClusterTheme, type ClusterView } from './host'

/** The cluster's own pictures of its themes (tools/cluster-previews.py): the still ones, and each coming up. */
const picture = (theme: ClusterTheme, view: ClusterView, moving: boolean) =>
  `/cluster-themes/${theme}.${view === 'map' ? 'map' : 'gauges'}${moving ? '' : '.still'}.webp`

/** A theme coming up as it does in the truck: its needles' sweep, its tanks, and a notification on it. It plays once,
 * then rests: nothing's drawn after. Another `turn` plays it again; 0 is its still picture. */
function ClusterPicture({ theme, view, turn }: { theme: ClusterTheme; view: ClusterView; turn: number }) {
  const [playing, setPlaying] = useState<{ of: string; url: string } | null>(null)
  const moving = picture(theme, view, true)
  const wanted = `${moving}${turn}`
  useEffect(() => {
    if (turn === 0) return
    let url: string | null = null
    let shown = true
    // A picture of its own each time: the browser plays one it knows from where it left off.
    fetch(moving)
      .then((answer) => (answer.ok ? answer.blob() : null))
      .then((blob) => {
        if (!blob || !shown) return
        url = URL.createObjectURL(blob)
        setPlaying({ of: `${moving}${turn}`, url })
      })
      .catch(() => {})
    return () => {
      shown = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [moving, turn])
  const source = turn > 0 && playing?.of === wanted ? playing.url : picture(theme, view, false)
  return <img src={source} alt="" width={640} height={240} loading={turn > 0 ? undefined : 'lazy'} />
}

/** The theme chosen, large; pressed, it plays again. */
export function ClusterPreview({ theme, view, className }: { theme: ClusterTheme; view: ClusterView; className: string }) {
  const [turn, setTurn] = useState(1)
  return (
    <button type="button" className={className} aria-label={`Play the ${CLUSTER_THEMES[theme]} preview`} onClick={() => setTurn(turn + 1)}>
      <ClusterPicture theme={theme} view={view} turn={turn} />
    </button>
  )
}

/** All the themes to choose from; the one pressed plays where it is. */
export function ClusterThemes({
  chosen,
  view,
  className,
  choose,
  mark,
}: {
  chosen: ClusterTheme
  view: ClusterView
  className: string
  choose: (theme: ClusterTheme) => void
  /** Beside the chosen one's name. */
  mark?: ReactNode
}) {
  const [pressed, setPressed] = useState<{ theme: ClusterTheme; turn: number } | null>(null)
  return CLUSTER_THEME_IDS.map((theme) => (
    <button
      key={theme}
      type="button"
      role="radio"
      aria-checked={chosen === theme}
      className={className}
      onClick={() => {
        setPressed({ theme, turn: (pressed?.turn ?? 0) + 1 })
        choose(theme)
      }}
    >
      <ClusterPicture theme={theme} view={view} turn={pressed?.theme === theme ? pressed.turn : 0} />
      <span>
        {CLUSTER_THEMES[theme]}
        {chosen === theme && mark}
      </span>
    </button>
  ))
}
