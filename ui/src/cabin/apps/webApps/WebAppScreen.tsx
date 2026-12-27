import type { ReactNode } from 'react'
import { useAppIcon } from '../../state/hooks'
import { useText } from '../../state/text'
import { PageEngineContext } from '../safari/engine'
import { BackGlyph, CloseGlyph, ReloadGlyph } from '../safari/glyphs'
import { PageDialog, PageList, WebField } from '../safari/SafariApp'
import { WebPage } from '../safari/WebPage'
import {
  addressOf,
  back,
  home,
  pageOf,
  reload,
  resize,
  shownPage,
  signIn,
  signOut,
  useWebApps,
  type WebAppId,
  webAppsEngine,
} from './webApps'
import '../safari/safari.css'
import './webApps.css'

/**
 * Twitch, Kick, Vimeo, Instagram or Facebook: its page fills the app, beside a rail of the app's own colour with what every
 * one of them has: Back, its start, the page smaller and larger, Reload, and the account. In full screen (a video), the
 * page alone.
 */
export function WebAppScreen({ app }: { app: WebAppId }) {
  const text = useText()
  const tab = useWebApps((state) => shownPage(state, app))
  const url = useWebApps((state) => addressOf(state, app, tab))
  const page = useWebApps((state) => state.pages[tab])
  const signingIn = useWebApps((state) => state.signingIn === app)
  const full = !!page?.fullScreen && !signingIn
  return (
    <PageEngineContext value={webAppsEngine}>
      <section
        className={`app-panel safari-app web-app${full ? ' full-screen' : ''}`}
        data-app={app}
        aria-label={text.apps[app]}
      >
        {!full && <Rail app={app} tab={tab} />}
        <div className="sf-content">
          {signingIn ? (
            <SigningIn app={app} />
          ) : page?.failed ? (
            <CantOpen app={app} reason={page.failed} />
          ) : (
            <>
              <WebPage key={tab} tab={tab} url={url} />
              {!page?.painted && <Splash app={app} />}
              <WebField tab={tab} page={page} />
              <PageList tab={tab} list={page?.list} />
            </>
          )}
          <PageDialog />
        </div>
      </section>
    </PageEngineContext>
  )
}

function Rail({ app, tab }: { app: WebAppId; tab: number }) {
  const text = useText()
  const icon = useAppIcon(app)
  const page = useWebApps((state) => state.pages[tab])
  const signedIn = useWebApps((state) => state.signedIn[app] === true)
  const over = tab !== pageOf(app)
  return (
    <nav className="wa-rail" aria-label={text.apps[app]}>
      <button type="button" className="wa-home" aria-label={`${text.apps[app]} home`} onClick={() => home(app)}>
        <img src={icon} alt="" />
      </button>
      <RailButton label={text.safari.back} disabled={!page?.back && !over} onClick={() => back(app)}>
        <BackGlyph />
      </RailButton>
      <RailButton label={page?.loading ? text.safari.stop : text.safari.reload} onClick={() => reload(app)}>
        {page?.loading ? <CloseGlyph /> : <ReloadGlyph />}
      </RailButton>
      <RailButton label={text.safari.zoomIn} onClick={() => resize(app, 1)}>
        <span className="wa-letter">A</span>
      </RailButton>
      <RailButton label={text.safari.zoomOut} onClick={() => resize(app, -1)}>
        <span className="wa-letter small">A</span>
      </RailButton>
      <button
        type="button"
        className={signedIn ? 'wa-account in' : 'wa-account'}
        onClick={() => (signedIn ? signOut(app) : signIn(app))}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="8.2" r="3.9" />
          <path d="M4.6 20c.7-4 3.6-6 7.4-6s6.7 2 7.4 6" />
        </svg>
        <span>{signedIn ? 'Sign out' : 'Sign in'}</span>
      </button>
    </nav>
  )
}

function RailButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  onClick(): void
  children: ReactNode
}) {
  return (
    <button type="button" className="wa-button" aria-label={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  )
}

/** While the service's page comes in: the app's icon, as an app opens on a phone. */
function Splash({ app }: { app: WebAppId }) {
  const icon = useAppIcon(app)
  return (
    <div className="wa-splash" aria-hidden>
      <img src={icon} alt="" />
    </div>
  )
}

/** While its sign-in is open on the PC: the player finishes there. */
function SigningIn({ app }: { app: WebAppId }) {
  const text = useText()
  const icon = useAppIcon(app)
  return (
    <div className="sf-error wa-signing" role="status">
      <img src={icon} alt="" />
      <h2>Finish signing in on your PC</h2>
      <p>{text.apps[app]}’s sign-in is open in a window on your desktop. This closes by itself once you’re signed in.</p>
      <button type="button" className="sf-error-retry" onClick={() => signIn(app)}>
        Show the window
      </button>
    </div>
  )
}

function CantOpen({ app, reason }: { app: WebAppId; reason: string }) {
  const text = useText()
  const icon = useAppIcon(app)
  const offline = reason === 'disconnected' || reason === 'host name not resolved'
  return (
    <div className="sf-error wa-signing">
      <img src={icon} alt="" />
      <h2>{text.apps[app]} didn’t open</h2>
      <p>
        {offline
          ? 'Your PC doesn’t seem to be connected to the internet.'
          : reason === 'timed out'
            ? 'It took too long to answer.'
            : 'Something went wrong on the way. Try again in a moment.'}
      </p>
      <button type="button" className="sf-error-retry" onClick={() => reload(app)}>
        {text.safari.tryAgain}
      </button>
    </div>
  )
}
