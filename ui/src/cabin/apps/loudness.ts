import { levelOf } from './fade'
import type { MusicPlayer } from './musicWithGame'

/**
 * How loud the music plays beside the volume chosen: a little louder at speed (the Truck app's helper), and quieter
 * while a helper speaks. The volume chosen stays as it is; only what's sent to the player changes, and never during a
 * fade (fade.ts).
 */

let players: readonly MusicPlayer[] = []
let speed = 1
let duck = 1
/** What was last sent, for which player at which volume; `null`: it plays as chosen. */
let sent: { player: MusicPlayer; volume: number; level: number } | null = null
let restore: ReturnType<typeof setTimeout> | undefined

/** The music while a helper speaks, and the longest that lasts if the host never says it has spoken, ms. */
const DUCKED = 0.35
const LONGEST = 9000
/** At speed: from here (m/s) up to here, this much louder. */
const FROM = 30 / 3.6
const TO = 90 / 3.6
const LOUDER = 0.3

/** The share for `metresPerSecond`. */
export function speedShare(metresPerSecond: number): number {
  const along = Math.min(1, Math.max(0, (Math.abs(metresPerSecond) - FROM) / (TO - FROM)))
  // By steps, so a player's told a few times on the way up, not all the time.
  return 1 + LOUDER * (Math.round(along * 6) / 6)
}

export function startLoudness(all: readonly MusicPlayer[]): void {
  players = all
}

/** The music's own again: sends what it's to play at, if that's changed. */
export function adjust(): void {
  const player = players.find((each) => each.playingHere())
  if (!player || levelOf(player.name) !== undefined) {
    sent = null
    return
  }
  const volume = player.volume()
  if (volume === null) return
  const level = Math.min(1, volume * speed * duck)
  if (sent ? sent.player === player && sent.volume === volume && sent.level === level : level === volume) return
  player.sendVolume(level)
  sent = level === volume ? null : { player, volume, level }
}

export function setSpeedShare(share: number): void {
  speed = share
  adjust()
}

export function duckMusic(): void {
  duck = DUCKED
  clearTimeout(restore)
  restore = setTimeout(unduckMusic, LONGEST)
  adjust()
}

export function unduckMusic(): void {
  clearTimeout(restore)
  if (duck === 1) return
  duck = 1
  adjust()
}

/** The music playing here now, paused (a sleep timer): whether there was any. */
export function pauseMusic(): boolean {
  const player = players.find((each) => each.playingHere())
  player?.pauseHere()
  return player !== undefined
}

export const musicPlays = () => players.some((each) => each.playingHere())
