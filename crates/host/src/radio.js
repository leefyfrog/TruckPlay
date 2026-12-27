// TruckPlay: the radio's player (radio.rs), in a WebView of its own hidden under the cabin page: the station playing,
// handed on by the host from an address on this PC, played by one audio element, its sound through the truck's own
// speakers (cab_sound.js, loaded first). A station is live: stopped, nothing of it is kept.
;(() => {
  if (location.hostname !== '127.0.0.1') return
  const post = (message) => window.chrome?.webview?.postMessage(message)
  const audio = new Audio()
  audio.preload = 'auto'
  /** How long after each failure the station is tried again, ms; past the last, it's said to have failed. */
  const AGAIN = [1000, 2000, 4000, 8000, 15000]
  /** No sound for this long while it should play: asked for anew, ms. */
  const STUCK = 15000

  let number = null
  let wanted = false
  let tries = 0
  let failed = false
  let again
  let stuck

  let told = ''
  const tell = () => {
    const playback = number === null ? null : { playing: wanted, loading: wanted && audio.readyState < 3, failed }
    const now = JSON.stringify(playback)
    if (now === told || !playback) return
    told = now
    post({ playback })
  }

  const quiet = () => {
    clearTimeout(again)
    clearTimeout(stuck)
    audio.pause()
    // Let go: the host stops fetching it.
    audio.removeAttribute('src')
    audio.load()
  }
  const ask = () => {
    clearTimeout(again)
    clearTimeout(stuck)
    stuck = setTimeout(retry, STUCK)
    audio.src = `station/${number}/${Date.now()}`
    audio.play().catch(() => {})
    tell()
  }
  const retry = () => {
    if (!wanted) return
    quiet()
    if (tries >= AGAIN.length) {
      wanted = false
      failed = true
      tell()
      return
    }
    again = setTimeout(ask, AGAIN[tries++])
    tell()
  }

  const CONTROLS = {
    play({ number: asked }) {
      // Told again as the page came up: it's at it already.
      if (wanted && asked === number) return
      number = asked
      wanted = true
      failed = false
      tries = 0
      ask()
    },
    pause() {
      wanted = false
      quiet()
      tell()
    },
    volume({ percent }) {
      if (Number.isFinite(percent)) audio.volume = Math.min(1, Math.max(0, percent / 100))
    },
  }

  audio.addEventListener('playing', () => {
    clearTimeout(stuck)
    tries = 0
    tell()
  })
  audio.addEventListener('waiting', () => {
    clearTimeout(stuck)
    if (wanted) stuck = setTimeout(retry, STUCK)
    tell()
  })
  // The station ended or couldn't be played (without one, letting go of the last says so too).
  for (const name of ['ended', 'error']) audio.addEventListener(name, () => audio.hasAttribute('src') && retry())
  audio.addEventListener('canplay', tell)

  const cab = window.truckplayCabSound?.(() => audio, post)
  if (cab) setInterval(() => cab.tick(), 250)
  const CAB = {
    speakers: (data) => cab?.speakers(data.speakers),
    head: (data) => cab?.head(data),
    outside: (data) => cab?.outside(data.on, data.distance),
    equalizer: (data) => cab?.equalizer(data),
    spectrum: (data) => cab?.spectrum(data.on),
  }
  window.chrome?.webview?.addEventListener('message', ({ data }) => {
    if (CAB[data?.action]) CAB[data.action](data)
    else CONTROLS[data?.action]?.(data)
  })
  // The host says again what it told a page not there yet (it opens as the first station is chosen).
  post({ ready: true })
})()
