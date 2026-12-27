//! TruckPlay's instrument cluster (`truckplay_cluster`), over the truck's own dashboard display: drawn here from what the
//! plugin says of the truck and what the page says of the route and the music, and handed to the game as the screen's
//! frames are, in a texture of its own.
//!
//! On a thread of its own, and only while the game draws the display (the driver in the cab, the mod in): each part of the
//! picture only as something on it changes, and only that part handed on. The needles glide, drawn often; the map under
//! them, dearer, as the truck has moved enough to tell.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use truckplay_cluster::{Blind, Eye, Fit, HEIGHT, Icon, LOOKS, Layout, Look, Needles, Next, Notice, Painter, SWEEP_TIME, Patch, Picture, Scene, State, Tiles, WELCOME, WHOLE, WIDTH, Welcome, brightness, closer_at, scale_for};
use truckplay_shared::{TruckInfo, blind_spot_taken, BridgeMapping, CLUSTER_HEIGHT, CLUSTER_WIDTH, Telemetry, Vehicle};
use windows::Win32::Graphics::Direct3D11::{D3D11_BOX, ID3D11DeviceContext};

use crate::gpu::{Gpu, Lock, SharedFrame};
use crate::settings::{ClusterColor, ClusterSettings, ClusterTheme, ClusterView, SharedSettings};

const _: () = assert!(WIDTH == CLUSTER_WIDTH && HEIGHT == CLUSTER_HEIGHT);

/// How often it's drawn at most.
struct Pace {
    /// From one step of the needles to the next, at the least.
    needles: Duration,
    /// From one map to the next, at the least, and how far the truck has moved on it by then, in the layout's units (its
    /// width is 1280).
    map: Duration,
    moved: f32,
}

const FULL: Pace = Pace { needles: Duration::from_millis(25), map: Duration::from_millis(60), moved: 1.0 };
const LIGHT: Pace = Pace { needles: Duration::from_millis(33), map: Duration::from_millis(100), moved: 1.6 };
/// While the game is short of frames.
const STRAINED: Pace = Pace { needles: Duration::from_millis(66), map: Duration::from_millis(200), moved: 2.4 };
/// The truck turned this far on the map (the sine) is as good as moved.
const TURNED: f32 = 0.006;
/// How often it's looked at whether there's a display to draw for, while there isn't.
const LOOK_EVERY: Duration = Duration::from_millis(100);
/// And whether the player's back in the game.
const AWAY_LOOK: Duration = Duration::from_millis(100);
/// The display undrawn for this many game frames: nobody sees it.
const UNSEEN_FRAMES: u64 = 120;

/// What the page says for the cluster: worded as on the screen.
#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Told {
    pub mph: bool,
    pub clock: String,
    pub next: Option<ToldNext>,
    pub arrival: String,
    pub remaining: String,
    pub media: String,
    /// What the trip has come to, each with its name.
    pub trip: Vec<(String, String)>,
    /// What there's to notice right now.
    pub notice: Option<ToldNotice>,
    /// How bright it is, of all it can be: less at night, with the screen (Truck › Helpers).
    pub light: Option<f32>,
}

#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ToldNext {
    pub turn: String,
    pub angle: f32,
    pub distance: String,
    pub words: String,
    /// How far it is, metres.
    pub metres: f32,
}

/// A notification; another `id`, another one.
#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ToldNotice {
    pub id: u32,
    pub icon: String,
    pub title: String,
    pub words: String,
}

/// The texture its pictures go to, on the pipeline's graphics card.
struct Target {
    shared: SharedFrame,
    context: ID3D11DeviceContext,
}

// SAFETY: the context is the pipeline's immediate one, whose device is protected for use from several threads (gpu.rs:
// `SetMultithreadProtected`); the shared texture is free-threaded ([`SharedFrame`]).
unsafe impl Send for Target {}

#[derive(Default)]
struct Shared {
    target: Mutex<Option<Target>>,
    told: Mutex<Told>,
    /// The folder of the map shown (`map.json` in it), and how often it's been set.
    map: Mutex<(Option<PathBuf>, u32)>,
    /// The route's stretch ahead, and how often it's been set.
    route: Mutex<(Vec<[f32; 2]>, u32)>,
    /// The display's shape (`truckplay_setup::cab_mark::cluster_shape`), `None` with no display for it.
    shape: Mutex<Option<f32>>,
    /// When the display was last seen drawn, as the bridge's heartbeat had it.
    pictures: AtomicU64,
    stop: AtomicBool,
}

pub struct Cluster {
    shared: Arc<Shared>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Cluster {
    pub fn start(bridge: Arc<BridgeMapping>, settings: Arc<SharedSettings>, page: Option<PathBuf>) -> Self {
        let shared = Arc::new(Shared::default());
        let thread = std::thread::Builder::new().name("truckplay-cluster".into()).spawn({
            let shared = shared.clone();
            move || work(&shared, &bridge, &settings, page.as_deref())
        });
        if let Err(error) = &thread {
            log!("cluster: can't be drawn: {error}");
        }
        Self { shared, thread: thread.ok() }
    }

    /// The pipeline built anew on `gpu`: its pictures go there from now on, under `generation`.
    pub fn draw_on(&self, gpu: &Gpu, bridge: &BridgeMapping, generation: u32) {
        let host = &bridge.bridge().host;
        let mut target = lock(&self.shared.target);
        host.cluster_generation.store(0, Ordering::Release);
        host.cluster_seq.store(0, Ordering::Release);
        *target = None;
        match SharedFrame::cluster(gpu, generation) {
            Ok(shared) => {
                *target = Some(Target { shared, context: gpu.context.clone() });
                host.cluster_generation.store(generation, Ordering::Release);
            }
            Err(error) => log!("cluster: no texture for it: {error}"),
        }
    }

    pub fn tell(&self, told: Told) {
        *lock(&self.shared.told) = told;
    }

    /// The map it shows from now on; `None`: none's built.
    pub fn set_map(&self, folder: Option<PathBuf>) {
        let mut map = lock(&self.shared.map);
        *map = (folder, map.1.wrapping_add(1));
    }

    /// The route ahead: x and z in turn, metres.
    pub fn set_route(&self, line: &[f32]) {
        let mut route = lock(&self.shared.route);
        *route = (line.as_chunks::<2>().0.iter().copied().filter(|place| place.iter().all(|at| at.is_finite())).collect(), route.1.wrapping_add(1));
    }

    pub fn set_shape(&self, shape: Option<f32>) {
        let mut now = lock(&self.shared.shape);
        if *now != shape {
            match shape {
                Some(shape) => log!("cluster: the Smart Dash's display is {shape:.2} times as wide as it's high"),
                None => log!("cluster: no display for it in the mod"),
            }
            *now = shape;
        }
    }

    /// The pictures handed to the game so far.
    pub fn pictures(&self) -> u64 {
        self.shared.pictures.load(Ordering::Relaxed)
    }
}

impl Drop for Cluster {
    fn drop(&mut self) {
        self.shared.stop.store(true, Ordering::Release);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

fn work(shared: &Shared, bridge: &BridgeMapping, settings: &SharedSettings, page: Option<&Path>) {
    crate::pc::yield_to_the_game();
    let mut painter: Option<Painter> = None;
    // What's drawn but not handed on yet: the game's lock kept it.
    let mut waiting: Vec<Patch> = Vec::new();
    let mut sequence_for = 0;
    let mut needles = Needles::default();
    let mut followed = Instant::now();
    let mut blind = BlindSpots::default();
    let mut start = Start::default();
    let mut maker = Maker::default();
    let mut notices = Notices::default();
    let mut theme: Option<ClusterTheme> = None;
    let logos = page.map(|page| page.join("brand-logos"));
    // TruckPlay's own mark, read as it's first shown.
    let mut mark: Option<Option<Picture>> = None;
    let mut lit = 1.0f32;
    let mut ground = Ground::default();
    // Black, for the display to begin from; and the texture (its generation) that holds it.
    let black: Vec<u8> = [0, 0, 0, 255].repeat((WIDTH * HEIGHT) as usize);
    let mut dark_in = 0;
    while !shared.stop.load(Ordering::Acquire) {
        let begun = Instant::now();
        let (host, plugin) = (&bridge.bridge().host, &bridge.bridge().plugin);
        let (chosen, light) = {
            let settings = settings.get();
            (settings.options.cluster, settings.graphics.light)
        };
        let pace = match (crate::light::strained(), light) {
            (true, _) => STRAINED,
            (false, true) => LIGHT,
            (false, false) => FULL,
        };
        host.cluster_enabled.store(u32::from(chosen.on), Ordering::Release);
        let off = plugin.telemetry.read().is_some_and(|telemetry| {
            start.look(telemetry.electric_enabled);
            !telemetry.electric_enabled
        });
        let drawn = plugin.cluster_frame.load(Ordering::Acquire);
        let seen = drawn != 0 && plugin.heartbeat.load(Ordering::Relaxed).saturating_sub(drawn) <= UNSEEN_FRAMES;
        // Nobody looks at it: its last picture stays.
        if crate::light::away() {
            std::thread::sleep(AWAY_LOOK);
            continue;
        }
        // Black before anybody sees it: the truck off, or its display not drawn yet. What it showed last, or the truck's own
        // dashboard under it, would else be there for a moment as it comes on.
        if chosen.on && (off || !seen) {
            let target = lock(&shared.target);
            let generation = host.cluster_generation.load(Ordering::Acquire);
            if let Some(target) = &*target
                && dark_in != generation
                && (off || sequence_for != generation)
                && target.put(&black, &[WHOLE], 1.0)
            {
                (dark_in, sequence_for) = (generation, generation);
                waiting = vec![WHOLE];
                host.cluster_seq.fetch_add(1, Ordering::Release);
            }
        }
        if !chosen.on || !seen || off {
            // Nothing to draw it for: its fonts and pictures let go after a while would only be read again.
            std::thread::sleep(LOOK_EVERY);
            continue;
        }
        if let (Some(telemetry), Some(vehicle)) = (plugin.telemetry.read(), plugin.vehicle.read()) {
            let (mut state, metres, light, notice) = {
                let told = lock(&shared.told);
                let metres = told.next.as_ref().filter(|next| next.metres > 0.0).map(|next| next.metres);
                (state_of(&telemetry, &vehicle, &told), metres, told.light.unwrap_or(1.0).clamp(0.3, 1.0), told.notice.clone())
            };
            let look = look_of(chosen.theme);
            // Another chosen: shown off in the truck itself.
            if theme.replace(chosen.theme).is_some_and(|before| before != chosen.theme) && state.on {
                start.show_off(Instant::now());
            }
            state.accent = colour_of(chosen.color).unwrap_or(look.accent);
            // In time to read it, whatever the speed.
            state.turn_near = metres.is_some_and(|metres| metres < (state.speed.abs() * 25.0).max(300.0));
            let since = if state.on { start.since(state.speed, Instant::now()) } else { None };
            if let Some(since) = since {
                let swept = look.swept((since - WELCOME).max(0.0));
                (state.sweep, state.filled) = ([swept.speed, swept.engine], swept.tanks);
            }
            let light = light * since.map_or(1.0, brightness);
            if state.sweep != [0.0; 2] {
                state.limit = 0.0;
            }
            // Not before the instruments are up.
            if chosen.notices && since.is_none() {
                (state.notice, state.notice_out) = notices.follow(notice.as_ref(), Instant::now());
            }
            if chosen.blind {
                let heartbeat = plugin.heartbeat.load(Ordering::Relaxed);
                let taken = plugin.blind_frames.each_ref().map(|frame| blind_spot_taken(frame.load(Ordering::Acquire), heartbeat));
                // The driver sits on the right in a right-hand drive cab (the cab's own x goes to the right).
                let head = plugin.truck.read().map_or(0.0, |truck| truck.head[0]);
                ((state.blind_left, state.blind_right), state.blind_glow) = blind.shown(taken, head > 0.1, (state.left, state.right), Instant::now());
            }
            needles.follow(&mut state, followed.elapsed().as_secs_f32());
            followed = Instant::now();
            let fit = fit_of(&chosen, *lock(&shared.shape));
            let painter = painter.get_or_insert_with(Painter::new);
            painter.set_look(look);
            if let Some(truck) = plugin.truck.read()
                && let Some(badge) = maker.follow(&truck, logos.as_deref())
            {
                painter.set_badge(badge);
            }
            let layout = match chosen.view {
                ClusterView::Map if ground.has_map(shared) => Layout::Map,
                ClusterView::Map | ClusterView::Gauges => Layout::Gauges,
                ClusterView::Trip => Layout::Trip,
                ClusterView::Quiet => Layout::Quiet,
            };
            // Laid out otherwise until now (or in other units): with its map at once, the truck standing still or not.
            if painter.needs_map(&state, fit, layout) {
                ground.drawn = None;
            }
            let closer = metres.map_or(1.0, |metres| closer_at(metres, telemetry.speed));
            let welcome = since.filter(|&since| since < WELCOME);
            let scene = (state.on && welcome.is_none() && layout == Layout::Map && ground.is_due(shared, &telemetry, closer, fit, &pace)).then(|| ground.scene());
            let patches = match welcome {
                Some(since) => {
                    let mark = mark.get_or_insert_with(|| Picture::read(&std::fs::read(page?.join("truckplay.png")).ok()?, 78));
                    painter.welcome(&Welcome { logo: maker.logo.as_ref(), maker: &maker.name, mark: mark.as_ref() }, fit, since)
                }
                None => painter.draw(&state, fit, layout, scene.as_ref()),
            };
            let target = lock(&shared.target);
            let generation = host.cluster_generation.load(Ordering::Acquire);
            if sequence_for != generation || lit != light {
                lit = light;
                waiting = vec![WHOLE];
            }
            keep(&mut waiting, patches);
            if let Some(target) = &*target
                && !waiting.is_empty()
            {
                if target.put(painter.picture(), &waiting, light) {
                    waiting.clear();
                    dark_in = 0;
                    sequence_for = generation;
                    host.cluster_seq.fetch_add(1, Ordering::Release);
                    if shared.pictures.fetch_add(1, Ordering::Relaxed) == 0 {
                        log!("cluster: its first picture handed to the game");
                    }
                }
            }
        }
        std::thread::sleep(pace.needles.saturating_sub(begun.elapsed()).max(Duration::from_millis(5)));
    }
    bridge.bridge().host.cluster_enabled.store(0, Ordering::Release);
    bridge.bridge().host.cluster_generation.store(0, Ordering::Release);
}

/// What's in the blind spots, a moment longer than the game says so: its sensor comes and goes at the edge of its reach,
/// and the indicators blink.
#[derive(Default)]
struct BlindSpots {
    /// When a vehicle was last there, and the truck last indicating that way: left, right.
    taken: [Option<Instant>; 2],
    indicating: [Option<Instant>; 2],
    /// What each side's light last showed, how far it had come up, and when that was.
    lights: [(Blind, f32); 2],
    lit: Option<Instant>,
    begun: Option<Instant>,
}

/// How long a light takes to come up, and to go, seconds.
const LIGHT_COMES: f32 = 0.12;
const LIGHT_GOES: f32 = 0.45;
/// A vehicle in the way: how often its light pulses a second, and how dim it gets.
const PULSES: f32 = 2.5;
const PULSE_LEAST: f32 = 0.45;

const BLIND_FOR: Duration = Duration::from_millis(500);
/// Longer than an indicator is dark between two blinks.
const INDICATING_FOR: Duration = Duration::from_millis(900);

impl BlindSpots {
    /// [`BlindSpots::see`], each light as it is `now`: it comes up at once, pulses while a vehicle is in the way, and goes
    /// slowly after what it told of is gone.
    fn shown(&mut self, taken: [bool; 2], driver_right: bool, signals: (bool, bool), now: Instant) -> ((Blind, Blind), [f32; 2]) {
        let (left, right) = self.see(taken, driver_right, signals, now);
        let since = self.lit.replace(now).map_or(0.0, |lit| now.duration_since(lit).as_secs_f32());
        let begun = *self.begun.get_or_insert(now);
        let turn = (now.duration_since(begun).as_secs_f32() * PULSES * std::f32::consts::TAU).cos() * 0.5 + 0.5;
        let pulse = PULSE_LEAST + (1.0 - PULSE_LEAST) * turn;
        let mut glow = [1.0; 2];
        for (side, seen) in [left, right].into_iter().enumerate() {
            let (shows, up) = &mut self.lights[side];
            if seen == Blind::Clear {
                *up = (*up - since / LIGHT_GOES).max(0.0);
                if *up <= 0.0 {
                    *shows = Blind::Clear;
                }
            } else {
                // Some of it at once.
                *up = (*up + since / LIGHT_COMES).clamp(0.3, 1.0);
                *shows = seen;
            }
            let light = *up * if *shows == Blind::InTheWay { pulse } else { 1.0 };
            glow[side] = (light * 20.0).round() / 20.0;
        }
        ((self.lights[0].0, self.lights[1].0), glow)
    }

    /// `taken`: the driver's side, and the other (as the game's sensors have them). Left and right.
    fn see(&mut self, taken: [bool; 2], driver_right: bool, (left, right): (bool, bool), now: Instant) -> (Blind, Blind) {
        let [near, far] = taken;
        let taken = if driver_right { [far, near] } else { [near, far] };
        for (side, indicating) in [left, right].into_iter().enumerate() {
            if taken[side] {
                self.taken[side] = Some(now);
            }
            if indicating {
                self.indicating[side] = Some(now);
            }
        }
        let lately = |at: Option<Instant>, within: Duration| at.is_some_and(|at| now.duration_since(at) < within);
        let spot = |side: usize| match (lately(self.taken[side], BLIND_FOR), lately(self.indicating[side], INDICATING_FOR)) {
            (false, _) => Blind::Clear,
            // The hazard lights: indicating neither way.
            (true, true) if !lately(self.indicating[1 - side], INDICATING_FOR) => Blind::InTheWay,
            (true, _) => Blind::Vehicle,
        };
        (spot(0), spot(1))
    }
}

/// `patches` with those still waiting to be handed on.
fn keep(waiting: &mut Vec<Patch>, patches: Vec<Patch>) {
    if patches.contains(&WHOLE) {
        *waiting = vec![WHOLE];
    } else if !waiting.contains(&WHOLE) {
        for patch in patches {
            if !waiting.contains(&patch) {
                waiting.push(patch);
            }
        }
    }
}

/// The cluster's map as it was last drawn, and what it's drawn from.
#[derive(Default)]
struct Ground {
    tiles: Option<Tiles>,
    map: u32,
    route: (Vec<[f32; 2]>, u32),
    drawn: Option<(Eye, Fit, Instant)>,
    /// Tiles are still to be read: drawn again with them.
    more: bool,
}

impl Ground {
    /// Whether there's a map to draw: the one built now, its tiles found again once it's another.
    fn has_map(&mut self, shared: &Shared) -> bool {
        let map = lock(&shared.map);
        if map.1 != self.map {
            self.map = map.1;
            self.tiles = map.0.as_deref().and_then(Tiles::of_map);
            self.drawn = None;
        }
        self.tiles.is_some()
    }

    /// Whether the map is to be drawn anew: the truck has moved on it, or there's more to show. Its tiles are read then.
    fn is_due(&mut self, shared: &Shared, truck: &Telemetry, closer: f32, fit: Fit, pace: &Pace) -> bool {
        let now = Instant::now();
        if self.drawn.is_some_and(|(_, for_fit, at)| for_fit == fit && now.duration_since(at) < pace.map) {
            return false;
        }
        let route = lock(&shared.route);
        let new_route = route.1 != self.route.1;
        if new_route {
            self.route.clone_from(&route);
        }
        drop(route);
        let eye = eye_of(truck, closer, self.drawn.map(|(eye, ..)| eye));
        let still = |(before, for_fit, _): (Eye, Fit, Instant)| for_fit == fit && !has_moved(&before, &eye, pace.moved);
        if !new_route && !self.more && self.drawn.is_some_and(still) {
            return false;
        }
        if let Some(tiles) = &mut self.tiles {
            self.more = !tiles.read(Painter::map_view(fit, eye).bounds(), 1);
        }
        self.drawn = Some((eye, fit, now));
        true
    }

    /// After [`Ground::is_due`] said so.
    fn scene(&self) -> Scene<'_> {
        let (eye, ..) = self.drawn.expect("due");
        Scene { eye, tiles: self.tiles.as_ref().expect("due"), route: &self.route.0 }
    }
}

/// Where the truck is on the map, which way it faces, and how close it's seen: closer the slower it goes and `closer` at a
/// turn, easing there from how it was `before`.
fn eye_of(truck: &Telemetry, closer: f32, before: Option<Eye>) -> Eye {
    let turn = f64::from(truck.heading) * std::f64::consts::TAU;
    let scale = scale_for(truck.speed) * closer;
    let scale = match before {
        // A tenth of the way each time, the last of it at once.
        Some(before) if (before.scale / scale - 1.0).abs() > 0.01 => before.scale + (scale - before.scale) * 0.1,
        _ => scale,
    };
    Eye { at: [truck.x as f32, truck.z as f32], facing: [-turn.sin() as f32, -turn.cos() as f32], scale }
}

fn has_moved(before: &Eye, now: &Eye, units: f32) -> bool {
    let far = (now.at[0] - before.at[0]).hypot(now.at[1] - before.at[1]) * now.scale;
    let turned = before.facing[0] * now.facing[1] - before.facing[1] * now.facing[0];
    far >= units || turned.abs() >= TURNED || (before.scale / now.scale - 1.0).abs() > 0.004
}

impl Target {
    /// `patches` of the picture, `light` of their brightness, into the shared texture; `false`: the game is copying from it.
    fn put(&self, picture: &[u8], patches: &[Patch], light: f32) -> bool {
        if self.shared.try_lock() != Lock::Held {
            return false;
        }
        for patch in patches {
            if patch.left >= patch.right || patch.top >= patch.bottom || patch.right > WIDTH || patch.bottom > HEIGHT {
                continue;
            }
            let place = D3D11_BOX { left: patch.left, top: patch.top, front: 0, right: patch.right, bottom: patch.bottom, back: 1 };
            let first = ((patch.top * WIDTH + patch.left) * 4) as usize;
            let mut from = &picture[first..];
            let dimmer: Vec<u8>;
            if light < 0.995 {
                let last = ((patch.bottom - 1) * WIDTH + patch.right) as usize * 4;
                dimmer = dimmed(&picture[first..last], light);
                from = &dimmer;
            }
            // SAFETY: the texture is alive and locked; `from` has the patch's rows, [`WIDTH`] pixels of 4 bytes apart
            // (`Painter::picture`), the last as long as the patch is wide, read before this returns.
            unsafe { self.context.UpdateSubresource(&self.shared.texture, 0, Some(&place), from.as_ptr().cast(), WIDTH * 4, 0) };
        }
        // SAFETY: the context is alive.
        unsafe { self.context.Flush() };
        self.shared.unlock();
        true
    }
}

/// `pixels` (blue, green, red, alpha) at `light` of their brightness, as solid as they were.
fn dimmed(pixels: &[u8], light: f32) -> Vec<u8> {
    let share = (light * 256.0) as u16;
    let mut dimmed = pixels.to_vec();
    for pixel in dimmed.chunks_exact_mut(4) {
        for part in &mut pixel[..3] {
            *part = ((u16::from(*part) * share) >> 8) as u8;
        }
    }
    dimmed
}

fn look_of(theme: ClusterTheme) -> &'static Look {
    &LOOKS[theme as usize]
}

/// The notification that's out: out of its icon, there long enough to read, and back.
#[derive(Default)]
struct Notices {
    /// The last one there was, and when it came.
    id: Option<u32>,
    now: Option<(Notice, Instant)>,
}

/// How long one comes, how long it's there at all, and how long it goes, seconds.
const NOTICE_COMES: f32 = 0.35;
const NOTICE_FOR: f32 = 5.0;
const NOTICE_GOES: f32 = 0.3;

impl Notices {
    /// What's to be shown `now`, and how far it's out, 0 to 1.
    fn follow(&mut self, told: Option<&ToldNotice>, now: Instant) -> (Option<Notice>, f32) {
        if let Some(told) = told
            && self.id != Some(told.id)
        {
            self.id = Some(told.id);
            let notice = Notice { icon: Icon::named(&told.icon), title: told.title.clone(), words: told.words.clone() };
            self.now = Some((notice, now));
        }
        let Some((notice, since)) = &self.now else { return (None, 0.0) };
        let since = now.duration_since(*since).as_secs_f32();
        if since >= NOTICE_FOR {
            self.now = None;
            return (None, 0.0);
        }
        let out = (since / NOTICE_COMES).min((NOTICE_FOR - since) / NOTICE_GOES).clamp(0.02, 1.0);
        (Some(notice.clone()), (out * 50.0).round() / 50.0)
    }
}

/// The colour chosen; `None`: the theme's own.
fn colour_of(color: ClusterColor) -> Option<u32> {
    Some(match color {
        ClusterColor::Auto => return None,
        ClusterColor::Blue => truckplay_cluster::BLUE,
        ClusterColor::Red => 0xff3b5c,
        ClusterColor::Orange => 0xff8a1f,
        ClusterColor::Green => 0x34d17a,
        ClusterColor::Purple => 0xa678ff,
        ClusterColor::White => 0xe6e8ec,
    })
}

/// The truck switched on: its maker's logo and TruckPlay's name, then the instruments, their needles going round once.
#[derive(Default)]
struct Start {
    /// Seen off, since it was last on.
    off: bool,
    at: Option<Instant>,
}

/// All of it, seconds.
const START: f32 = WELCOME + SWEEP_TIME + 0.1;

impl Start {
    /// The truck as it is now, its display drawn or not: the game draws none of it while the truck's off.
    fn look(&mut self, on: bool) {
        if !on {
            *self = Self { off: true, at: None };
        }
    }

    /// The instruments coming up once more, without the welcome: a theme just chosen.
    fn show_off(&mut self, now: Instant) {
        self.at = now.checked_sub(Duration::from_secs_f32(WELCOME));
    }

    /// How long ago it was switched on, seconds, for as long as that shows. Not one found on already (a save loaded, the
    /// cluster just turned on), and no longer than until it moves: its speed comes first.
    fn since(&mut self, speed: f32, now: Instant) -> Option<f32> {
        let still = speed.abs() < 0.5;
        if std::mem::take(&mut self.off) && still {
            self.at = Some(now);
        }
        let since = now.duration_since(self.at?).as_secs_f32();
        if still && since < START {
            return Some(since);
        }
        self.at = None;
        None
    }
}

/// The truck's maker's logo and its name as it writes it, from the page's own folder of them (`brand-logos`).
#[derive(Default)]
struct Maker {
    id: String,
    name: String,
    logo: Option<Picture>,
}

impl Maker {
    /// `truck`'s; whether that's another than until now, and then its name for the dial.
    fn follow(&mut self, truck: &TruckInfo, logos: Option<&Path>) -> Option<Option<Picture>> {
        let id = truck.brand_id.as_str();
        if id.is_empty() || id == self.id {
            return None;
        }
        // A mod's truck may name itself its own way: its maker's a word in that.
        let words = format!("{id} {}", truck.brand.as_str()).to_lowercase();
        let mut known: Vec<String> =
            words.split(|letter: char| !letter.is_ascii_alphanumeric()).filter(|word| !word.is_empty()).map(str::to_owned).collect();
        // Two words of a name as its id has them: Western Star.
        known.extend(known.windows(2).map(|pair| pair.concat()).collect::<Vec<_>>());
        let read = |name: &str, high: u32| Picture::read(&std::fs::read(logos?.join(name)).ok()?, high);
        let found = known.into_iter().find_map(|word| {
            let logo = read(&format!("{word}.color.png"), 190).or_else(|| read(&format!("{word}.png"), 190))?;
            Some((word, logo))
        });
        let badge = found.as_ref().and_then(|(word, _)| read(&format!("{word}.word.png"), 48));
        *self = Self { id: id.to_owned(), name: truck.brand.as_str().to_uppercase(), logo: found.map(|(_, logo)| logo) };
        Some(badge)
    }
}

fn state_of(truck: &Telemetry, vehicle: &Vehicle, told: &Told) -> State {
    let share = |value: f32, whole: f32| if whole > 0.0 { (value / whole).clamp(0.0, 1.0) } else { 0.0 };
    State {
        on: truck.electric_enabled,
        engine: truck.engine_enabled,
        mph: told.mph,
        speed: truck.speed,
        limit: truck.navigation_speed_limit.max(0.0),
        cruise: truck.cruise_control_speed.max(0.0),
        rpm: truck.engine_rpm,
        gear: truck.displayed_gear,
        fuel: share(truck.fuel, vehicle.fuel_capacity),
        range: truck.fuel_range,
        ad_blue: share(vehicle.ad_blue, vehicle.ad_blue_capacity),
        air: vehicle.air_pressure,
        water: vehicle.water_temperature,
        odometer: vehicle.odometer,
        left: truck.left_blinker,
        right: truck.right_blinker,
        low_beam: truck.low_beam,
        high_beam: truck.high_beam,
        parking: truck.parking_brake,
        engine_damage: vehicle.engine_damage,
        rest_in: vehicle.rest_known.then_some(vehicle.rest_in),
        clock: told.clock.clone(),
        next: told.next.as_ref().map(|next| Next {
            turn: next.turn.clone(),
            angle: next.angle,
            distance: next.distance.clone(),
            words: next.words.clone(),
        }),
        arrival: told.arrival.clone(),
        remaining: told.remaining.clone(),
        media: told.media.clone(),
        trip: told.trip.clone(),
        ..State::default()
    }
}

/// Where on the display the player has it.
fn fit_of(chosen: &ClusterSettings, shape: Option<f32>) -> Fit {
    let share = |percent: i32| percent as f32 / 100.0;
    Fit {
        shape: shape.unwrap_or(Fit::default().shape),
        across: share(chosen.width),
        down: share(chosen.height),
        right: share(chosen.right),
        lower: share(chosen.lower),
    }
}

#[cfg(test)]
mod tests {
    use truckplay_shared::FixedStr;

    use super::*;

    #[test]
    fn says_of_the_truck_what_the_plugin_does() {
        let truck = Telemetry { electric_enabled: true, speed: -2.0, displayed_gear: -1, fuel: 300.0, navigation_speed_limit: -1.0, ..Telemetry::default() };
        let vehicle = Vehicle { fuel_capacity: 1200.0, ad_blue: 5.0, rest_in: 90, ..Vehicle::default() };
        let state = state_of(&truck, &vehicle, &Told { mph: true, ..Told::default() });
        assert_eq!((state.on, state.mph, state.gear, state.fuel, state.limit), (true, true, -1, 0.25, 0.0));
        // Nothing known of the tank or the rest: nothing said.
        assert_eq!((state.ad_blue, state.rest_in), (0.0, None));
    }

    #[test]
    fn reads_what_the_page_tells() {
        let told: Told = serde_json::from_str(r#"{"mph":true,"clock":"20:43","next":{"turn":"exit-right","angle":30,"distance":"2 km","words":"Exit"},"arrival":"Arrive 21:00"}"#).unwrap();
        assert_eq!(told.next.as_ref().map(|next| next.turn.as_str()), Some("exit-right"));
        assert_eq!((told.arrival.as_str(), told.media.as_str()), ("Arrive 21:00", ""));
        assert_eq!(serde_json::from_str::<Told>(r#"{"next":null}"#).unwrap(), Told::default());
    }

    #[test]
    fn a_blind_spots_light_comes_up_pulses_and_goes() {
        let (mut blind, begun) = (BlindSpots::default(), Instant::now());
        let mut look = |taken: bool, right: bool, ms: u64| {
            let ((_, shows), glow) = blind.shown([false, taken], false, (false, right), begun + Duration::from_millis(ms));
            (shows, glow[1])
        };
        assert_eq!(look(false, false, 0).0, Blind::Clear);
        assert!(look(true, false, 25).1 >= 0.3);
        assert_eq!((look(true, false, 200), look(true, false, 260)), ((Blind::Vehicle, 1.0), (Blind::Vehicle, 1.0)));
        // Indicating that way: never still, never dark.
        let pulse: Vec<_> = (0..20).map(|step| look(true, true, 300 + step * 25)).collect();
        assert!(pulse.iter().all(|&(shows, glow)| shows == Blind::InTheWay && glow >= 0.4));
        assert!(pulse.iter().any(|&(_, glow)| glow < 0.55) && pulse.iter().any(|&(_, glow)| glow > 0.95));
        // Gone: there a moment longer, then fading.
        look(false, false, 1200);
        let fading = look(false, false, 1400);
        assert!(fading.0 != Blind::Clear && fading.1 < 1.0, "{fading:?}");
        assert_eq!(look(false, false, 2500).0, Blind::Clear);
    }

    #[test]
    fn a_theme_is_the_look_of_its_name() {
        for (index, look) in LOOKS.iter().enumerate() {
            let theme: ClusterTheme = serde_json::from_value(look.id.into()).unwrap();
            assert_eq!((theme as usize, look_of(theme).id), (index, look.id));
        }
    }

    #[test]
    fn a_notification_comes_stays_and_goes_once() {
        let (mut notices, begun) = (Notices::default(), Instant::now());
        let told = ToldNotice { id: 7, icon: "music".into(), title: "A song".into(), words: String::new() };
        let mut out = |told: Option<&ToldNotice>, ms: u64| notices.follow(told, begun + Duration::from_millis(ms)).1;
        assert_eq!(out(None, 0), 0.0);
        assert!(out(Some(&told), 100) < 0.1);
        assert_eq!((out(Some(&told), 1000), out(None, 3000)), (1.0, 1.0));
        assert!(out(None, 5000) < 0.5);
        assert_eq!((out(Some(&told), 5200), out(Some(&told), 9000)), (0.0, 0.0));
        assert!(out(Some(&ToldNotice { id: 8, ..told }), 9100) > 0.0);
    }

    #[test]
    fn a_theme_just_chosen_shows_itself_off_standing_still() {
        let (mut start, now) = (Start::default(), Instant::now());
        start.show_off(now);
        assert!(start.since(0.0, now).is_some_and(|since| (since - WELCOME).abs() < 0.01));
        assert_eq!(start.since(0.0, now + Duration::from_secs(3)), None);
        start.show_off(now);
        assert_eq!(start.since(12.0, now), None);
    }

    #[test]
    fn welcomes_only_as_the_truck_is_switched_on() {
        let begin = Instant::now();
        let at = |ms: u64| begin + Duration::from_millis(ms);
        let mut start = Start::default();
        // On already as it's first seen.
        start.look(true);
        assert_eq!((start.since(0.0, at(0)), start.since(0.0, at(700))), (None, None));
        // Off, its display not drawn at all; then on.
        start.look(false);
        start.look(true);
        assert_eq!(start.since(0.0, at(2000)), Some(0.0));
        assert!(start.since(0.0, at(4000)).is_some_and(|since| since < WELCOME));
        assert!(start.since(0.0, at(5900)).is_some_and(|since| since > WELCOME));
        assert_eq!((start.since(0.0, at(9000)), start.since(0.0, at(9100))), (None, None));
        // Driven off in the middle of it: the instruments at once, for good.
        start.look(false);
        assert!(start.since(0.0, at(10_000)).is_some());
        assert_eq!((start.since(2.0, at(10_500)), start.since(0.0, at(10_600))), (None, None));
        start.look(false);
        assert_eq!((start.since(20.0, at(11_000)), start.since(0.0, at(11_100))), (None, None));
    }

    #[test]
    fn finds_the_makers_logo_by_a_word_in_its_name() {
        let folder = std::env::temp_dir().join(format!("truckplay-logos-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        // One pixel.
        let png = [
            137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0,
            13, 73, 68, 65, 84, 120, 218, 99, 252, 207, 192, 240, 31, 0, 5, 5, 2, 0, 95, 200, 241, 210, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66,
            96, 130u8,
        ];
        std::fs::write(folder.join("scania.png"), png).unwrap();
        std::fs::write(folder.join("scania.word.png"), png).unwrap();
        let truck = |id: &str, brand: &str| TruckInfo { brand_id: FixedStr::new(id), brand: FixedStr::new(brand), ..TruckInfo::default() };
        let mut maker = Maker::default();
        assert!(maker.follow(&truck("", ""), Some(&folder)).is_none());
        assert!(maker.follow(&truck("scania", "Scania"), Some(&folder)).is_some_and(|badge| badge.is_some()));
        assert!(maker.logo.is_some() && maker.name == "SCANIA");
        assert!(maker.follow(&truck("scania", "Scania"), Some(&folder)).is_none());
        // None of its own: its name.
        assert!(maker.follow(&truck("volvo", "Volvo"), Some(&folder)).is_some_and(|badge| badge.is_none()));
        assert!(maker.logo.is_none() && maker.name == "VOLVO");
        assert!(maker.follow(&truck("rjl_scania", "Scania RJL"), Some(&folder)).is_some_and(|badge| badge.is_some()));
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn is_darker_by_night_and_as_solid() {
        assert_eq!(dimmed(&[200, 100, 0, 255, 255, 255, 255, 255], 0.5), [100, 50, 0, 255, 127, 127, 127, 255]);
    }

    #[test]
    fn what_could_not_be_handed_on_goes_with_the_next() {
        let patch = |left: u32| Patch { left, top: 0, right: left + 10, bottom: 10 };
        let mut waiting = Vec::new();
        keep(&mut waiting, vec![patch(0), patch(20)]);
        keep(&mut waiting, vec![patch(20), patch(40)]);
        assert_eq!(waiting, [patch(0), patch(20), patch(40)]);
        keep(&mut waiting, vec![WHOLE]);
        keep(&mut waiting, vec![patch(0)]);
        assert_eq!(waiting, [WHOLE]);
    }

    #[test]
    fn warns_of_a_vehicle_on_the_side_it_is_on() {
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut blind = BlindSpots::default();
        assert_eq!(blind.see([false, false], false, (false, false), at(0)), (Blind::Clear, Blind::Clear));
        // The driver's side is the left, or the right in a right-hand drive cab.
        assert_eq!(blind.see([true, false], false, (false, false), at(10)), (Blind::Vehicle, Blind::Clear));
        assert_eq!(BlindSpots::default().see([true, false], true, (false, false), at(10)), (Blind::Clear, Blind::Vehicle));
        // Indicating its way: worse, and between two blinks too. The other way: not.
        assert_eq!(blind.see([true, false], false, (true, false), at(100)).0, Blind::InTheWay);
        assert_eq!(blind.see([true, false], false, (false, false), at(500)).0, Blind::InTheWay);
        assert_eq!(BlindSpots::default().see([true, false], false, (false, true), at(0)).0, Blind::Vehicle);
        assert_eq!(BlindSpots::default().see([true, false], false, (true, true), at(0)).0, Blind::Vehicle);
        // Gone a moment after the game says so.
        assert_eq!(blind.see([false, false], false, (false, false), at(700)).0, Blind::InTheWay);
        assert_eq!(blind.see([false, false], false, (false, false), at(1100)).0, Blind::Clear);
    }

    #[test]
    fn the_map_is_drawn_as_the_truck_moves() {
        let folder = std::env::temp_dir().join(format!("truckplay-cluster-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("map.json"), r#"{"tiles":"tiles-1"}"#).unwrap();
        let shared = Shared::default();
        let mut ground = Ground::default();
        assert!(!ground.has_map(&shared));
        *lock(&shared.map) = (Some(folder.clone()), 1);
        assert!(ground.has_map(&shared));
        std::fs::remove_dir_all(&folder).unwrap();
        let pace = Pace { map: Duration::ZERO, ..FULL };
        let truck = |x: f64, heading: f32| Telemetry { x, z: 500.0, heading, ..Telemetry::default() };
        let is_due = |ground: &mut Ground, truck: Telemetry| ground.is_due(&shared, &truck, 1.0, Fit::default(), &pace);
        // Until every tile in sight is read, and no more once it stands still.
        assert!(is_due(&mut ground, truck(1000.0, 0.0)));
        let again = (0..20).take_while(|_| is_due(&mut ground, truck(1000.0, 0.0))).count();
        assert!(again < 19, "{again}");
        assert!(!is_due(&mut ground, truck(1000.2, 0.0)));
        assert!(is_due(&mut ground, truck(1003.0, 0.0)));
        assert!(is_due(&mut ground, truck(1003.0, 0.25)));
        // A quarter turn to the left of north is west.
        assert!((ground.scene().eye.facing[0] + 1.0).abs() < 1e-6);
        *lock(&shared.route) = (vec![[0.0, 0.0], [1.0, 1.0]], 1);
        assert!(is_due(&mut ground, truck(1003.0, 0.25)));
        assert_eq!(ground.scene().route.len(), 2);
    }

    #[test]
    fn goes_where_the_player_put_it() {
        let fit = fit_of(&ClusterSettings { width: 80, right: -10, ..ClusterSettings::default() }, Some(2.67));
        assert_eq!((fit.shape, fit.across, fit.down, fit.right), (2.67, 0.8, 1.0, -0.1));
    }
}
