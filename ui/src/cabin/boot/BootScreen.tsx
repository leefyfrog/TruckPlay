import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { postToHost } from '../../shared/host'
import type { PowerPhase } from '../state/power'
import { useLive } from '../state/store'
import { logoBrands } from './brand'
import './boot.css'

/**
 * Full-screen boot visuals for the power phases before `on` (see state/power.ts):
 * - `splash`: the truck's own boot screen, its brand logo on black.
 * - `connecting`: "hello", written by hand, and TruckPlay's name.
 * - `off`: black (the game hides the screen anyway while the electrics are off).
 */
export function BootScreen({ phase }: { phase: Exclude<PowerPhase, 'on'> }) {
  // Read before it's needed: written from its first moment.
  useEffect(() => void drawing(), [])
  return (
    <div className={`boot boot-${phase}`} aria-hidden>
      {phase === 'splash' && <BrandSplash />}
      {phase === 'connecting' && <Hello />}
    </div>
  )
}

interface LogoSource {
  src: string
  /** Shown in its own colours; otherwise drawn as a white silhouette, like most truck boot screens. */
  color: boolean
}

/**
 * Files tried in order for a truck's logo, named by brand id (its own, then the game's brand a modded truck
 * is a version of: `logoBrands`): `scania.color.png` keeps its colours (for logos whose detail is colour,
 * like Scania's griffin); `daf.svg` or `daf.png` is drawn white.
 */
function logoSources(brandId: string, brand: string): LogoSource[] {
  return logoBrands(brandId, brand).flatMap((id) => [
    { src: `/brand-logos/${id}.color.svg`, color: true },
    { src: `/brand-logos/${id}.color.png`, color: true },
    { src: `/brand-logos/${id}.svg`, color: false },
    { src: `/brand-logos/${id}.png`, color: false },
  ])
}

/**
 * The truck brand's logo. Logos are their makers' trademarks, and in `public/brand-logos`; when a brand has none, its name is shown as a wordmark instead.
 */
function BrandSplash() {
  const truck = useLive((state) => state.truck)
  const [attempt, setAttempt] = useState(0)
  // For the host's startup log: the moment the logo is on the page.
  useEffect(() => {
    if (truck) postToHost({ type: 'startup', stage: 'truck logo shown' })
  }, [truck])
  if (!truck) return null

  const sources = logoSources(truck.brandId, truck.brand)
  return (
    <div className="boot-brand">
      {attempt < sources.length ? (
        <img
          key={sources[attempt].src}
          className={sources[attempt].color ? 'boot-brand-logo color' : 'boot-brand-logo'}
          src={sources[attempt].src}
          alt=""
          onError={() => setAttempt((current) => current + 1)}
        />
      ) : (
        <span className="boot-brand-wordmark">{truck.brand}</span>
      )}
    </div>
  )
}

/** "hello", as one stroke of a pen: a hand of TruckPlay's own. */
const HELLO =
  'M2.4 -8.0C17.3 -28.7 32.3 -47.7 47.0 -70.0C63.2 -94.7 85.1 -126.4 95.0 -150.0C102.0 -166.9 111.3 -190.2 106.8 -196.0C104.0 -199.6 94.2 -199.4 88.8 -196.0C79.8 -190.3 74.3 -167.7 67.0 -150.0C57.6 -127.2 48.1 -95.6 39.0 -70.0C30.6 -46.4 13.3 -2.6 14.6 -2.0C15.7 -1.5 28.7 -35.0 39.0 -50.0C49.7 -65.7 69.7 -95.3 78.2 -94.0C83.9 -93.1 88.7 -79.4 89.0 -70.0C89.4 -56.8 71.4 -35.0 70.6 -22.0C70.1 -13.4 71.5 -1.8 76.0 0.0C81.7 2.2 98.0 -12.9 106.0 -20.0C112.5 -25.7 114.7 -32.0 121.4 -38.0C130.4 -46.0 147.1 -53.2 156.6 -62.0C164.6 -69.4 175.4 -78.8 175.8 -86.0C176.1 -91.5 170.9 -100.1 166.3 -101.0C159.8 -102.2 145.5 -89.2 138.0 -80.0C129.9 -70.0 122.4 -54.8 120.6 -42.0C118.9 -30.1 119.4 -12.4 125.8 -6.0C131.3 -0.5 143.5 -0.1 152.6 -2.0C163.8 -4.4 178.9 -16.5 187.2 -24.0C193.1 -29.3 194.3 -32.7 200.0 -40.0C211.7 -55.0 238.5 -86.3 253.0 -110.0C266.2 -131.7 281.6 -157.9 284.8 -176.0C286.8 -187.6 285.9 -204.6 281.8 -206.0C277.0 -207.6 263.0 -189.6 254.8 -176.0C242.4 -155.5 231.3 -117.2 223.0 -90.0C215.8 -66.2 204.1 -38.1 206.6 -22.0C208.1 -12.2 213.4 -1.6 220.0 0.0C228.1 2.0 245.7 -12.3 254.0 -20.0C260.5 -26.0 261.7 -31.4 268.0 -40.0C279.9 -56.3 306.5 -86.3 321.0 -110.0C334.2 -131.7 349.6 -157.9 352.8 -176.0C354.8 -187.6 353.9 -204.6 349.8 -206.0C345.0 -207.6 331.0 -189.6 322.8 -176.0C310.4 -155.5 299.3 -117.2 291.0 -90.0C283.8 -66.2 272.1 -38.1 274.6 -22.0C276.1 -12.2 281.4 -1.6 288.0 0.0C296.1 2.0 312.8 -12.1 322.0 -20.0C330.1 -27.0 333.4 -35.1 341.2 -44.0C352.0 -56.3 371.7 -75.5 381.8 -86.0C387.9 -92.3 397.2 -99.7 396.3 -101.0C395.1 -102.7 373.6 -95.7 364.4 -88.0C353.4 -78.8 341.1 -60.7 337.8 -46.0C334.7 -32.3 335.4 -8.4 342.9 -3.0C349.6 1.8 367.4 -3.3 377.0 -10.0C388.7 -18.2 401.1 -38.7 404.2 -54.0C407.1 -68.2 396.1 -97.6 397.4 -98.0C398.1 -98.2 399.0 -87.2 403.2 -84.0C409.6 -79.2 426.7 -79.6 438.0 -80.0C448.9 -80.4 459.2 -84.0 469.8 -86.0'

/** A drawing made of pen strokes. */
interface Strokes {
  viewBox: string
  transform?: string
  paths: string[]
  width: number
}

const OWN: Strokes = { viewBox: '-12 -220 495 234', paths: [HELLO], width: 11 }

let read: Promise<Strokes> | undefined

/** The player's own "hello" (`brand-logos/hello.svg`), its strokes in the order they're written, or TruckPlay's hand. */
function drawing(): Promise<Strokes> {
  read ??= fetch('/brand-logos/hello.svg')
    .then((answer) => (answer.ok ? answer.text() : ''))
    .then((text) => {
      const svg = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
      const found = [...svg.querySelectorAll('path')]
      const viewBox = svg.getAttribute('viewBox')
      if (!viewBox || !found.length) return OWN
      return {
        viewBox,
        transform: svg.querySelector('g')?.getAttribute('transform') ?? undefined,
        paths: found.map((path) => path.getAttribute('d') ?? ''),
        width: Number(found[0].getAttribute('stroke-width')) || 1,
      }
    })
    .catch(() => OWN)
  return read
}

/** How long it's written for, and when the pen comes down (boot.css has the rest of the times). */
const WRITING_MS = 1500
const PEN_DOWN_MS = 100

/** "hello" written on the screen, TruckPlay's name under it once it's done. */
function Hello() {
  const [strokes, setStrokes] = useState<Strokes>()
  const group = useRef<SVGGElement>(null)
  useEffect(() => {
    let shown = true
    void drawing().then((found) => shown && setStrokes(found))
    return () => {
      shown = false
    }
  }, [])

  // One pen for all of them: each stroke starts as the one before it ends, and the pen slows only into the last.
  useLayoutEffect(() => {
    const paths = [...(group.current?.children ?? [])] as SVGPathElement[]
    const lengths = paths.map((path) => path.getTotalLength())
    const all = lengths.reduce((sum, length) => sum + length, 0)
    let before = 0
    const playing = paths.map((path, at) => {
      const length = lengths[at]
      const steps = 24
      const frames = Array.from({ length: steps + 1 }, (_, step) => {
        const drawn = Math.min(Math.max(pen(step / steps) * all - before, 0), length)
        // Not even its round end shows before the pen is there.
        return { strokeDashoffset: length - drawn, opacity: drawn > 0 ? 1 : 0 }
      })
      before += length
      path.style.strokeDasharray = `${length} ${length * 2}`
      return path.animate(frames, { duration: WRITING_MS, delay: PEN_DOWN_MS, fill: 'both' })
    })
    return () => playing.forEach((one) => one.cancel())
  }, [strokes])

  return (
    <div className="boot-hello">
      <svg viewBox={strokes?.viewBox ?? OWN.viewBox} aria-hidden>
        <g ref={group} transform={strokes?.transform} strokeWidth={strokes?.width}>
          {strokes?.paths.map((path) => (
            <path key={path} d={path} />
          ))}
        </g>
      </svg>
      <span className="boot-hello-name">
        <img src="/truckplay.png" alt="" />
        TruckPlay
      </span>
    </div>
  )
}

/** How much is written, of 1, at a moment of its time: off gently, steady, and slowing into the end. */
function pen(time: number): number {
  return time < 0.5 ? 2 * time * time : 1 - 2 * (1 - time) * (1 - time)
}
