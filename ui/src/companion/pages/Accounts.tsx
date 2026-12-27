import { useState } from 'react'
import type { WebAppId } from '../../cabin/apps/webApps/webApps'
import { type Service, type SignedIn, useWebAppsSignedIn } from '../accounts'
import type { Note, Words } from '../onboarding/words'
import { Button, Checking, Group, Panel, Row } from '../room/parts'
import { banner, useSignOut, useWords } from '../room/room'
import { GLOW, useScreenAt } from '../room/screen'
import type { AppId } from '../../cabin/state/apps'
import {
  type HostStatus,
  appleMusicSignIn,
  appleMusicSignOut,
  spotifySignIn,
  spotifySignOut,
  youtubeSignIn,
  youtubeSignOut,
  webAppSignIn,
  webAppSignOut,
} from '../useHostStatus'
import type { PageProps } from './page'

/** Each service: its name, its app on the screen, its sign-in and sign-out, and what its status says. */
const SERVICES: Record<
  Service,
  {
    name: string
    app: AppId
    glow: string
    signIn(): Promise<void>
    signOut(): Promise<void>
    signingIn(status: HostStatus | null): boolean
    /** Its words while signing in (YouTube's are the accounts' own). */
    words(words: Words): { finishInWindow: string; signingIn: Note }
  }
> = {
  youtube: {
    name: 'YouTube',
    app: 'youtube',
    glow: GLOW.youtube,
    signIn: youtubeSignIn,
    signOut: youtubeSignOut,
    signingIn: (status) => status?.youtubeSigningIn ?? false,
    words: (words) => words.accounts,
  },
  spotify: {
    name: 'Spotify',
    app: 'spotify',
    glow: GLOW.spotify,
    signIn: spotifySignIn,
    signOut: spotifySignOut,
    signingIn: (status) => status?.spotifySigningIn ?? false,
    words: (words) => words.spotify,
  },
  appleMusic: {
    name: 'Apple Music',
    app: 'music',
    glow: GLOW.music,
    signIn: appleMusicSignIn,
    signOut: appleMusicSignOut,
    signingIn: (status) => status?.appleMusicSigningIn ?? false,
    words: (words) => words.appleMusic,
  },
}

const ORDER: Service[] = ['youtube', 'spotify', 'appleMusic']

/**
 * The services TruckPlay plays from, each signed in (in its own window, on the desktop) or not. TruckPlay only
 * ever knows whether it is. On the room's screen, the app of the service the pointer is on.
 */
export function Accounts({ status, cw, signedIn }: PageProps) {
  const words = useWords()
  const [shown, setShown] = useState<Service>('youtube')
  const signingIn = ORDER.find((service) => SERVICES[service].signingIn(status)) ?? null
  const service = SERVICES[signingIn ?? shown]
  const web = useWebAppsSignedIn(status)
  const webSigningIn = status?.webApps?.signingIn ?? null
  const [webShown, setWebShown] = useState<WebAppId | null>(null)
  const webApp = signingIn ? null : (webSigningIn ?? webShown)
  useScreenAt(
    webApp ?? service.app,
    webApp ? GLOW.youtube : service.glow,
    signingIn ? banner(service.words(words).signingIn, true) : null,
  )
  return (
    <Panel place="page" title={cw.accounts.title} sub={cw.accounts.sub}>
      <Group place={4}>
        {ORDER.map((each) => (
          <Account
            key={each}
            service={each}
            status={status}
            signedIn={signedIn}
            hover={() => {
              setWebShown(null)
              setShown(each)
            }}
          />
        ))}
      </Group>
      <Group place={5}>
        {WEB.map(([app, name]) => (
          <WebAccount
            key={app}
            app={app}
            name={name}
            signedIn={web[app] === true}
            signingIn={webSigningIn === app}
            hover={() => setWebShown(app)}
          />
        ))}
      </Group>
    </Panel>
  )
}

const WEB: [WebAppId, string][] = [
  ['twitch', 'Twitch'],
  ['kick', 'Kick'],
  ['vimeo', 'Vimeo'],
  ['instagram', 'Instagram'],
  ['facebook', 'Facebook'],
]

/** A web app (Twitch and the rest): signed in or not, and its button. */
function WebAccount({
  app,
  name,
  signedIn,
  signingIn,
  hover,
}: {
  app: WebAppId
  name: string
  signedIn: boolean
  signingIn: boolean
  hover(): void
}) {
  const words = useWords()
  const w = words.accounts
  const signOut = useSignOut(signedIn, () => webAppSignOut(app))
  return (
    <Row
      title={name}
      detail={signingIn ? `Finish signing in in the ${name} window` : signedIn ? w.signedIn : w.notSignedIn}
      hover={hover}
      accessory={
        signedIn && !signingIn ? (
          <Button glass small busy={signOut.signingOut} onClick={signOut.start}>
            {w.signOut}
          </Button>
        ) : (
          <Button glass small busy={signingIn} onClick={() => webAppSignIn(app)}>
            {w.signIn}
          </Button>
        )
      }
    />
  )
}

/** A service: signed in or not (as last known; found out as the companion opened if never known), and its
 * button. */
function Account({
  service,
  status,
  signedIn: all,
  hover,
}: {
  service: Service
  status: HostStatus | null
  signedIn: SignedIn
  hover(): void
}) {
  const words = useWords()
  const w = words.accounts
  const s = SERVICES[service]
  const known = all[service]
  const signedIn = known ?? false
  const signingIn = s.signingIn(status)
  const checking = known === null
  const signOut = useSignOut(signedIn, s.signOut)
  return (
    <Row
      title={s.name}
      detail={checking ? undefined : signingIn ? s.words(words).finishInWindow : signedIn ? w.signedIn : w.notSignedIn}
      hover={hover}
      accessory={
        checking ? (
          <Checking />
        ) : signedIn ? (
          <Button glass small busy={signOut.signingOut} onClick={signOut.start}>
            {w.signOut}
          </Button>
        ) : (
          <Button glass small busy={signingIn} onClick={() => s.signIn()}>
            {w.signIn}
          </Button>
        )
      }
    />
  )
}
