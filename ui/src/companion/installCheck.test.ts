import { describe, expect, it } from 'vitest'
import { checklist, CONNECTS_WITHIN, type InstallCheck } from './installCheck'

const good: InstallCheck = {
  missingFiles: [],
  games: [{ kind: 'ets2', dir: 'C:\\ETS2', plugin: 'current', screens: 'current', otherApp: false, radio: true }],
  speech: true,
  microphone: true,
}
const status = { gameConnected: true, gameElevated: false, map: { state: 'ready' as const }, error: null }
const bad = (...args: Parameters<typeof checklist>) =>
  checklist(...args)
    .filter((item) => item.state === 'bad')
    .map(({ id }) => id)

describe('the installation checklist', () => {
  it('ticks everything on a good install', () => {
    expect(checklist(good, status, 5000).every(({ state }) => state === 'ok')).toBe(true)
  })
  it('warns of a plugin of another build, and of screens gone, both put right by reinstalling', () => {
    const check = { ...good, games: [{ ...good.games[0], plugin: 'different' as const, screens: 'missing' as const }] }
    expect(bad(check, status, null)).toEqual(['ets2-plugin', 'ets2-screens'])
    expect(checklist(check, status, null).filter((item) => item.reinstall)).toHaveLength(2)
  })
  it('says when files are gone, or no game is set up', () => {
    expect(bad({ ...good, missingFiles: ['truckplay.dll'] }, status, null)).toEqual(['files'])
    expect(bad({ ...good, games: [] }, null, null)).toEqual(['game'])
  })
  it('warns of a game running without TruckPlay only once it had time to start', () => {
    const away = { ...status, gameConnected: false }
    expect(bad(good, away, null)).toEqual([])
    expect(bad(good, away, 5000)).toEqual([])
    expect(bad(good, away, CONNECTS_WITHIN)).toEqual(['link'])
  })
  it('has no warning for what only the assistant or the radio needs', () => {
    const check = { ...good, speech: false, microphone: false, games: [{ ...good.games[0], radio: false }] }
    expect(bad(check, status, null)).toEqual([])
    expect(checklist(check, status, null).filter(({ state }) => state === 'warn')).toHaveLength(3)
  })
})
