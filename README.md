# TruckPlay

A CarPlay-style screen and a digital dashboard for the trucks of Euro Truck Simulator 2 and American Truck Simulator,
for Windows 10 and 11.

![The dashboard's 16 themes](docs/images/dashboard-themes.png)

**TruckPlay is a changed version of [WestPlay](https://github.com/enes-less/WestPlay) 2.4.1 by enes-less**
(copyright © 2026 WestPlay), changed since December 2026. It isn't WestPlay, and WestPlay's creator has nothing to do
with it: please don't ask them for help with it.

## What it adds to WestPlay 2.4.1

- **Dashboard** on the Scania S and R's Smart Dash: a full map or large gauges, a trip computer and a night view, 16
  themes with a preview of each, start-up sweeps, blind spot lights and notifications.
- **Start-up**: the truck's logo and a hello as it's switched on.
- **Voice assistant** in English, with the microphone you pick.
- **Web radio** and the game's own stations.
- **More apps**: Twitch, Kick, Vimeo, Instagram, Facebook, a clock, tools and games.
- **Maps**: Where To, saved places, voice directions, and gas and rest stops on the way.
- **Lighter**: less work for the processor, the graphics card and memory, and next to none while the game is in the
  background.
- **Bug fixes**: see [FIXES.md](FIXES.md).

Settings, games, the clock and tools lock while you drive.

## Build it

On Windows, with [Node.js 24](https://nodejs.org), [Rust](https://rustup.rs) and, when Rust's installer asks, Visual
Studio's C++ build tools:

    npm install
    cargo build --release -p truckplay-plugin -p truckplay-probe -p truckplay-maps
    npm run build -- --config app/tauri.release.conf.json

The installer is then in `target/release/bundle/nsis`. (`crates/installer` is another, one file with a window of its own:
`tools/setup-files.py` packs a folder for it, named by `TRUCKPLAY_PAYLOAD` as it's built.) Or, on GitHub: **Actions > Build > Run workflow**.

To see the truck's screen in a browser, with no game and no Rust:

    npm install
    npm --prefix ui run dev

then open http://localhost:5173/cabin.html (or http://localhost:5173/ for the window on the PC).

The start-up logos and the hello are in `ui/public/brand-logos`: `scania.png` is drawn white, `man.color.png` keeps its
colours. Without one, TruckPlay writes the maker's name, or a hello of its own.

## Where things are

| To change | Look in |
|---|---|
| Home, sidebar, apps, map | `ui/src/cabin` |
| The window on the PC | `ui/src/companion` |
| The truck's dashboard and its themes | `crates/cluster/src` (`look.rs`) |
| Music services, settings, weather | `crates/host/src` |
| Drawing on the truck's screen (the game's plugin) | `crates/plugin/src` |
| Installing into the game | `crates/setup/src` |
| Building the map from the game | `crates/mapdata/src` |

## Licence

[GNU GPL 3 or later](LICENSE), as WestPlay is. Whoever you give TruckPlay to may have its source, and may change and
share it under the same licence. What others made in it: [notices](THIRD_PARTY_NOTICES.md) and
[licences](THIRD_PARTY_LICENSES.md).

The hello is after ["Animate Macintosh style 'hello'"](https://codepen.io/jonnowitts/pen/NOayyG) by Jonno Witts (MIT).

Not made by, or connected with, SCS Software, Apple, Google, Spotify or any truck maker. Their names and logos
(`ui/public/brand-logos`) are theirs, only there to show which truck you're in, and not under the licence above.
