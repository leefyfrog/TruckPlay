//! Light mode (the companion's Truck Screen page): TruckPlay kept small for weaker PCs. The page draws its glass flat, its
//! map at half the frames and without 3D buildings (ui: `light`); here, fewer frames go to the game ([`frame_interval`]),
//! the host looks round less often ([`pause`]), the browsers not on the screen give back memory (webview.rs `show`), and
//! the truck's speakers are placed by plain panning, not the browser's 3D sound (cab_sound.js).

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::time::Duration;

use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL, ICoreWebView2_19,
    ICoreWebView2Controller,
};
use windows::core::Interface;

static ON: AtomicBool = AtomicBool::new(false);
/// The frames a second the player chose (0: none).
static FPS: AtomicU32 = AtomicU32::new(0);
/// YouTube's ads let in (settings `block_ads` off).
static ADS: AtomicBool = AtomicBool::new(false);

/// The game short of frames ([`Strain`]).
static STRAIN: AtomicBool = AtomicBool::new(false);
/// Nothing happens on the screen ([`calm`]).
static CALM: AtomicBool = AtomicBool::new(false);
/// The player is in another window ([`crate::focus`]).
static AWAY: AtomicBool = AtomicBool::new(false);
/// From one of the resting screen's frames to the next: 2 a second (ui: state/calm.ts has the same).
const CALM_FRAME: Duration = Duration::from_millis(500);

/// The settings, applied.
pub fn apply(settings: &crate::settings::Settings) {
    set(settings.graphics.light);
    FPS.store(settings.graphics.fps.map_or(0, |fps| fps.clamp(20, 60)), Ordering::Release);
    ADS.store(!settings.options.block_ads, Ordering::Release);
}

fn set(on: bool) {
    if ON.swap(on, Ordering::AcqRel) != on {
        crate::log!("light mode {}", if on { "on" } else { "off" });
    }
}

pub fn on() -> bool {
    ON.load(Ordering::Acquire)
}

/// The least between two frames sent to the game: 60 a second; in light mode 40, above the map's 30 so each of its
/// frames still goes out as it comes.
pub fn frame_interval() -> Duration {
    if CALM.load(Ordering::Acquire) {
        return CALM_FRAME;
    }
    let fps = match FPS.load(Ordering::Acquire) {
        0 if is_moving() => crate::capture::MAX_FPS,
        0 if STRAIN.load(Ordering::Acquire) => 24,
        0 if on() => 40,
        0 => crate::capture::MAX_FPS,
        chosen => chosen,
    };
    Duration::from_micros(1_000_000 / u64::from(fps))
}

/// How long the host rests between two looks round. Windows wakes it as often as this for as long as TruckPlay runs: with
/// no game (`game` false) there's no mouse to follow nor frame to hand over on time, and 40 times a second does (the
/// game itself is looked for 5 times a second).
pub fn pause(game: bool) -> Duration {
    Duration::from_millis(match (game, on()) {
        (false, _) => 25,
        // Nothing to hand over; the game in front again is seen within this.
        _ if AWAY.load(Ordering::Acquire) => 30,
        // Still quick enough for the key that wakes it: a frame of the game's at most.
        _ if CALM.load(Ordering::Acquire) => 12,
        (true, true) => 4,
        (true, false) => 1,
    })
}

/// The memory a page not looked at may keep: the companion's window behind the game (`resting`), its page's scripts going
/// on. An older WebView2 has no such thing: as it was.
pub fn rest_window(controller: &ICoreWebView2Controller, resting: bool) {
    // SAFETY: the window's own controller, live in this call, on its thread (the caller's); plain values.
    unsafe {
        let Ok(webview) = controller.CoreWebView2().and_then(|webview| webview.cast::<ICoreWebView2_19>()) else {
            return;
        };
        let _ = webview.SetMemoryUsageTargetLevel(if resting && !crate::pc::has_memory() {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        });
    }
}

/// For the players' pages: whether their sound is to be placed the light way, and YouTube's ads let in.
pub fn script() -> String {
    format!("window.truckplayLight = {}; window.truckplayAds = {}", on(), ADS.load(Ordering::Acquire))
}

/// Nothing happens on the truck's screen (the page's word: ui state/rest.ts), or something does again: 2 frames a second
/// go to the game meanwhile, and the host looks round less often.
pub fn calm(on: bool) {
    CALM.store(on, Ordering::Release);
}

/// The game is short of frames, or has them again: with the frame rate left to TruckPlay, fewer are sent meanwhile.
pub fn strain(on: bool) {
    STRAIN.store(on, Ordering::Release);
}

pub fn strained() -> bool {
    STRAIN.load(Ordering::Acquire)
}

/// The player is in another window, or back in the game: no frame at all goes to it meanwhile.
pub fn set_away(on: bool) {
    AWAY.store(on, Ordering::Release);
}

pub fn away() -> bool {
    AWAY.load(Ordering::Acquire)
}

/// The screen changes (an app opening: ui state/launch.ts), or is done: every frame of that goes to the game, but for a
/// player who chose fewer, however few do otherwise. Done by itself after a second, should the page never say.
pub fn moving(on: bool) {
    let until = if on { since_start() + MOVING_MOST } else { 0 };
    MOVING_UNTIL.store(until, Ordering::Release);
}

const MOVING_MOST: u64 = 1000;
static MOVING_UNTIL: AtomicU64 = AtomicU64::new(0);

/// Milliseconds since this was first asked.
fn since_start() -> u64 {
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    START.get_or_init(std::time::Instant::now).elapsed().as_millis() as u64
}

fn is_moving() -> bool {
    let until = MOVING_UNTIL.load(Ordering::Acquire);
    until != 0 && since_start() < until
}

/// Whether the game is short of frames, from its rate each second: under [`SHORT`] for a while, until it's been over
/// [`ENOUGH`] for longer (between the two it stays as it is, so it doesn't go to and fro).
#[derive(Debug, Default)]
pub struct Strain {
    on: bool,
    seconds: u32,
}

const SHORT: f32 = 38.0;
const ENOUGH: f32 = 48.0;
const SHORT_FOR: u32 = 8;
const ENOUGH_FOR: u32 = 25;

impl Strain {
    pub fn on(&self) -> bool {
        self.on
    }

    /// Another second, the game at `rate` frames in it: whether that changed it.
    pub fn second(&mut self, rate: f32) -> bool {
        let toward = if self.on { rate > ENOUGH } else { rate < SHORT };
        self.seconds = if toward { self.seconds + 1 } else { 0 };
        if self.seconds < if self.on { ENOUGH_FOR } else { SHORT_FOR } {
            return false;
        }
        (self.on, self.seconds) = (!self.on, 0);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_calm_screen_gets_two_frames_a_second_until_it_wakes() {
        let awake = frame_interval();
        calm(true);
        assert_eq!(frame_interval(), CALM_FRAME);
        calm(false);
        assert_eq!(frame_interval(), awake);
    }

    #[test]
    fn eases_off_only_while_the_game_is_short_of_frames() {
        let mut strain = Strain::default();
        // One stutter, or a game that has enough: nothing.
        assert!(!strain.second(20.0) && !strain.second(60.0));
        assert!((0..100).all(|_| !strain.second(45.0)));
        // Short of them for a while.
        assert_eq!((0..SHORT_FOR).filter(|_| strain.second(30.0)).count(), 1);
        assert!(strain.on());
        // A little better isn't enough yet; well over, for longer, is.
        assert!((0..100).all(|_| !strain.second(45.0)));
        assert_eq!((0..ENOUGH_FOR).filter(|_| strain.second(60.0)).count(), 1);
        assert!(!strain.on());
    }
}
