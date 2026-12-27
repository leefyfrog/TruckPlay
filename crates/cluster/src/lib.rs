//! TruckPlay's instrument cluster: what the truck's own dashboard display shows, drawn anew as one picture
//! ([`WIDTH`] x [`HEIGHT`], B8G8R8A8). It shows everything the display it covers tells a driver: the speed and the limit,
//! the engine's speed and the gear, the lamps, the tanks, the air and the temperature, and what's wrong. And what the
//! truck's own doesn't: the next turn, the arrival, the music.
//!
//! Drawn by the processor, not the graphics card (the game has that): what never changes once, and each picture's needles,
//! figures and lamps over it. Only as something on it changes ([`Painter::draw`]).

mod blind;
mod look;
mod map;
mod notice;
pub mod text;
pub mod tiles;
mod welcome;

pub use look::{LOOKS, Look, SWEEP_TIME, Swept};
pub use notice::{Icon, Notice};
use look::Dial;
pub use map::{Eye, View, closer_at, scale_for};
use text::{Font, Weight};
use tiles::Stop;
pub use welcome::{Picture, WELCOME, Welcome, brightness};
pub use tiles::Tiles;
use tiny_skia::{
    Color, FillRule, LineCap, LineJoin, Paint, Path, PathBuilder, Pixmap, Rect, Shader, Stroke, Transform,
};

/// The picture's size.
pub const WIDTH: u32 = 1024;
pub const HEIGHT: u32 = 480;

/// What the cluster shows. Its figures are rounded by [`State::settled`] as finely as they show, so that a picture is drawn
/// only as one changes.
#[derive(Clone, Debug, PartialEq)]
pub struct State {
    /// The truck's electrics on: nothing is drawn otherwise (the display is dark, as the truck's own).
    pub on: bool,
    pub engine: bool,
    /// Miles and mph.
    pub mph: bool,
    /// m/s; backwards below 0.
    pub speed: f32,
    /// m/s; 0: none.
    pub limit: f32,
    pub cruise: f32,
    pub rpm: f32,
    /// As the truck's dashboard counts it: 0 neutral, below 0 reverse.
    pub gear: i32,
    /// 0 to 1.
    pub fuel: f32,
    /// Kilometres.
    pub range: f32,
    /// 0 to 1.
    pub ad_blue: f32,
    /// Pounds per square inch.
    pub air: f32,
    /// Celsius.
    pub water: f32,
    /// Kilometres.
    pub odometer: f32,
    pub left: bool,
    pub right: bool,
    pub low_beam: bool,
    pub high_beam: bool,
    pub parking: bool,
    /// What's in the blind spots, left and right.
    pub blind_left: Blind,
    pub blind_right: Blind,
    /// How bright each of their lights is, 0 to 1: they come up, pulse and go.
    pub blind_glow: [f32; 2],
    /// The engine's damage, 0 to 1.
    pub engine_damage: f32,
    /// In-game minutes until the driver must rest.
    pub rest_in: Option<i32>,
    /// The truck's clock, `20:43`.
    pub clock: String,
    pub next: Option<Next>,
    /// When the truck arrives and how long until then, as the screen words them.
    pub arrival: String,
    pub remaining: String,
    /// What plays.
    pub media: String,
    /// The colour of the needles' arcs and the tanks, `0xRRGGBB`.
    pub accent: u32,
    /// The needles' sweep as the truck's switched on, the speed's and the engine's, 0 to 1: they're at least this far round;
    /// and how much of what's in them the tanks show.
    pub sweep: [f32; 2],
    pub filled: f32,
    /// A notification, and how far it's out, 0 to 1.
    pub notice: Option<Notice>,
    pub notice_out: f32,
    /// What the trip has come to, each with its name ([`Layout::Trip`]).
    pub trip: Vec<(String, String)>,
    /// The next turn is near: shown over the trip.
    pub turn_near: bool,
}

/// What's in a blind spot.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Blind {
    #[default]
    Clear,
    Vehicle,
    /// Something, and the truck is indicating that way.
    InTheWay,
}

/// The route's next turn.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Next {
    /// `left`, `keep-right`, `roundabout`… (`truckplay_mapdata::junctions::Turn::name`), or `arrive`.
    pub turn: String,
    /// How far it turns, degrees, right positive.
    pub angle: f32,
    /// As the screen words them: `9.6 km`, `Keep left`.
    pub distance: String,
    pub words: String,
}

impl Default for State {
    /// A display that's dark.
    fn default() -> Self {
        Self {
            on: false,
            engine: false,
            mph: false,
            speed: 0.0,
            limit: 0.0,
            cruise: 0.0,
            rpm: 0.0,
            gear: 0,
            fuel: 0.0,
            range: 0.0,
            ad_blue: 0.0,
            air: 0.0,
            water: 0.0,
            odometer: 0.0,
            left: false,
            right: false,
            low_beam: false,
            high_beam: false,
            parking: false,
            blind_left: Blind::Clear,
            blind_right: Blind::Clear,
            blind_glow: [1.0; 2],
            engine_damage: 0.0,
            rest_in: None,
            clock: String::new(),
            next: None,
            arrival: String::new(),
            remaining: String::new(),
            media: String::new(),
            accent: BLUE,
            sweep: [0.0; 2],
            filled: 1.0,
            notice: None,
            notice_out: 0.0,
            trip: Vec::new(),
            turn_near: false,
        }
    }
}

impl State {
    /// Its figures as finely as they show.
    pub fn settled(mut self) -> Self {
        let to = |value: f32, step: f32| (value / step).round() * step;
        self.speed = to(self.speed, 0.05);
        self.limit = to(self.limit, 0.05);
        self.cruise = to(self.cruise, 0.05);
        self.rpm = to(self.rpm, 4.0);
        self.fuel = to(self.fuel, 0.01);
        self.ad_blue = to(self.ad_blue, 0.01);
        self.range = to(self.range, 1.0);
        self.air = to(self.air, 1.0);
        self.water = to(self.water, 1.0);
        self.odometer = to(self.odometer, 1.0);
        self.engine_damage = to(self.engine_damage, 0.01);
        self
    }

    /// The notification, if it's out: over what's a little wrong, never over what's badly so.
    fn told(&self, warning: Option<(&'static str, bool)>) -> Option<&Notice> {
        self.notice.as_ref().filter(|_| self.notice_out > 0.0 && !warning.is_some_and(|(_, bad)| bad))
    }

    /// What's wrong, the worst first, and how bad.
    fn warning(&self) -> Option<(&'static str, bool)> {
        if self.air > 0.0 && self.air < LOW_AIR && self.engine {
            return Some(("Low air pressure", true));
        }
        if self.water >= HOT_WATER {
            return Some(("Engine too hot", true));
        }
        if self.rest_in.is_some_and(|left| left <= 0) {
            return Some(("Rest now", true));
        }
        if self.parking && self.speed.abs() > 1.5 {
            return Some(("Parking brake on", true));
        }
        if self.fuel > 0.0 && self.fuel < LOW_FUEL {
            return Some(("Low fuel", false));
        }
        if self.ad_blue > 0.0 && self.ad_blue < LOW_FUEL {
            return Some(("Low AdBlue", false));
        }
        if self.engine_damage >= 0.1 {
            return Some(("Check engine", false));
        }
        if self.rest_in.is_some_and(|left| left <= 60) {
            return Some(("Rest soon", false));
        }
        None
    }
}

/// Below this (psi) the brakes are short of air; from this (C) the engine is too hot; below this share a tank is low.
const LOW_AIR: f32 = 65.0;
const HOT_WATER: f32 = 105.0;
const LOW_FUEL: f32 = 0.12;

/// Where on the display the cluster goes, as shares of it: a display whose glass hides an edge of its picture, or shows only
/// part of it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fit {
    /// The display's width to its height.
    pub shape: f32,
    /// The cluster's size, 1 the whole display's.
    pub across: f32,
    pub down: f32,
    /// How far from the middle, -1 to 1 half the display's.
    pub right: f32,
    pub lower: f32,
}

impl Default for Fit {
    fn default() -> Self {
        Self { shape: 2.4, across: 1.0, down: 1.0, right: 0.0, lower: 0.0 }
    }
}

/// The width everything is laid out in; the height goes by the display's shape.
const ACROSS: f32 = 1280.0;
const TOP_RPM: f32 = 2500.0;
const RED_RPM: f32 = 2000.0;
/// Where a truck's engine uses the least fuel, rpm: marked green.
const ECO_RPM: (f32, f32) = (900.0, 1400.0);

/// Colours, as `0xRRGGBB`.
pub const BLUE: u32 = 0x3b9cff;
const RED: u32 = 0xff453a;
const AMBER: u32 = 0xffb020;
const GREEN: u32 = 0x30d158;
const WHITE: u32 = 0xffffff;
const GREY: u32 = 0x9aa0aa;

/// How the cluster is laid out.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Layout {
    /// Two large dials, the next turn between them.
    #[default]
    Gauges,
    /// The map over the whole display, smaller dials at its sides.
    Map,
    /// [`Layout::Gauges`] with the trip's figures between the dials.
    Trip,
    /// The speed alone, large on black, and only what matters beside it: for the night.
    Quiet,
}

/// A part of the picture that's drawn on its own as what it shows changes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Part {
    Speed,
    Engine,
    /// Between the dials ([`Layout::Gauges`]).
    Middle,
    /// The next turn, the indicators and the lamps; and the tanks, and what's wrong ([`Layout::Map`]).
    Top,
    Bottom,
    /// All of [`Layout::Quiet`].
    Quiet,
}

impl Part {
    /// Over the map, and all words: dear to draw, and the same from one map to the next.
    fn is_kept(self) -> bool {
        matches!(self, Part::Top | Part::Bottom)
    }
}

const GAUGES: [Part; 3] = [Part::Speed, Part::Engine, Part::Middle];
const COCKPIT: [Part; 4] = [Part::Speed, Part::Engine, Part::Top, Part::Bottom];

/// A stretch of the picture, pixels: what was drawn anew.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Patch {
    pub left: u32,
    pub top: u32,
    pub right: u32,
    pub bottom: u32,
}

/// All of it.
pub const WHOLE: Patch = Patch { left: 0, top: 0, right: WIDTH, bottom: HEIGHT };

/// What the map is drawn from: where the truck is, and the route ahead.
pub struct Scene<'a> {
    pub eye: Eye,
    pub tiles: &'a Tiles,
    pub route: &'a [tiles::Place],
}

pub struct Painter {
    picture: Pixmap,
    /// Under what changes: the ground and the dials' faces, or the map with them.
    still: Pixmap,
    /// What's drawn over each map: the dials' faces and their shade ([`Layout::Map`]).
    cover: Option<Cover>,
    /// What's drawn over the map and seldom changes (the next turn, the tanks: [`Part::is_kept`]), kept to be laid over each new one
    /// as it is; and what each shows.
    kept: Cover,
    kept_shows: Vec<(Part, State)>,
    still_for: Option<(Fit, bool, Layout)>,
    bold: Font,
    plain: Font,
    /// What each part shows; nothing: all to be drawn.
    drawn: Vec<(Part, State)>,
    dark: bool,
    /// The welcome is what's drawn, as it was at this many seconds.
    welcomed: Option<f32>,
    /// The truck's maker's name as it writes it, in the engine's dial.
    badge: Option<Picture>,
    look: &'static Look,
}

impl Default for Painter {
    fn default() -> Self {
        Self::new()
    }
}

impl Painter {
    pub fn new() -> Self {
        let picture = Pixmap::new(WIDTH, HEIGHT).expect("a size that isn't 0");
        Self {
            still: picture.clone(),
            picture,
            cover: None,
            kept: Cover::empty(),
            kept_shows: Vec::new(),
            still_for: None,
            bold: Font::new(Weight::Bold),
            plain: Font::new(Weight::Regular),
            drawn: Vec::new(),
            dark: false,
            welcomed: None,
            badge: None,
            look: &LOOKS[0],
        }
    }

    /// The theme it's drawn in from now on.
    pub fn set_look(&mut self, look: &'static Look) {
        if self.look.id != look.id {
            self.look = look;
            self.still_for = None;
        }
    }

    /// The cluster as `state` has it, laid out by `layout` and placed by `fit`: which patches of [`Painter::picture`]
    /// changed. `scene`: the map drawn anew under it; without one, it's as last drawn.
    pub fn draw(&mut self, state: &State, fit: Fit, layout: Layout, scene: Option<&Scene>) -> Vec<Patch> {
        self.welcomed = None;
        if !state.on {
            if self.dark {
                return Vec::new();
            }
            // Black, not nothing: what's under it is the truck's own dashboard, seen for a moment as it's switched on.
            self.picture.fill(Color::BLACK);
            self.drawn.clear();
            self.dark = true;
            return vec![WHOLE];
        }
        let state = state.clone().settled();
        let still_for = (fit, state.mph, layout);
        let anew = self.still_for != Some(still_for);
        if anew {
            self.still_for = Some(still_for);
            self.kept_shows.clear();
            self.draw_still(fit, state.mph, layout);
        }
        if layout == Layout::Map && (anew || scene.is_some()) {
            self.draw_map(fit, scene);
        }
        let whole = anew || self.dark || self.drawn.is_empty() || (layout == Layout::Map && scene.is_some());
        self.dark = false;
        let parts: &[Part] = match layout {
            Layout::Map => &COCKPIT,
            Layout::Gauges | Layout::Trip => &GAUGES,
            Layout::Quiet => &[Part::Quiet],
        };
        if whole {
            self.picture.data_mut().copy_from_slice(self.still.data());
            self.drawn.clear();
        }
        let mut patches = Vec::new();
        for &part in parts {
            let shows = state.of(part, layout);
            if self.drawn.iter().any(|(drawn, before)| *drawn == part && *before == shows) {
                continue;
            }
            let mut canvas = Canvas::new(&mut self.picture, fit, layout, &self.bold, &self.plain, self.look);
            let patch = canvas.patch(part);
            if !whole {
                copy(&self.still, canvas.picture, patch);
                patches.push(patch);
            }
            if part.is_kept() {
                if !self.kept_shows.iter().any(|(kept, before)| *kept == part && *before == shows) {
                    self.kept.clear(patch);
                    Canvas::new(&mut self.kept.picture, fit, layout, &self.bold, &self.plain, self.look).part(part, &shows);
                    self.kept.settle(patch);
                    self.kept_shows.retain(|(kept, _)| *kept != part);
                    self.kept_shows.push((part, shows.clone()));
                }
                self.kept.over_in(patch, &mut self.picture);
            } else {
                canvas.part(part, &shows);
            }
            self.drawn.retain(|(drawn, _)| *drawn != part);
            self.drawn.push((part, shows));
        }
        if whole { vec![WHOLE] } else { patches }
    }

    /// Whether the next picture has its map to draw anew whatever the truck did: laid out otherwise until now.
    pub fn needs_map(&self, state: &State, fit: Fit, layout: Layout) -> bool {
        self.still_for != Some((fit, state.mph, layout))
    }

    /// What the engine's dial has over the gear from now on.
    pub fn set_badge(&mut self, badge: Option<Picture>) {
        self.badge = badge;
        self.still_for = None;
    }

    /// The picture as last drawn: B8G8R8A8, premultiplied, [`WIDTH`] x [`HEIGHT`].
    pub fn picture(&self) -> &[u8] {
        self.picture.data()
    }

    /// The size the map is laid out in, and where in it the truck is.
    pub fn map_view(fit: Fit, eye: Eye) -> View {
        let down = down_of(fit);
        View::new(eye, ACROSS, down, (ACROSS / 2.0, down * 0.72))
    }

    fn draw_still(&mut self, fit: Fit, mph: bool, layout: Layout) {
        // Black round it: the truck's own display is covered whole, whatever part of it the cluster takes.
        self.still.fill(Color::BLACK);
        self.cover = None;
        let badge = self.badge.as_ref().map(|badge| badge.inked(self.look.dial_ink));
        match layout {
            Layout::Gauges | Layout::Trip => {
                let mut canvas = Canvas::new(&mut self.still, fit, layout, &self.bold, &self.plain, self.look);
                canvas.faces(mph);
                canvas.badge(badge.as_ref());
            }
            Layout::Quiet => {}
            Layout::Map => {
                let mut cover = Pixmap::new(WIDTH, HEIGHT).expect("a size that isn't 0");
                let mut canvas = Canvas::new(&mut cover, fit, layout, &self.bold, &self.plain, self.look);
                canvas.cockpit_faces(mph);
                canvas.badge(badge.as_ref());
                self.cover = Some(Cover::new(cover));
            }
        }
    }

    /// The map and the dials' faces over it, into `still`.
    fn draw_map(&mut self, fit: Fit, scene: Option<&Scene>) {
        let mut canvas = Canvas::new(&mut self.still, fit, Layout::Map, &self.bold, &self.plain, self.look);
        canvas.map(scene);
        if let Some(cover) = &self.cover {
            cover.over(&mut self.still);
        }
        // Moved on the display, or smaller: nothing past its edges.
        let edges = Canvas::new(&mut self.still, fit, Layout::Map, &self.bold, &self.plain, self.look).edges();
        if edges != WHOLE {
            for y in 0..HEIGHT {
                let row = &mut self.still.data_mut()[(y * WIDTH * 4) as usize..((y + 1) * WIDTH * 4) as usize];
                for (x, pixel) in row.chunks_exact_mut(4).enumerate() {
                    let x = x as u32;
                    if y < edges.top || y >= edges.bottom || x < edges.left || x >= edges.right {
                        pixel.copy_from_slice(&[0, 0, 0, 255]);
                    }
                }
            }
        }
    }
}

impl State {
    /// What `part` shows of it, the rest left out: the same as long as the part looks the same.
    fn of(&self, part: Part, layout: Layout) -> Self {
        let common = Self { on: true, mph: self.mph, accent: self.accent, ..Self::default() };
        // A side with nothing in it looks the same however bright.
        let glow = |blind: Blind, side: usize| if blind == Blind::Clear { 1.0 } else { self.blind_glow[side] };
        let glows = [glow(self.blind_left, 0), glow(self.blind_right, 1)];
        match part {
            Part::Speed => Self {
                speed: self.speed,
                limit: self.limit,
                cruise: self.cruise,
                blind_left: self.blind_left,
                blind_glow: [glows[0], 1.0],
                sweep: [self.sweep[0], 0.0],
                ..common
            },
            Part::Engine => Self { rpm: self.rpm, gear: self.gear, blind_right: self.blind_right, blind_glow: [1.0, glows[1]], sweep: [0.0, self.sweep[1]], ..common },
            // The speed only for the parking brake's warning: not as it changes.
            Part::Middle => Self {
                rpm: 0.0,
                gear: 0,
                speed: self.rolling(),
                limit: 0.0,
                cruise: 0.0,
                blind_left: Blind::Clear,
                blind_right: Blind::Clear,
                blind_glow: [1.0; 2],
                sweep: [0.0; 2],
                trip: if layout == Layout::Trip { self.trip.clone() } else { Vec::new() },
                turn_near: layout == Layout::Trip && self.turn_near,
                ..self.clone()
            },
            Part::Quiet => {
                // As its figure shows it: whole miles or kilometres an hour.
                let units = if self.mph { 2.236_936 } else { 3.6 };
                Self {
                    speed: (self.speed.abs() * units).round() / units,
                    rpm: 0.0,
                    range: 0.0,
                    ad_blue: 0.0,
                    odometer: 0.0,
                    low_beam: false,
                    blind_glow: glows,
                    arrival: String::new(),
                    remaining: String::new(),
                    media: String::new(),
                    sweep: [0.0; 2],
                    filled: 1.0,
                    notice: None,
                    notice_out: 0.0,
                    trip: Vec::new(),
                    turn_near: false,
                    ..self.clone()
                }
            }
            Part::Top => Self {
                left: self.left,
                right: self.right,
                low_beam: self.low_beam,
                high_beam: self.high_beam,
                parking: self.parking,
                clock: if self.next.is_none() { self.clock.clone() } else { String::new() },
                next: self.next.clone(),
                arrival: self.arrival.clone(),
                remaining: self.remaining.clone(),
                ..common
            },
            Part::Bottom => Self {
                rpm: 0.0,
                gear: 0,
                speed: self.rolling(),
                limit: 0.0,
                cruise: 0.0,
                odometer: 0.0,
                left: false,
                right: false,
                low_beam: false,
                high_beam: false,
                clock: String::new(),
                next: None,
                arrival: String::new(),
                remaining: String::new(),
                blind_left: Blind::Clear,
                blind_right: Blind::Clear,
                blind_glow: [1.0; 2],
                sweep: [0.0; 2],
                trip: Vec::new(),
                turn_near: false,
                ..self.clone()
            },
        }
    }

    fn rolling(&self) -> f32 {
        if self.parking && self.speed.abs() > 1.5 { 2.0 } else { 0.0 }
    }
}

/// `patch` of one picture into another.
fn copy(from: &Pixmap, to: &mut Pixmap, patch: Patch) {
    for row in rows(patch) {
        to.data_mut()[row.clone()].copy_from_slice(&from.data()[row]);
    }
}

/// A picture laid over others: its pixels, and how much of what's under each shows through, a byte for each of the pixel's
/// own, so many are laid at once.
struct Cover {
    picture: Pixmap,
    through: Vec<u8>,
    /// Where in it there's anything: stretches of its bytes.
    stretches: Vec<std::ops::Range<usize>>,
}

const ROW: usize = WIDTH as usize * 4;

impl Cover {
    /// Nothing yet.
    fn empty() -> Self {
        let picture = Pixmap::new(WIDTH, HEIGHT).expect("a size that isn't 0");
        Self { through: vec![255; picture.data().len()], picture, stretches: Vec::new() }
    }

    fn new(picture: Pixmap) -> Self {
        let mut cover = Self { picture, ..Self::empty() };
        for (index, pixel) in cover.picture.data().chunks_exact(4).enumerate() {
            let at = index * 4;
            match cover.stretches.last_mut() {
                _ if pixel[3] == 0 => {}
                Some(last) if last.end == at && !at.is_multiple_of(ROW) => last.end = at + 4,
                _ => cover.stretches.push(at..at + 4),
            }
        }
        cover.settle(WHOLE);
        cover
    }

    /// `patch` drawn anew.
    fn settle(&mut self, patch: Patch) {
        for row in rows(patch) {
            let (pixels, through) = (&self.picture.data()[row.clone()], &mut self.through[row]);
            for (pixel, through) in pixels.chunks_exact(4).zip(through.chunks_exact_mut(4)) {
                through.fill(255 - pixel[3]);
            }
        }
    }

    /// Over `under`, which has nothing see-through (both premultiplied).
    fn over(&self, under: &mut Pixmap) {
        for stretch in &self.stretches {
            self.lay(stretch.clone(), under);
        }
    }

    /// `patch` of it alone.
    fn over_in(&self, patch: Patch, under: &mut Pixmap) {
        rows(patch).for_each(|row| self.lay(row, under));
    }

    fn lay(&self, bytes: std::ops::Range<usize>, under: &mut Pixmap) {
        let (top, through) = (&self.picture.data()[bytes.clone()], &self.through[bytes.clone()]);
        for ((under, top), through) in under.data_mut()[bytes].iter_mut().zip(top).zip(through) {
            let shown = u16::from(*under) * u16::from(*through) + 128;
            *under = top.wrapping_add(((shown + (shown >> 8)) >> 8) as u8);
        }
    }

    /// Nothing in `patch` any more, to be drawn anew.
    fn clear(&mut self, patch: Patch) {
        rows(patch).for_each(|row| self.picture.data_mut()[row].fill(0));
    }
}

/// The bytes of each row of a patch.
fn rows(patch: Patch) -> impl Iterator<Item = std::ops::Range<usize>> {
    (patch.top as usize..patch.bottom as usize)
        .map(move |y| y * ROW + patch.left as usize * 4..y * ROW + patch.right as usize * 4)
}

/// Needles that glide: the game's figures as they jump about, followed as a real needle does.
#[derive(Clone, Copy, Debug, Default)]
pub struct Needles {
    speed: f32,
    rpm: f32,
    known: bool,
}

/// How quickly they follow, seconds: most of the way there in this long.
const NEEDLE_TIME: f32 = 0.085;

impl Needles {
    /// `state` with its needles where they are `seconds` after they were last asked for.
    pub fn follow(&mut self, state: &mut State, seconds: f32) {
        // Not from where they were before the display was dark, or the truck another.
        if !self.known || !state.on || !(0.0..0.6).contains(&seconds) {
            *self = Self { speed: state.speed, rpm: state.rpm, known: state.on };
        }
        let share = 1.0 - (-seconds.clamp(0.0, 0.6) / NEEDLE_TIME).exp();
        let glide = |now: &mut f32, to: f32, there: f32| {
            *now += (to - *now) * share;
            if (to - *now).abs() < there {
                *now = to;
            }
        };
        glide(&mut self.speed, state.speed, 0.02);
        glide(&mut self.rpm, state.rpm, 2.0);
        (state.speed, state.rpm) = (self.speed, self.rpm);
    }
}

/// A colour as the picture has it: blue first.
fn colour(rgb: u32, alpha: f32) -> Color {
    let part = |shift: u32| ((rgb >> shift) & 0xff) as f32 / 255.0;
    Color::from_rgba(part(0), part(8), part(16), alpha.clamp(0.0, 1.0)).unwrap_or(Color::BLACK)
}

fn paint(rgb: u32, alpha: f32) -> Paint<'static> {
    Paint { shader: Shader::SolidColor(colour(rgb, alpha)), anti_alias: true, ..Paint::default() }
}

/// A place `radius` from `middle` at `angle` (degrees, clockwise from straight up).
fn at(middle: (f32, f32), radius: f32, angle: f32) -> (f32, f32) {
    let (sin, cos) = angle.to_radians().sin_cos();
    (middle.0 + radius * sin, middle.1 - radius * cos)
}

fn arc(middle: (f32, f32), radius: f32, from: f32, to: f32) -> Option<Path> {
    let mut path = PathBuilder::new();
    arc_onto(&mut path, middle, radius, from, to);
    path.finish()
}

fn arc_onto(path: &mut PathBuilder, middle: (f32, f32), radius: f32, from: f32, to: f32) {
    let steps = ((to - from).abs() / 30.0).ceil().max(1.0) as usize;
    let step = (to - from) / steps as f32;
    // A cubic for each step, as near a circle as the eye tells.
    let reach = 4.0 / 3.0 * (step.to_radians() / 4.0).tan() * radius;
    let start = at(middle, radius, from);
    path.move_to(start.0, start.1);
    for index in 0..steps {
        let (a, b) = (from + step * index as f32, from + step * (index + 1) as f32);
        let ((ax, ay), (bx, by)) = (at(middle, radius, a), at(middle, radius, b));
        let ((sa, ca), (sb, cb)) = (a.to_radians().sin_cos(), b.to_radians().sin_cos());
        path.cubic_to(ax + ca * reach, ay + sa * reach, bx - cb * reach, by - sb * reach, bx, by);
    }
}

fn lines(points: &[(f32, f32)], closed: bool) -> Option<Path> {
    let mut path = PathBuilder::new();
    for (index, &(x, y)) in points.iter().enumerate() {
        if index == 0 { path.move_to(x, y) } else { path.line_to(x, y) }
    }
    if closed {
        path.close();
    }
    path.finish()
}

fn round_rect(x: f32, y: f32, width: f32, height: f32, radius: f32) -> Option<Path> {
    let r = radius.min(width / 2.0).min(height / 2.0);
    let k = r * 0.5523;
    let (right, bottom) = (x + width, y + height);
    let mut path = PathBuilder::new();
    path.move_to(x + r, y);
    path.line_to(right - r, y);
    path.cubic_to(right - r + k, y, right, y + r - k, right, y + r);
    path.line_to(right, bottom - r);
    path.cubic_to(right, bottom - r + k, right - r + k, bottom, right - r, bottom);
    path.line_to(x + r, bottom);
    path.cubic_to(x + r - k, bottom, x, bottom - r + k, x, bottom - r);
    path.line_to(x, y + r);
    path.cubic_to(x, y + r - k, x + r - k, y, x + r, y);
    path.close();
    path.finish()
}

#[derive(Clone, Copy)]
enum Align {
    Left,
    Middle,
    Right,
}

struct Canvas<'a> {
    picture: &'a mut Pixmap,
    place: Transform,
    down: f32,
    layout: Layout,
    bold: &'a Font,
    plain: &'a Font,
    look: &'static Look,
}

impl<'a> Canvas<'a> {
    fn new(picture: &'a mut Pixmap, fit: Fit, layout: Layout, bold: &'a Font, plain: &'a Font, look: &'static Look) -> Self {
        // Laid out in the shape it's seen in; the picture is stretched over the display, whatever its shape.
        let (across, share) = (fit.across.clamp(0.3, 1.0), fit.down.clamp(0.3, 1.0));
        let down = down_of(fit);
        let (width, height) = (WIDTH as f32 * across, HEIGHT as f32 * share);
        let left = (WIDTH as f32 - width) / 2.0 + fit.right.clamp(-1.0, 1.0) * WIDTH as f32 / 2.0;
        let top = (HEIGHT as f32 - height) / 2.0 + fit.lower.clamp(-1.0, 1.0) * HEIGHT as f32 / 2.0;
        let place = Transform::from_row(width / ACROSS, 0.0, 0.0, height / down, left, top);
        // The night's own, whatever the theme.
        let look = if layout == Layout::Quiet { &LOOKS[0] } else { look };
        Self { picture, place, down, layout, bold, plain, look }
    }

    /// The dials' radius, and their middles.
    fn dials(&self) -> (f32, (f32, f32), (f32, f32)) {
        if self.layout == Layout::Map {
            // Under the turn's room, whole: that goes from side to side.
            let radius = ((self.down - TOP_ROOM - 52.0) / 2.0).min(144.0);
            let (x, y) = (radius + 34.0, (self.down / 2.0 + 14.0).max(TOP_ROOM + radius + 27.0));
            return (radius, (x, y), (ACROSS - x, y));
        }
        let radius = ((self.down - 56.0) / 2.0).min(204.0);
        let y = self.down / 2.0 + 6.0;
        (radius, (radius + 34.0, y), (ACROSS - radius - 34.0, y))
    }

    /// Where a stretch of the layout is in the picture, its edges' softness with it.
    fn pixels(&self, left: f32, top: f32, right: f32, bottom: f32) -> Patch {
        let x = |at: f32| at * self.place.sx + self.place.tx;
        let y = |at: f32| at * self.place.sy + self.place.ty;
        let low = |at: f32, most: u32| (at.floor() - 1.0).clamp(0.0, most as f32) as u32;
        let high = |at: f32, most: u32| (at.ceil() + 1.0).clamp(0.0, most as f32) as u32;
        let (left, top) = (low(x(left), WIDTH), low(y(top), HEIGHT));
        Patch { left, top, right: high(x(right), WIDTH).max(left), bottom: high(y(bottom), HEIGHT).max(top) }
    }

    /// The whole layout's.
    fn edges(&self) -> Patch {
        let whole = self.pixels(0.0, 0.0, ACROSS, self.down);
        if (self.place.sx * ACROSS).round() as u32 >= WIDTH && (self.place.sy * self.down).round() as u32 >= HEIGHT && self.place.tx == 0.0 && self.place.ty == 0.0 {
            return WHOLE;
        }
        whole
    }

    /// What `part` is drawn in. No two of a layout's meet.
    fn patch(&self, part: Part) -> Patch {
        let (radius, speed, engine) = self.dials();
        let beside = radius + 25.0;
        match (part, self.layout) {
            (Part::Quiet, _) => self.pixels(0.0, 0.0, ACROSS, self.down),
            (Part::Speed, Layout::Gauges | Layout::Trip | Layout::Quiet) => self.pixels(0.0, 0.0, speed.0 + beside, self.down),
            (Part::Engine, Layout::Gauges | Layout::Trip | Layout::Quiet) => self.pixels(engine.0 - beside, 0.0, ACROSS, self.down),
            // To the display's side, where the blind spot's light is.
            (Part::Speed, Layout::Map) => self.pixels(0.0, TOP_ROOM + 1.0, speed.0 + beside, self.down),
            (Part::Engine, Layout::Map) => self.pixels(engine.0 - beside, TOP_ROOM + 1.0, ACROSS, self.down),
            (Part::Middle, _) => self.pixels(speed.0 + beside + 3.0, 0.0, engine.0 - beside - 3.0, self.down),
            (Part::Top, _) => self.pixels(0.0, 0.0, ACROSS, TOP_ROOM - 2.0),
            (Part::Bottom, _) => self.pixels(speed.0 + beside + 3.0, self.down - BOTTOM_ROOM, engine.0 - beside - 3.0, self.down),
        }
    }

    fn part(&mut self, part: Part, state: &State) {
        let (radius, speed, engine) = self.dials();
        match part {
            Part::Speed => {
                // Under the needle and the figure: they stay as clear as ever.
                self.blind_light(state.blind_left, state.blind_glow[0], false);
                self.speed(state, radius, speed);
            }
            Part::Engine => {
                self.blind_light(state.blind_right, state.blind_glow[1], true);
                self.engine(state, radius, engine);
            }
            Part::Middle => self.middle(state, speed.0 + radius + 28.0, engine.0 - radius - 28.0),
            Part::Quiet => self.quiet(state),
            Part::Top => self.top(state),
            Part::Bottom => self.bottom(state, speed.0 + radius + 28.0, engine.0 - radius - 28.0),
        }
    }

    /// Where on the map the truck is.
    fn truck(&self) -> (f32, f32) {
        (ACROSS / 2.0, self.down * 0.72)
    }

    /// The map, the truck on it.
    fn map(&mut self, scene: Option<&Scene>) {
        let whole = Rect::from_xywh(0.0, 0.0, ACROSS, self.down);
        if let Some(whole) = whole {
            self.picture.fill_rect(whole, &paint(map::LAND, 1.0), self.place, None);
        }
        let Some(scene) = scene else { return };
        let truck = self.truck();
        let view = View::new(scene.eye, ACROSS, self.down, truck);
        for (rgb, polygon, path) in view.shapes(scene.tiles, scene.route) {
            let rule = if polygon { FillRule::EvenOdd } else { FillRule::Winding };
            self.picture.fill_path(&path, &paint(rgb, 1.0), rule, self.place, None);
        }
        for (stop, place, size) in view.stops(scene.tiles) {
            self.stop(stop, place, size);
        }
        // The truck: the Maps app's arrow.
        let (x, y) = truck;
        self.fill(arc(truck, 25.0, 0.0, 360.0), &paint(WHITE, 1.0));
        self.fill(arc(truck, 21.0, 0.0, 360.0), &paint(0x0a7cff, 1.0));
        self.fill(lines(&[(x, y - 12.0), (x + 9.0, y + 9.0), (x, y + 4.5), (x - 9.0, y + 9.0)], true), &paint(WHITE, 1.0));
    }

    /// A gas station or a place to rest, a badge on the map.
    fn stop(&mut self, stop: Stop, (x, y): (f32, f32), size: f32) {
        let half = 15.0 * size;
        self.fill(round_rect(x - half - 2.0, y - half - 2.0, half * 2.0 + 4.0, half * 2.0 + 4.0, 9.0 * size), &paint(0x07141b, 0.8));
        let rgb = match stop {
            Stop::Fuel => 0xff8a1f,
            Stop::Parking => 0x2f7bf6,
        };
        self.fill(round_rect(x - half, y - half, half * 2.0, half * 2.0, 8.0 * size), &paint(rgb, 1.0));
        match stop {
            Stop::Parking => {
                self.words(Weight::Bold, "P", 23.0 * size, (x, y + 8.2 * size), Align::Middle, WHITE, 1.0);
            }
            Stop::Fuel => {
                // The pump: its body, its window, its hose.
                let point = |dx: f32, dy: f32| (x + dx * size, y + dy * size);
                let (left, top) = point(-8.5, -9.0);
                self.fill(round_rect(left, top, 11.0 * size, 18.0 * size, 2.0 * size), &paint(WHITE, 1.0));
                let (left, top) = point(-6.0, -6.5);
                self.fill(round_rect(left, top, 6.0 * size, 5.0 * size, 1.0 * size), &paint(rgb, 1.0));
                let hose = [point(2.5, 1.0), point(5.0, 1.0), point(5.0, 6.0), point(8.0, 6.0), point(8.0, -3.0), point(4.5, -7.0)];
                self.line(lines(&hose, false), &paint(WHITE, 1.0), 1.9 * size);
            }
        }
    }

    /// The dials' faces over the map, on dark glass.
    fn cockpit_faces(&mut self, mph: bool) {
        let (radius, speed, engine) = self.dials();
        // The far of the map goes dark.
        let view = View::new(Eye { at: [0.0; 2], facing: [0.0, -1.0], scale: 1.0 }, ACROSS, self.down, self.truck());
        let from = view.horizon().max(0.0);
        let far = from + self.down * 0.3;
        self.shade(Rect::from_xywh(0.0, 0.0, ACROSS, far), (0.0, from), (0.0, far), 0x081a22, 1.0);
        for (from, to) in [(0.0, ACROSS * 0.36), (ACROSS, ACROSS * 0.64)] {
            let side = Rect::from_xywh(f32::min(from, to), 0.0, (from - to).abs(), self.down);
            self.shade(side, (from, 0.0), (to, 0.0), 0x04070a, 0.96);
        }
        for middle in [speed, engine] {
            self.dial_glass(middle, radius);
        }
        self.dial_faces(mph);
    }

    /// Both dials without their values, and what they're counted in.
    fn dial_faces(&mut self, mph: bool) {
        let (speed, engine) = self.dials_of(mph);
        self.face(speed);
        self.face(engine);
        self.eco(engine);
        let (rgb, radius) = (self.look.dial_faint, speed.radius);
        let (_, _, size, lower) = self.figure(radius);
        self.words(Weight::Regular, if mph { "mph" } else { "km/h" }, size, (speed.middle.0, speed.middle.1 + lower), Align::Middle, rgb, 1.0);
        let place = (engine.middle.0, engine.middle.1 + radius * 0.80);
        self.words(Weight::Regular, "x100 rpm", if radius < 150.0 { 17.0 } else { 18.0 }, place, Align::Middle, rgb, 0.9);
    }

    fn dials_of(&self, mph: bool) -> (Dial, Dial) {
        let (radius, speed, engine) = self.dials();
        let (top, step) = top_speed(mph);
        (
            Dial { middle: speed, radius, top, step, red: None },
            Dial { middle: engine, radius, top: TOP_RPM / 100.0, step: 5.0, red: Some(RED_RPM / 100.0) },
        )
    }

    fn fill(&mut self, path: Option<Path>, paint: &Paint) {
        if let Some(path) = path {
            self.picture.fill_path(&path, paint, FillRule::Winding, self.place, None);
        }
    }

    fn line(&mut self, path: Option<Path>, paint: &Paint, width: f32) {
        if let Some(path) = path {
            let stroke = Stroke { width, line_cap: LineCap::Round, line_join: LineJoin::Round, ..Stroke::default() };
            self.picture.stroke_path(&path, paint, &stroke, self.place, None);
        }
    }

    /// A line with flat ends: an arc's, meeting the next.
    fn band(&mut self, path: Option<Path>, paint: &Paint, width: f32) {
        if let Some(path) = path {
            let stroke = Stroke { width, ..Stroke::default() };
            self.picture.stroke_path(&path, paint, &stroke, self.place, None);
        }
    }

    /// Words whose capitals stand `size` px type high, their line at `y`; how wide they came.
    fn words(&mut self, font: Weight, words: &str, size: f32, place: (f32, f32), align: Align, rgb: u32, alpha: f32) -> f32 {
        let font = if font == Weight::Bold { self.bold } else { self.plain };
        let width = font.width(words, size);
        let x = match align {
            Align::Left => place.0,
            Align::Middle => place.0 - width / 2.0,
            Align::Right => place.0 - width,
        };
        if let Some(path) = font.outline(words, size, x, place.1) {
            self.picture.fill_path(&path, &paint(rgb, alpha), FillRule::Winding, self.place, None);
        }
        width
    }

    /// Words made to fit `room`: smaller to a point, then cut short.
    fn fitted(&mut self, font: Weight, words: &str, size: f32, room: f32, place: (f32, f32), align: Align, rgb: u32, alpha: f32) {
        let face = if font == Weight::Bold { self.bold } else { self.plain };
        let width = face.width(words, size);
        let smaller = if width > room { (size * room / width).max(size * 0.7) } else { size };
        let mut shown = words.to_owned();
        while face.width(&shown, smaller) > room && shown.chars().count() > 2 {
            let mut kept: Vec<char> = shown.trim_end_matches('…').chars().collect();
            kept.pop();
            shown = kept.into_iter().collect::<String>().trim_end().to_owned() + "…";
        }
        self.words(font, &shown, smaller, place, align, rgb, alpha);
    }

    /// Words on as many lines as they take in `room`, two at most.
    fn wrapped(&self, words: &str, size: f32, room: f32) -> Vec<String> {
        let (mut first, mut second) = (String::new(), String::new());
        for word in words.split_whitespace() {
            let longer = format!("{first} {word}");
            let line = if second.is_empty() && (first.is_empty() || self.plain.width(&longer, size) <= room) {
                &mut first
            } else {
                &mut second
            };
            if !line.is_empty() {
                line.push(' ');
            }
            line.push_str(word);
        }
        [first, second].into_iter().filter(|line| !line.is_empty()).collect()
    }

    /// The ground and the dials' faces.
    fn faces(&mut self, mph: bool) {
        self.ground();
        self.dial_faces(mph);
    }

    /// The speed alone, and only what matters beside it.
    fn quiet(&mut self, state: &State) {
        self.blind_light(state.blind_left, state.blind_glow[0], false);
        self.blind_light(state.blind_right, state.blind_glow[1], true);
        let (x, down) = (ACROSS / 2.0, self.down);
        let units = if state.mph { 2.236_936 } else { 3.6 };
        let speed = (state.speed.abs() * units).round();
        let limit = (state.limit * units).round();
        let over = limit > 0.0 && speed > limit;
        let size = (down * 0.42).min(200.0);
        let line = down * 0.52 + size * 0.36;
        self.words(Weight::Bold, &format!("{}", speed as i32), size, (x, line), Align::Middle, if over { 0xff6a61 } else { 0xe6e8ec }, 1.0);
        self.words(Weight::Regular, if state.mph { "mph" } else { "km/h" }, 24.0, (x, line + 34.0), Align::Middle, GREY, 0.9);
        let middle = line - size * 0.36;
        if limit > 0.0 {
            self.limit_sign(limit, (290.0, middle), 42.0);
        }
        if state.cruise > 0.0 {
            let y = middle + if limit > 0.0 { 84.0 } else { 10.0 };
            self.words(Weight::Bold, &format!("SET {}", (state.cruise * units).round() as i32), 28.0, (290.0, y), Align::Middle, GREEN, 0.9);
        }
        let right = ACROSS - 290.0;
        self.words(Weight::Bold, &gear_name(state.gear), 72.0, (right, middle + 26.0), Align::Middle, 0xe6e8ec, 0.9);
        self.indicator((x - 250.0, 44.0), -1.0, state.left);
        self.indicator((x + 250.0, 44.0), 1.0, state.right);
        if let Some(next) = &state.next {
            let far = self.bold.width(&next.distance, 38.0).min(300.0);
            let start = x - (58.0 + 14.0 + far) / 2.0;
            self.turn(next, (start, 14.0), 58.0);
            self.fitted(Weight::Bold, &next.distance, 38.0, far + 1.0, (start + 72.0, 57.0), Align::Left, 0xe6e8ec, 1.0);
        }
        let foot = down - 34.0;
        self.words(Weight::Regular, &state.clock, 28.0, (ACROSS - 46.0, foot + 8.0), Align::Right, GREY, 1.0);
        let mut at = 62.0;
        for (on, rgb, lamp) in [(state.high_beam, BLUE, Lamp::High), (state.parking, RED, Lamp::Parking)] {
            if on {
                self.lamp((at, foot), true, rgb, lamp);
                at += 62.0;
            }
        }
        if let Some((words, bad)) = state.warning() {
            self.warning(words, bad, (x, foot + 6.0));
        }
    }

    fn limit_sign(&mut self, limit: f32, sign: (f32, f32), radius: f32) {
        self.fill(arc(sign, radius, 0.0, 360.0), &paint(WHITE, 1.0));
        self.band(arc(sign, radius * 0.907, 0.0, 360.0), &paint(0xe0251b, 1.0), radius * 0.222);
        let figure = format!("{}", limit as i32);
        let size = radius * if figure.len() > 2 { 0.74 } else { 0.926 };
        self.words(Weight::Bold, &figure, size, (sign.0, sign.1 + size * 0.36), Align::Middle, 0x111111, 1.0);
    }

    fn speed(&mut self, state: &State, radius: f32, speed_at: (f32, f32)) {
        let (look, (dial, _)) = (self.look, self.dials_of(state.mph));
        let units = if state.mph { 2.236_936 } else { 3.6 };
        let speed = state.speed.abs() * units;
        let limit = (state.limit * units).round();
        let over = limit > 0.0 && speed.round() > limit;
        let share = (speed / dial.top).max(state.sweep[0]);
        self.value(dial, share, if over { RED } else { state.accent }, look.second.filter(|_| !over && state.accent == look.accent));
        if limit > 0.0 && limit <= dial.top {
            self.limit_mark(dial, limit);
        }
        let figure = format!("{}", if look.counts { share * dial.top } else { speed }.round().max(speed.round()) as i32);
        let (size, lower, ..) = self.figure(radius);
        self.words(Weight::Bold, &figure, size, (speed_at.0, speed_at.1 + lower), Align::Middle, if over { look.too_fast() } else { look.dial_ink }, 1.0);
        let below = speed_at.1 + radius * 0.66;
        if limit > 0.0 {
            let sign = (speed_at.0 - if state.cruise > 0.0 { 34.0 } else { 0.0 }, below + 14.0);
            self.limit_sign(limit, sign, 27.0);
        }
        if state.cruise > 0.0 {
            let (x, green) = (speed_at.0 + if limit > 0.0 { 36.0 } else { 0.0 }, look.green());
            self.words(Weight::Bold, &format!("{}", (state.cruise * units).round() as i32), 28.0, (x, below + 16.0), Align::Middle, green, 1.0);
            self.words(Weight::Regular, "SET", 14.0, (x, below + 35.0), Align::Middle, green, 0.85);
        }
    }

    fn engine(&mut self, state: &State, radius: f32, rpm_at: (f32, f32)) {
        let (look, (_, dial)) = (self.look, self.dials_of(state.mph));
        let fast = state.rpm >= RED_RPM;
        let other = look.second.filter(|_| !fast && state.accent == look.accent);
        self.value(dial, (state.rpm / TOP_RPM).max(state.sweep[1]), if fast { RED } else { state.accent }, other);
        let (size, lower, small, under) = self.figure(radius);
        self.words(Weight::Bold, &gear_name(state.gear), size, (rpm_at.0, rpm_at.1 + lower), Align::Middle, look.dial_ink, 1.0);
        self.words(Weight::Regular, "gear", small, (rpm_at.0, rpm_at.1 + under), Align::Middle, look.dial_faint, 1.0);
    }

    /// Over the map: the next turn large (the clock, without a route), the indicators beside it, the lamps that are on.
    fn top(&mut self, state: &State) {
        let (x, wide, high) = (ACROSS / 2.0, 640.0, 104.0);
        let (from, head) = (x - wide / 2.0, 14.0);
        self.indicator((from - 34.0, head + 30.0), -1.0, state.left);
        self.indicator((from + wide + 34.0, head + 30.0), 1.0, state.right);
        let lamp = |canvas: &mut Self, x: f32, on: bool, rgb: u32, lamp: Lamp| {
            if on {
                canvas.fill(round_rect(x - 27.0, head + 62.0, 54.0, 44.0, 16.0), &paint(canvas.look.glass, 0.72));
                canvas.lamp((x, head + 84.0), true, rgb, lamp);
            }
        };
        if state.high_beam {
            lamp(self, from - 34.0, true, BLUE, Lamp::High);
        } else {
            lamp(self, from - 34.0, state.low_beam, GREEN, Lamp::Low);
        }
        lamp(self, from + wide + 34.0, state.parking, RED, Lamp::Parking);
        self.fill(round_rect(from, head, wide, high, 28.0), &paint(self.look.glass, 0.88));
        let Some(next) = &state.next else {
            self.words(Weight::Bold, &state.clock, 58.0, (x, head + 72.0), Align::Middle, self.look.ink, 1.0);
            return;
        };
        self.turn(next, (from + 18.0, head + 13.0), 78.0);
        // When it arrives, at the right; the turn has the rest.
        let trip = if state.arrival.is_empty() { 0.0 } else { 176.0 };
        if trip > 0.0 {
            let edge = from + wide - 22.0;
            self.fitted(Weight::Bold, &state.remaining, 25.0, trip, (edge, head + 47.0), Align::Right, self.look.ink, 1.0);
            self.fitted(Weight::Regular, &state.arrival, 20.0, trip, (edge, head + 76.0), Align::Right, self.look.faint, 1.0);
        }
        let start = from + 112.0;
        let words = wide - 112.0 - 22.0 - if trip > 0.0 { trip + 16.0 } else { 0.0 };
        self.fitted(Weight::Bold, &next.distance, 50.0, words, (start, head + 54.0), Align::Left, self.look.ink, 1.0);
        self.fitted(Weight::Regular, &next.words, 24.0, words, (start, head + 85.0), Align::Left, self.look.soft, 1.0);
    }

    /// Over the map: the tanks, and what's wrong or what plays.
    fn bottom(&mut self, state: &State, left: f32, right: f32) {
        let (x, room, down) = ((left + right) / 2.0, right - left, self.down);
        let wide = room.min(760.0);
        let (from, head, high) = (x - wide / 2.0, down - 60.0, 50.0);
        self.fill(round_rect(from, head, wide, high, 18.0), &paint(self.look.glass, 0.88));
        let each = (wide - 32.0 - 3.0 * 22.0) / 4.0;
        for (index, (name, figure, share, rgb)) in tanks(state).into_iter().enumerate() {
            self.tank((from + 16.0 + (each + 22.0) * index as f32, head + 9.0), each, name, &figure, share * state.filled, (rgb, state.accent));
        }
        let line = head - 18.0;
        let warning = state.warning();
        if let Some(notice) = state.told(warning) {
            self.notice(notice, state.notice_out, (x, head - 45.0), wide.min(620.0), 41.0, state.accent);
        } else if let Some((words, bad)) = warning {
            self.warning(words, bad, (x, line));
        } else if !state.media.is_empty() {
            let shown = self.plain.width(&state.media, 19.0).min(wide - 40.0) + 36.0;
            self.fill(round_rect(x - shown / 2.0, line - 23.0, shown, 32.0, 16.0), &paint(self.look.glass, 0.72));
            self.fitted(Weight::Regular, &state.media, 19.0, shown - 34.0, (x, line - 0.5), Align::Middle, self.look.soft, 1.0);
        }
    }

    fn warning(&mut self, words: &str, bad: bool, (x, line): (f32, f32)) {
        let width = self.bold.width(words, 22.0) + 40.0;
        self.fill(round_rect(x - width / 2.0, line - 27.0, width, 38.0, 19.0), &paint(if bad { RED } else { AMBER }, 1.0));
        let ink = if bad { WHITE } else { 0x1a1200 };
        self.words(Weight::Bold, words, 22.0, (x, line - 0.5), Align::Middle, ink, 1.0);
    }

    /// Between the dials: the lamps, the next turn (the clock, without a route), what's wrong, the tanks.
    fn middle(&mut self, state: &State, left: f32, right: f32) {
        let (x, room, down) = ((left + right) / 2.0, right - left, self.down);
        // The lamps along the top, the indicators at its ends.
        let top = 40.0;
        self.indicator((left + 26.0, top), -1.0, state.left);
        self.indicator((right - 26.0, top), 1.0, state.right);
        self.lamp((x - 64.0, top), state.low_beam, GREEN, Lamp::Low);
        self.lamp((x, top), state.high_beam, BLUE, Lamp::High);
        self.lamp((x + 64.0, top), state.parking, RED, Lamp::Parking);

        // The tanks along the bottom.
        let tanks = down - 104.0;
        let half = room / 2.0 - 12.0;
        for (index, (name, figure, share, rgb)) in self::tanks(state).into_iter().enumerate() {
            let place = (if index % 2 == 0 { left } else { x + 12.0 }, tanks + 52.0 * (index / 2) as f32);
            self.tank(place, half, name, &figure, share * state.filled, (rgb, state.accent));
        }

        // What's wrong, or what plays.
        let line = tanks - 44.0;
        let warning = state.warning();
        if let Some(notice) = state.told(warning) {
            self.notice(notice, state.notice_out, (x, line - 30.0), room, 58.0, state.accent);
        } else if let Some((words, bad)) = warning {
            self.warning(words, bad, (x, line));
        } else if !state.media.is_empty() {
            self.fitted(Weight::Regular, &state.media, 20.0, room, (x, line), Align::Middle, self.look.faint, 1.0);
        }

        // The next turn, or the clock.
        let (from, to) = (top + 34.0, line - 34.0);
        if self.layout == Layout::Trip && !state.trip.is_empty() && !(state.turn_near && state.next.is_some()) {
            let fits = (((to - from + 10.0) / 36.0) as usize).clamp(1, state.trip.len());
            let head = (from + to) / 2.0 - fits as f32 * 18.0;
            for (index, (name, figure)) in state.trip.iter().take(fits).enumerate() {
                let y = head + 36.0 * index as f32 + 25.0;
                let taken = self.bold.width(figure, 24.0).min(room * 0.6);
                self.fitted(Weight::Bold, figure, 24.0, room * 0.6, (right, y), Align::Right, self.look.ink, 1.0);
                self.fitted(Weight::Regular, name, 21.0, room - taken - 14.0, (left, y), Align::Left, self.look.faint, 1.0);
            }
            return;
        }
        let centre = (from + to) / 2.0;
        match &state.next {
            Some(next) => {
                // The arrow and how far, side by side; what to do under them, on two lines if it takes them.
                let told = self.wrapped(&next.words, 24.0, room);
                let size = (to - from - 34.0 - 28.0 * told.len() as f32).clamp(64.0, 112.0);
                let far = self.bold.width(&next.distance, 50.0).min(room - size - 16.0);
                let start = x - (size + 16.0 + far) / 2.0;
                let high = size + 12.0 + 28.0 * told.len() as f32;
                let head = centre - 14.0 - high / 2.0;
                self.turn(next, (start, head), size);
                let place = (start + size + 16.0, head + size / 2.0 + 18.0);
                self.fitted(Weight::Bold, &next.distance, 50.0, far + 1.0, place, Align::Left, self.look.ink, 1.0);
                for (index, line) in told.iter().enumerate() {
                    let y = head + size + 28.0 * (index + 1) as f32;
                    self.fitted(Weight::Regular, line, 24.0, room, (x, y), Align::Middle, self.look.soft, 1.0);
                }
                if !state.arrival.is_empty() {
                    let trip = format!("{}  ·  {}", state.arrival, state.remaining);
                    self.fitted(Weight::Regular, &trip, 21.0, room, (x, to - 6.0), Align::Middle, self.look.faint, 1.0);
                }
            }
            None => {
                self.words(Weight::Bold, &state.clock, 76.0, (x, centre + 16.0), Align::Middle, self.look.ink, 1.0);
                self.words(Weight::Regular, &distance(state.odometer, state.mph), 22.0, (x, centre + 50.0), Align::Middle, self.look.faint, 1.0);
            }
        }
    }

    fn indicator(&mut self, middle: (f32, f32), way: f32, on: bool) {
        let point = |x: f32, y: f32| (middle.0 + way * x, middle.1 + y);
        let arrow = [point(24.0, 0.0), point(0.0, -21.0), point(0.0, -9.0), point(-22.0, -9.0), point(-22.0, 9.0), point(0.0, 9.0), point(0.0, 21.0)];
        self.fill(lines(&arrow, true), &paint(if on { GREEN } else { self.look.track }, 1.0));
    }

    fn lamp(&mut self, middle: (f32, f32), on: bool, rgb: u32, lamp: Lamp) {
        let (x, y) = middle;
        let paint = paint(if on { rgb } else { self.look.track }, 1.0);
        match lamp {
            Lamp::Low | Lamp::High => {
                // The headlight: its glass to the right, its beams to the left, dipped or straight.
                let mut glass = PathBuilder::new();
                glass.move_to(x + 2.0, y - 13.0);
                glass.cubic_to(x + 24.0, y - 13.0, x + 24.0, y + 13.0, x + 2.0, y + 13.0);
                glass.close();
                self.fill(glass.finish(), &paint);
                let drop = if matches!(lamp, Lamp::Low) { 5.0 } else { 0.0 };
                for row in [-10.0, -3.4, 3.4, 10.0] {
                    self.line(lines(&[(x - 4.0, y + row), (x - 19.0, y + row + drop)], false), &paint, 3.2);
                }
            }
            Lamp::Parking => {
                self.line(arc((x, y), 13.0, 0.0, 360.0), &paint, 3.2);
                self.line(arc((x, y), 20.0, 50.0, 130.0), &paint, 3.2);
                self.line(arc((x, y), 20.0, 230.0, 310.0), &paint, 3.2);
                self.words(Weight::Bold, "P", 19.0, (x, y + 6.8), Align::Middle, if on { rgb } else { self.look.track }, 1.0);
            }
        }
    }

    /// The next turn's arrow, `size` square from `corner`.
    fn turn(&mut self, next: &Next, corner: (f32, f32), size: f32) {
        let unit = size / 48.0;
        let point = |x: f32, y: f32| (corner.0 + x * unit, corner.1 + y * unit);
        let thick = 5.4 * unit;
        let (bright, faint) = (paint(self.look.ink, 1.0), paint(self.look.ink, 0.32));
        let along = |angle: f32, far: f32, from: (f32, f32)| {
            let (sin, cos) = angle.to_radians().sin_cos();
            (from.0 + sin * far, from.1 - cos * far)
        };
        // A line and the arrowhead it ends in.
        let arrow = |canvas: &mut Self, from: (f32, f32), to: (f32, f32), paint: &Paint| {
            let length = (to.0 - from.0).hypot(to.1 - from.1).max(0.1);
            let (dx, dy) = ((to.0 - from.0) / length, (to.1 - from.1) / length);
            let back = (to.0 - dx * 5.0, to.1 - dy * 5.0);
            canvas.line(lines(&[point(from.0, from.1), point(back.0, back.1)], false), paint, thick);
            let head = [
                point(to.0 + dx * 4.0, to.1 + dy * 4.0),
                point(to.0 - dx * 6.0 - dy * 8.0, to.1 - dy * 6.0 + dx * 8.0),
                point(to.0 - dx * 6.0 + dy * 8.0, to.1 - dy * 6.0 - dx * 8.0),
            ];
            canvas.fill(lines(&head, true), paint);
        };
        let stem = [point(24.0, 45.0), point(24.0, 26.0)];
        match next.turn.as_str() {
            "arrive" => {
                self.line(lines(&[point(15.0, 44.0), point(15.0, 6.0)], false), &bright, thick);
                let flag = [point(15.0, 6.0), point(39.0, 6.0), point(33.0, 15.0), point(39.0, 24.0), point(15.0, 24.0)];
                self.fill(lines(&flag, true), &bright);
            }
            "keep-left" | "keep-right" => {
                let side = if next.turn == "keep-right" { 1.0 } else { -1.0 };
                self.line(lines(&stem, false), &bright, thick);
                arrow(self, (24.0, 26.0), (24.0 - side * 10.0, 8.0), &faint);
                arrow(self, (24.0, 26.0), (24.0 + side * 10.0, 8.0), &bright);
            }
            "exit-left" | "exit-right" => {
                let side = if next.turn == "exit-right" { 1.0 } else { -1.0 };
                self.line(lines(&[point(24.0, 45.0), point(24.0, 30.0)], false), &bright, thick);
                arrow(self, (24.0, 30.0), (24.0, 7.0), &faint);
                arrow(self, (24.0, 31.0), (24.0 + side * 15.0, 12.0), &bright);
            }
            "u-turn" => {
                self.line(lines(&[point(32.0, 45.0), point(32.0, 20.0)], false), &bright, thick);
                self.line(arc(point(24.0, 20.0), 8.0 * unit, 90.0, -90.0), &bright, thick);
                arrow(self, (16.0, 20.0), (16.0, 34.0), &bright);
            }
            "roundabout" => {
                let (middle, ring) = ((24.0, 22.0), 9.5);
                self.line(arc(point(middle.0, middle.1), ring * unit, 0.0, 360.0), &faint, thick * 0.85);
                self.line(lines(&[point(24.0, 46.0), point(24.0, middle.1 + ring)], false), &bright, thick);
                // Round from the bottom the way traffic goes, against the clock, to the exit.
                let exit = next.angle.clamp(-179.0, 179.0);
                self.line(arc(point(middle.0, middle.1), ring * unit, 180.0, exit), &bright, thick);
                arrow(self, along(exit, ring, middle), along(exit, ring + 9.0, middle), &bright);
            }
            _ => {
                // A turn: where the road goes.
                let angle = if next.angle == 0.0 && next.turn.contains("left") { -90.0 } else { next.angle };
                self.line(lines(&stem, false), &bright, thick);
                arrow(self, (24.0, 26.0), along(angle.clamp(-150.0, 150.0), 17.0, (24.0, 26.0)), &bright);
            }
        }
    }
}

/// The room over the map for the next turn, and under it for the tanks.
const TOP_ROOM: f32 = 126.0;
const BOTTOM_ROOM: f32 = 108.0;

/// The layout's height, its width being [`ACROSS`].
fn down_of(fit: Fit) -> f32 {
    ACROSS / (fit.shape * fit.across.clamp(0.3, 1.0) / fit.down.clamp(0.3, 1.0)).clamp(1.5, 4.0)
}

fn gear_name(gear: i32) -> String {
    match gear {
        0 => "N".to_owned(),
        gear if gear < 0 => format!("R{}", -gear),
        gear => format!("{gear}"),
    }
}

fn distance(km: f32, mph: bool) -> String {
    if mph { format!("{} mi", (km / 1.609_344).round() as i32) } else { format!("{} km", km as i32) }
}

/// The fuel, the AdBlue, the air and the water: each one's name and figure, how full it is, and in what colour.
fn tanks(state: &State) -> [(&'static str, String, f32, u32); 4] {
    let level = |value: f32| if value < LOW_FUEL { AMBER } else { WHITE };
    let water = if state.water >= HOT_WATER { RED } else { WHITE };
    let degrees =
        if state.mph { format!("{}°F", (state.water * 1.8 + 32.0).round() as i32) } else { format!("{}°C", state.water as i32) };
    let air = if state.air < LOW_AIR { RED } else { WHITE };
    let pressure = if state.mph { format!("{} psi", state.air as i32) } else { format!("{:.1} bar", state.air / 14.503_8) };
    [
        ("Fuel", distance(state.range, state.mph), state.fuel, level(state.fuel)),
        ("AdBlue", format!("{}%", (state.ad_blue * 100.0).round() as i32), state.ad_blue, level(state.ad_blue)),
        ("Air", pressure, state.air / 145.0, air),
        ("Water", degrees, (state.water - 30.0) / 90.0, water),
    ]
}

enum Lamp {
    Low,
    High,
    Parking,
}

/// The speed dial's last figure, and from one figure to the next.
fn top_speed(mph: bool) -> (f32, f32) {
    if mph { (80.0, 10.0) } else { (120.0, 20.0) }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAYOUTS: [Layout; 4] = [Layout::Gauges, Layout::Map, Layout::Trip, Layout::Quiet];

    fn driving() -> State {
        State {
            on: true,
            engine: true,
            speed: 23.9,
            limit: 22.22,
            cruise: 23.6,
            rpm: 1180.0,
            gear: 11,
            fuel: 0.62,
            range: 1240.0,
            ad_blue: 0.8,
            air: 128.0,
            water: 84.0,
            odometer: 214_533.0,
            low_beam: true,
            right: true,
            clock: "20:43".into(),
            next: Some(Next { turn: "exit-right".into(), angle: 32.0, distance: "2.4 km".into(), words: "Take the exit right".into() }),
            arrival: "Arrive 00:18".into(),
            remaining: "3 h 35 min".into(),
            media: "Rock Haul FM".into(),
            trip: [("Trip", "342 km"), ("Driving", "5 h 12 min"), ("Average", "71 km/h"), ("Fuel use", "29.4 L/100 km"), ("Rest in", "3 h 10 min"), ("Score", "92")].map(|(name, figure)| (name.into(), figure.into())).into(),
            ..State::default()
        }
    }

    fn pixel(picture: &[u8], x: u32, y: u32) -> [u8; 4] {
        let at = ((y * WIDTH + x) * 4) as usize;
        picture[at..at + 4].try_into().unwrap()
    }

    #[test]
    fn is_drawn_only_as_what_it_shows_changes() {
        let mut painter = Painter::new();
        let mut draw = |state: State| painter.draw(&state, Fit::default(), Layout::Gauges, None);
        assert_eq!(draw(driving()), vec![WHOLE]);
        assert!(draw(driving()).is_empty());
        // Less than shows.
        assert!(draw(State { rpm: 1181.0, ..driving() }).is_empty());
        // The one dial alone, not the whole picture.
        let engine = draw(State { rpm: 1240.0, ..driving() });
        assert!(engine.len() == 1 && engine[0].left > WIDTH / 2);
        assert_eq!(draw(State { rpm: 1240.0, speed: 20.0, fuel: 0.3, ..driving() }).len(), 2);
    }

    #[test]
    fn covers_the_display_whether_the_electrics_are_on_or_off() {
        let mut painter = Painter::new();
        for layout in LAYOUTS {
            painter.draw(&driving(), Fit::default(), layout, None);
            assert!(painter.picture().chunks_exact(4).all(|pixel| pixel[3] == 255));
            let off = State { on: false, ..driving() };
            assert_eq!(painter.draw(&off, Fit::default(), layout, None), vec![WHOLE]);
            assert!(painter.draw(&off, Fit::default(), layout, None).is_empty());
            assert!(painter.picture().chunks_exact(4).all(|pixel| pixel == [0, 0, 0, 255]));
            // Made smaller: black round it, not the truck's own.
            painter.draw(&driving(), Fit { across: 0.7, down: 0.7, ..Fit::default() }, layout, None);
            assert_eq!(pixel(painter.picture(), 5, 5), [0, 0, 0, 255]);
        }
    }

    /// Drawn a part at a time, it's as drawn whole: no part reaches out of its own patch, or into another's.
    #[test]
    fn a_part_drawn_alone_leaves_the_picture_as_drawn_whole() {
        let after = State {
            blind_left: Blind::Vehicle, blind_right: Blind::InTheWay, speed: 27.7, limit: 27.7, rpm: 2350.0, gear: -1, left: true, parking: true, high_beam: true, fuel: 0.05, media: "Another song, and a long one at that, by somebody".into(),
            next: Some(Next { turn: "u-turn".into(), angle: 180.0, distance: "12.8 km".into(), words: "Make a U-turn when it's possible to".into() }),
            ..driving()
        };
        for layout in LAYOUTS {
            for fit in [Fit::default(), Fit { shape: 2.67, across: 0.8, down: 0.9, right: 0.06, lower: -0.04 }, Fit { shape: 1.78, ..Fit::default() }, Fit { shape: 3.9, ..Fit::default() }] {
                for look in &LOOKS {
                let after = State { sweep: [0.7, 0.4], filled: 0.8, notice: Some(told()), notice_out: 0.8, ..after.clone() };
                let (mut parts, mut whole) = (Painter::new(), Painter::new());
                parts.set_look(look);
                whole.set_look(look);
                parts.draw(&driving(), fit, layout, None);
                parts.draw(&State { parking: true, ..driving() }, fit, layout, None);
                parts.draw(&after, fit, layout, None);
                whole.draw(&after, fit, layout, None);
                let off = parts.picture().iter().zip(whole.picture()).filter(|(a, b)| a.abs_diff(**b) > 1).count();
                assert_eq!(off, 0, "{} {layout:?} {fit:?}", look.id);
                }
            }
        }
    }

    #[test]
    fn swept_needles_are_no_further_back_than_where_they_should_be() {
        let mut painter = Painter::new();
        painter.draw(&State { sweep: [0.1; 2], ..driving() }, Fit::default(), Layout::Gauges, None);
        let swept = painter.picture().to_vec();
        painter.draw(&driving(), Fit::default(), Layout::Gauges, None);
        assert!(swept == painter.picture());
    }

    fn told() -> Notice {
        Notice { icon: Icon::Music, title: "Midnight Highway".into(), words: "Rock Haul FM".into() }
    }

    #[test]
    fn a_notification_never_covers_what_is_badly_wrong() {
        let state = State { notice: Some(told()), notice_out: 1.0, ..driving() };
        assert!(state.told(state.warning()).is_some());
        let low = State { fuel: 0.05, ..state.clone() };
        assert!(low.told(low.warning()).is_some());
        let bad = State { air: 40.0, ..state };
        assert!(bad.told(bad.warning()).is_none());
    }

    #[test]
    fn by_night_only_a_whole_step_of_the_speed_is_drawn() {
        let mut painter = Painter::new();
        let mut draw = |speed: f32, rpm: f32| painter.draw(&State { speed, rpm, ..driving() }, Fit::default(), Layout::Quiet, None).len();
        assert_eq!((draw(20.0, 1000.0), draw(20.03, 1300.0), draw(20.3, 1300.0)), (1, 0, 1));
    }

    #[test]
    fn the_needles_glide_to_where_they_should_be() {
        let mut needles = Needles::default();
        let mut follow = |rpm: f32, seconds: f32| {
            let mut state = State { rpm, ..driving() };
            needles.follow(&mut state, seconds);
            state.rpm
        };
        assert_eq!(follow(1000.0, 0.03), 1000.0);
        let mut last = 1000.0;
        for _ in 0..4 {
            let now = follow(1500.0, 0.033);
            assert!(now > last && now < 1500.0);
            last = now;
        }
        for _ in 0..20 {
            last = follow(1500.0, 0.033);
        }
        assert_eq!(last, 1500.0);
        // Away for a while: there at once.
        assert_eq!(follow(700.0, 5.0), 700.0);
    }

    #[test]
    fn says_the_worst_that_is_wrong() {
        assert_eq!(driving().warning(), None);
        let low = State { fuel: 0.05, ..driving() };
        assert_eq!(low.warning(), Some(("Low fuel", false)));
        assert_eq!(State { air: 40.0, ..low }.warning(), Some(("Low air pressure", true)));
        assert_eq!(State { rest_in: Some(-5), ..driving() }.warning(), Some(("Rest now", true)));
    }

    #[test]
    fn draws_every_turn_and_any_shape() {
        let mut painter = Painter::new();
        for turn in ["left", "slight-right", "sharp-left", "u-turn", "keep-left", "keep-right", "exit-left", "roundabout", "arrive", "?"] {
            for shape in [1.0, 1.78, 2.67, 9.0] {
                let next = Next { turn: turn.into(), angle: -90.0, distance: "300 m".into(), words: "W".repeat(60) };
                let state = State { next: Some(next), ..driving() };
                for layout in LAYOUTS {
                    assert!(!painter.draw(&state, Fit { shape, ..Fit::default() }, layout, None).is_empty());
                }
            }
        }
    }

    /// `THEMES_RAW=/tmp/t cargo test -p truckplay-cluster theme_previews -- --ignored`: each theme coming up and a
    /// notification on it, 640 x 240 RGBA pictures one after another (tools/cluster-previews.py makes them the page's).
    #[test]
    #[ignore = "writes pictures"]
    fn theme_previews() {
        use std::io::Write;
        let base = std::env::var("THEMES_RAW").unwrap();
        let badge = std::env::var("CLUSTER_BADGE").ok().and_then(|file| Picture::read(&std::fs::read(file).unwrap(), 48));
        let (tiles, route) = town();
        let eye = Eye { at: [40.0, 300.0], facing: [0.0, -1.0], scale: scale_for(12.0) };
        let fit = Fit { shape: 640.0 / 240.0, ..Fit::default() };
        for look in &LOOKS {
            for (layout, name) in [(Layout::Gauges, "gauges"), (Layout::Map, "map")] {
                let mut painter = Painter::new();
                painter.set_look(look);
                painter.set_badge(badge.as_ref().map(|badge| badge.inked(WHITE)));
                let mut file = std::io::BufWriter::new(std::fs::File::create(format!("{base}/{}.{name}.raw", look.id)).unwrap());
                let mut shoot = |state: &State| {
                    let scene = Scene { eye, tiles: &tiles, route: &route };
                    painter.draw(state, fit, layout, Some(&scene));
                    let mut seen = Pixmap::new(640, 240).unwrap();
                    let scale = Transform::from_scale(640.0 / WIDTH as f32, 240.0 / HEIGHT as f32);
                    seen.draw_pixmap(0, 0, painter.picture.as_ref(), &tiny_skia::PixmapPaint { quality: tiny_skia::FilterQuality::Bilinear, ..Default::default() }, scale, None);
                    for pixel in seen.data_mut().chunks_exact_mut(4) {
                        pixel.swap(0, 2);
                    }
                    file.write_all(seen.data()).unwrap();
                };
                let still = State { right: false, media: String::new(), accent: look.accent, ..driving() };
                // Coming up, standing still.
                for step in 0..30 {
                    let swept = look.swept(step as f32 / 20.0);
                    shoot(&State { speed: 0.0, rpm: 0.0, gear: 0, limit: 0.0, cruise: 0.0, sweep: [swept.speed, swept.engine], filled: swept.tanks, ..still.clone() });
                }
                // Off it goes, and a notification comes and goes.
                for step in 1..=16 {
                    let share = step as f32 / 16.0;
                    let share = share * (2.0 - share);
                    shoot(&State { speed: still.speed * share * 0.9, rpm: still.rpm * share, gear: (11.0 * share) as i32, cruise: 0.0, ..still.clone() });
                }
                for out in [0.2, 0.4, 0.55, 0.7, 0.85, 1.0, 0.8, 0.55, 0.3, 0.0] {
                    shoot(&State { speed: still.speed * 0.9, cruise: 0.0, notice: Some(told()), notice_out: out, ..still.clone() });
                }
            }
        }
    }

    /// `CLUSTER_PNG=/tmp/c cargo test -p truckplay-cluster pictures -- --ignored`: what it looks like, and how long it takes.
    #[test]
    #[ignore = "writes pictures"]
    fn pictures() {
        let base = std::env::var("CLUSTER_PNG").unwrap();
        let mut painter = Painter::new();
        let turn = |turn: &str, angle| Some(Next { turn: turn.into(), angle, distance: "300 m".into(), words: "At the roundabout, take the second exit".into() });
        let shots = [
            (State { blind_right: Blind::InTheWay, ..driving() }, 2.67),
            (State { next: None, limit: 0.0, cruise: 0.0, speed: 0.0, rpm: 550.0, gear: 0, parking: true, right: false, media: String::new(), ..driving() }, 2.67),
            (State { next: turn("roundabout", -60.0), fuel: 0.05, speed: 15.0, high_beam: true, left: true, right: false, blind_left: Blind::Vehicle, ..driving() }, 2.0),
            (State { mph: true, accent: 0xa678ff, air: 40.0, next: turn("left", -90.0), ..driving() }, 1.78),
        ];
        let (tiles, route) = town();
        let mut eye = Eye { at: [40.0, 300.0], facing: [0.0, -1.0], scale: scale_for(12.0) };
        for (index, (state, shape)) in shots.into_iter().enumerate() {
            for layout in LAYOUTS {
                eye.scale = scale_for(state.speed);
                let scene = Scene { eye, tiles: &tiles, route: if state.next.is_some() { &route } else { &[] } };
                painter.draw(&state, Fit { shape, ..Fit::default() }, layout, Some(&scene));
                // Seen as the display shows it.
                let mut seen = Pixmap::new(1024, (1024.0 / shape) as u32).unwrap();
                let scale = Transform::from_scale(1.0, seen.height() as f32 / HEIGHT as f32);
                seen.draw_pixmap(0, 0, painter.picture.as_ref(), &tiny_skia::PixmapPaint { quality: tiny_skia::FilterQuality::Bilinear, ..Default::default() }, scale, None);
                for pixel in seen.data_mut().chunks_exact_mut(4) {
                    pixel.swap(0, 2);
                }
                seen.save_png(format!("{base}{}{index}.png", match layout { Layout::Map => "m", Layout::Trip => "t", Layout::Quiet => "q", Layout::Gauges => "" })).unwrap();
            }
        }
        let mut time = |name: &str, step: &mut dyn FnMut(&mut Painter, usize)| {
            let start = std::time::Instant::now();
            (0..200).for_each(|index| step(&mut painter, index));
            println!("{name}: {:.2} ms a picture", start.elapsed().as_secs_f64() * 5.0);
        };
        let moving = |step: usize| State { rpm: 600.0 + step as f32 * 8.0, speed: 10.0 + step as f32 * 0.06, ..driving() };
        time("gauges, needles", &mut |painter, step| drop(painter.draw(&moving(step), Fit::default(), Layout::Gauges, None)));
        time("quiet", &mut |painter, step| drop(painter.draw(&moving(step), Fit::default(), Layout::Quiet, None)));
        time("map, needles", &mut |painter, step| drop(painter.draw(&moving(step), Fit::default(), Layout::Map, None)));
        time("map, moved", &mut |painter, step| {
            eye.at[1] -= 2.0;
            let scene = Scene { eye, tiles: &tiles, route: &route };
            painter.draw(&moving(step), Fit::default(), Layout::Map, Some(&scene));
        });
    }

    /// A made-up town by a motorway and the sea, and a route through it.
    fn town() -> (Tiles, Vec<tiles::Place>) {
        use tiles::{Class, Ground, Road, Shape, Tile};
        let mut tile = Tile::default();
        let whole = tiles::Bounds { from: [-9000.0; 2], to: [9000.0; 2] };
        let square = |x: f32, z: f32, wide: f32, tall: f32| vec![vec![[x, z], [x + wide, z], [x + wide, z + tall], [x, z + tall]]];
        let mut shape = |ground, rings| tile.shapes.push(Shape { ground, rings, bounds: whole });
        shape(Ground::Land, square(-3000.0, -3000.0, 6000.0, 6000.0));
        shape(Ground::Water, vec![vec![[-900.0, -900.0], [-250.0, -700.0], [-300.0, -200.0], [-900.0, 100.0]]]);
        shape(Ground::Area(1), square(120.0, -260.0, 220.0, 180.0));
        shape(Ground::Area(3), square(-240.0, 40.0, 170.0, 200.0));
        let mut road = |class, width, line: Vec<tiles::Place>| tile.roads.push(Road { class, width, level: 0, tunnel: false, line, bounds: whole });
        for step in -14..15 {
            let at = step as f32 * 110.0;
            road(Class::Minor, 6.0, vec![[at, -900.0], [at + 30.0, 0.0], [at, 700.0]]);
            road(Class::Local, 8.0, vec![[-1500.0, at], [0.0, at + 25.0], [1500.0, at]]);
        }
        let curve: Vec<tiles::Place> = (0..60).map(|step| [40.0 + (step as f32 / 9.0).sin() * 60.0, 700.0 - step as f32 * 40.0]).collect();
        road(Class::Trunk, 12.0, curve.clone());
        road(Class::Motorway, 14.0, vec![[-2500.0, -760.0], [0.0, -520.0], [2500.0, -900.0]]);
        road(Class::Motorway, 14.0, vec![[-2500.0, -785.0], [0.0, -545.0], [2500.0, -925.0]]);
        let mut route: Vec<tiles::Place> = curve.into_iter().filter(|place| place[1] > -500.0).collect();
        route.extend([[300.0, -565.0], [900.0, -660.0], [2500.0, -900.0]]);
        let mut tiles = Tiles::in_folder(std::path::PathBuf::from("none"));
        tile.stops = vec![(Stop::Fuel, [110.0, 130.0]), (Stop::Parking, [-90.0, 60.0]), (Stop::Fuel, [-200.0, -300.0]), (Stop::Fuel, [-205.0, -302.0])];
        tiles.put(8192, 8192, tile);
        (tiles, route)
    }
}
