import { type MusicPlayer, pauseMusicWithGame } from '../musicWithGame'
import { pauseNow, playingNow, resumeNow, sendVolume, setVolume, skip, useRadio } from './radio'

/** The radio as one of the cab's players (musicWithGame.ts, oneAtATime.ts, keybinds.ts). */
export const radioPlayer: MusicPlayer = {
  name: 'radio',
  playingHere: playingNow,
  pauseHere: pauseNow,
  resumeHere: resumeNow,
  volume: () => useRadio.getState().volume,
  sendVolume,
  setVolume,
  skip,
  // Started: its sound come.
  subscribe: (changed) =>
    useRadio.subscribe((state, before) => {
      const sounding = (playback: typeof state.playback) => Boolean(playback?.playing && !playback.loading)
      changed(sounding(state.playback) && !sounding(before.playback))
    }),
}

export function pauseRadioWithGame(): () => void {
  return pauseMusicWithGame(radioPlayer)
}
