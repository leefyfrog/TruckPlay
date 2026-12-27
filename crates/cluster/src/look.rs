//! The cluster's themes: each its own dials, colours, tanks, and way of coming up as the truck's switched on.

use tiny_skia::{GradientStop, LinearGradient, Paint, PathBuilder, Point, Rect, SpreadMode, Transform};

use crate::text::Weight;
use crate::{
    ACROSS, AMBER, Align, Canvas, ECO_RPM, GREEN, RED, TOP_RPM, WHITE, arc, arc_onto, at, colour, lines, paint, round_rect,
};

/// How a dial shows its value.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Gauge {
    /// A wide arc up to it.
    Ring,
    /// A needle round a hub, as a clock's; and a thin arc behind it.
    Needle { trail: bool },
    /// An arc of blocks, lit up to it.
    Blocks,
    /// A thin line, glowing, a dot at its end; `bare`: no figures round it.
    Thin { bare: bool },
    /// A slice of the dial, filled.
    Wedge,
    /// No dial: slanted blocks in a row, the figure large under them.
    Bars,
}

/// How a tank shows how full it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Tank {
    Bar,
    Blocks,
    /// A thin line with a dot.
    Line,
    /// Blocks, each higher than the last.
    Steps,
    /// A scale with a pointer.
    Pointer,
}

/// How the dials show themselves as the truck's switched on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Sweep {
    /// Round and back.
    Round,
    /// Twice, the second time not all the way: as a driver on the throttle.
    Twice,
    /// The speed's first, the engine's after it.
    Chase,
    /// Slowly up, and dropped.
    Fill,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Pattern {
    Plain,
    Carbon,
    Stripes,
    Grid,
}

/// A theme.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look {
    /// As the settings have it (`truckplay_host::settings::ClusterTheme`).
    pub id: &'static str,
    /// The colour of its needles and tanks, unless the player chose one.
    pub accent: u32,
    /// Its other end, where it runs from one into another.
    pub(crate) second: Option<u32>,
    pub(crate) gauge: Gauge,
    pub(crate) tank: Tank,
    pub(crate) sweep: Sweep,
    /// The figure in the speed's dial goes round with its needle.
    pub(crate) counts: bool,
    /// Where the dials start (degrees, clockwise from straight up), and how far round they go.
    pub(crate) from: f32,
    pub(crate) round: f32,
    /// Top and bottom of the ground, and what's on it.
    pub(crate) ground: [u32; 2],
    pub(crate) pattern: Pattern,
    /// Top and bottom of a dial's own ground, and of its rim.
    pub(crate) disc: Option<[u32; 2]>,
    pub(crate) rim: Option<[u32; 2]>,
    /// Under words over the map, and a notification's.
    pub(crate) glass: u32,
    /// What isn't lit.
    pub(crate) track: u32,
    /// Words between the dials and on the glass: the main ones, the lesser, the least.
    pub(crate) ink: u32,
    pub(crate) soft: u32,
    pub(crate) faint: u32,
    /// On the dials: the figure, the numbers round it, the units.
    pub(crate) dial_ink: u32,
    pub(crate) dial_soft: u32,
    pub(crate) dial_faint: u32,
    /// The pointer; `None`: as the accent.
    pub(crate) needle: Option<u32>,
}

/// What a theme has unless it says otherwise: TruckPlay's own.
const OWN: Look = Look {
    id: "truckplay",
    accent: crate::BLUE,
    second: None,
    gauge: Gauge::Ring,
    tank: Tank::Bar,
    sweep: Sweep::Round,
    counts: false,
    from: -135.0,
    round: 270.0,
    ground: [0x15171c, 0x050608],
    pattern: Pattern::Plain,
    disc: None,
    rim: None,
    glass: 0x07090c,
    track: 0x2a2d33,
    ink: WHITE,
    soft: 0xd5d8de,
    faint: 0x9aa0aa,
    dial_ink: WHITE,
    dial_soft: 0xd5d8de,
    dial_faint: 0x9aa0aa,
    needle: Some(WHITE),
};

/// All of them, as they're offered.
pub static LOOKS: [Look; 16] = [
    OWN,
    Look {
        id: "sport",
        accent: 0xff2d3a,
        gauge: Gauge::Needle { trail: true },
        tank: Tank::Blocks,
        sweep: Sweep::Twice,
        from: -120.0,
        round: 240.0,
        ground: [0x1a0709, 0x030101],
        disc: Some([0x1b0c0e, 0x050203]),
        rim: Some([0x8a1a22, 0x2a0709]),
        glass: 0x0d0405,
        track: 0x3a2024,
        dial_soft: 0xf1e6e7,
        needle: None,
        ..OWN
    },
    Look {
        id: "chrome",
        accent: 0xff5a1f,
        gauge: Gauge::Needle { trail: false },
        tank: Tank::Pointer,
        ground: [0x2a2f37, 0x0b0d11],
        disc: Some([0x20242b, 0x0a0b0e]),
        rim: Some([0xf4f6f9, 0x5b616b]),
        track: 0x3a3f48,
        needle: None,
        ..OWN
    },
    Look {
        id: "vintage",
        accent: 0xe0702f,
        gauge: Gauge::Needle { trail: false },
        tank: Tank::Pointer,
        sweep: Sweep::Fill,
        from: -130.0,
        round: 260.0,
        ground: [0x3d2b1c, 0x170f08],
        disc: Some([0xf6ebd2, 0xdcc9a3]),
        rim: Some([0xe0bd7a, 0x7a5a2c]),
        glass: 0x24170d,
        track: 0x5a4632,
        ink: 0xf8ecd4,
        soft: 0xe6d6b8,
        faint: 0xb8a484,
        dial_ink: 0x2b1d10,
        dial_soft: 0x3d2c1b,
        dial_faint: 0x7a6549,
        needle: Some(0xc23a14),
        ..OWN
    },
    Look {
        id: "neon",
        accent: 0xff3df0,
        second: Some(0x22e6ff),
        gauge: Gauge::Thin { bare: false },
        tank: Tank::Line,
        sweep: Sweep::Chase,
        ground: [0x140a2a, 0x030108],
        pattern: Pattern::Grid,
        glass: 0x0c0618,
        track: 0x33254f,
        soft: 0xdcd0f5,
        faint: 0x9d8cc4,
        dial_soft: 0xdcd0f5,
        dial_faint: 0x9d8cc4,
        ..OWN
    },
    Look {
        id: "carbon",
        accent: 0xff8a1f,
        gauge: Gauge::Blocks,
        tank: Tank::Blocks,
        sweep: Sweep::Fill,
        ground: [0x191a1c, 0x0a0a0b],
        pattern: Pattern::Carbon,
        disc: Some([0x0e0f10, 0x060607]),
        rim: Some([0x4a4d52, 0x1c1d20]),
        track: 0x303235,
        ..OWN
    },
    Look {
        id: "arctic",
        accent: 0x0a7cff,
        ground: [0xf7f9fb, 0xd3dce5],
        glass: 0xf7f9fb,
        track: 0xbcc7d2,
        ink: 0x10161d,
        soft: 0x27323d,
        faint: 0x5c6976,
        dial_ink: 0x10161d,
        dial_soft: 0x27323d,
        dial_faint: 0x5c6976,
        needle: Some(0x10161d),
        ..OWN
    },
    Look {
        id: "digital",
        accent: 0x3dff8f,
        gauge: Gauge::Bars,
        tank: Tank::Blocks,
        counts: true,
        ground: [0x06140d, 0x010503],
        glass: 0x030c07,
        track: 0x14301f,
        ink: 0xd2ffe4,
        soft: 0xa6e8c0,
        faint: 0x65a37e,
        dial_ink: 0xd2ffe4,
        dial_soft: 0xa6e8c0,
        dial_faint: 0x65a37e,
        ..OWN
    },
    Look {
        id: "amber",
        accent: 0xffa01e,
        gauge: Gauge::Blocks,
        tank: Tank::Steps,
        sweep: Sweep::Fill,
        counts: true,
        ground: [0x170d03, 0x050200],
        glass: 0x0f0802,
        track: 0x3a2408,
        ink: 0xffd08a,
        soft: 0xf0b868,
        faint: 0xb07c34,
        dial_ink: 0xffd08a,
        dial_soft: 0xf0b868,
        dial_faint: 0xb07c34,
        ..OWN
    },
    Look {
        id: "midnight",
        accent: 0x6b86ff,
        gauge: Gauge::Wedge,
        tank: Tank::Line,
        sweep: Sweep::Chase,
        ground: [0x0e1a3a, 0x02040c],
        disc: Some([0x0b1430, 0x04081a]),
        glass: 0x060c1e,
        track: 0x243256,
        soft: 0xcfd8f5,
        faint: 0x8494c4,
        dial_soft: 0xcfd8f5,
        dial_faint: 0x8494c4,
        ..OWN
    },
    Look {
        id: "gold",
        accent: 0xe6c36a,
        gauge: Gauge::Needle { trail: true },
        tank: Tank::Line,
        sweep: Sweep::Round,
        ground: [0x14110b, 0x000000],
        disc: Some([0x100d08, 0x030201]),
        rim: Some([0xf3d98e, 0x6e5420]),
        glass: 0x0a0805,
        track: 0x3b3220,
        ink: 0xfbf1da,
        soft: 0xe6d6ae,
        faint: 0xa8966a,
        dial_ink: 0xfbf1da,
        dial_soft: 0xe6d6ae,
        dial_faint: 0xa8966a,
        needle: None,
        ..OWN
    },
    Look {
        id: "race",
        accent: 0x5fe03a,
        second: Some(0xffd21f),
        gauge: Gauge::Bars,
        tank: Tank::Steps,
        sweep: Sweep::Twice,
        ground: [0x1b1c20, 0x08090a],
        pattern: Pattern::Stripes,
        track: 0x33363c,
        ..OWN
    },
    Look {
        id: "ocean",
        accent: 0x19d3c5,
        gauge: Gauge::Wedge,
        ground: [0x043a46, 0x010b10],
        disc: Some([0x032a34, 0x01141a]),
        rim: Some([0x1b7f86, 0x06323a]),
        glass: 0x02181f,
        track: 0x1a4650,
        soft: 0xc8ecec,
        faint: 0x7fb0b4,
        dial_soft: 0xc8ecec,
        dial_faint: 0x7fb0b4,
        ..OWN
    },
    Look {
        id: "sunset",
        accent: 0xff4f7a,
        second: Some(0xffc04d),
        sweep: Sweep::Fill,
        ground: [0x33133c, 0x0a0410],
        glass: 0x16081c,
        track: 0x4a2a52,
        soft: 0xf3d9e6,
        faint: 0xb793b4,
        dial_soft: 0xf3d9e6,
        dial_faint: 0xb793b4,
        ..OWN
    },
    Look {
        id: "minimal",
        accent: WHITE,
        gauge: Gauge::Thin { bare: true },
        tank: Tank::Line,
        sweep: Sweep::Chase,
        ground: [0x000000, 0x000000],
        glass: 0x000000,
        track: 0x2c2d30,
        ..OWN
    },
    Look {
        id: "stealth",
        accent: 0x8d949e,
        gauge: Gauge::Blocks,
        tank: Tank::Steps,
        sweep: Sweep::Twice,
        ground: [0x0c0c0d, 0x0c0c0d],
        glass: 0x0a0a0b,
        track: 0x222326,
        ink: 0xb4b8bf,
        soft: 0x92969d,
        faint: 0x6c7077,
        dial_ink: 0xb4b8bf,
        dial_soft: 0x92969d,
        dial_faint: 0x6c7077,
        needle: Some(0xff3b30),
        ..OWN
    },
];

/// How far round the dials are as the truck's switched on, 0 to 1, and how far the tanks have filled.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Swept {
    pub speed: f32,
    pub engine: f32,
    pub tanks: f32,
}

/// How long it takes, seconds.
pub const SWEEP_TIME: f32 = 1.5;

impl Look {
    /// The dials `seconds` after they came up.
    pub fn swept(&self, seconds: f32) -> Swept {
        let smooth = |share: f32| {
            let share = share.clamp(0.0, 1.0);
            share * share * (3.0 - 2.0 * share)
        };
        // There and back, slowing at the top.
        let hill = |share: f32| smooth((share.clamp(0.0, 1.0) * std::f32::consts::PI).sin().max(0.0));
        let t = (seconds / SWEEP_TIME).clamp(0.0, 1.0);
        let (speed, engine) = match self.sweep {
            Sweep::Round => (hill(t), hill(t)),
            Sweep::Twice => {
                let now = if t < 0.55 { hill(t / 0.55) } else { hill((t - 0.55) / 0.45) * 0.6 };
                (now, now)
            }
            Sweep::Chase => (hill(t / 0.7), hill((t - 0.3) / 0.7)),
            Sweep::Fill => {
                let now = if t < 0.75 { smooth(t / 0.75) } else { smooth((1.0 - t) / 0.25) };
                (now, now)
            }
        };
        let to = |value: f32| (value * 200.0).round() / 200.0;
        Swept { speed: to(speed), engine: to(engine), tanks: to(smooth(t / 0.8)) }
    }

    /// Dark words on bright.
    fn is_light(rgb: u32) -> bool {
        let part = |shift: u32| ((rgb >> shift) & 0xff) as f32;
        part(16) * 0.3 + part(8) * 0.59 + part(0) * 0.11 > 150.0
    }

    /// A colour that says something, to be read on the glass or the ground.
    pub(crate) fn told(&self, rgb: u32) -> u32 {
        match rgb {
            AMBER if Self::is_light(self.glass) => 0xb05f00,
            RED if Self::is_light(self.glass) => 0xd0241a,
            WHITE => self.ink,
            rgb => rgb,
        }
    }

    /// Green, on a dial.
    pub(crate) fn green(&self) -> u32 {
        if self.has_bright_dials() { 0x178a3a } else { GREEN }
    }

    pub(crate) fn too_fast(&self) -> u32 {
        if self.has_bright_dials() { 0xd0241a } else { 0xff6a61 }
    }

    fn has_bright_dials(&self) -> bool {
        Self::is_light(self.disc.unwrap_or(self.ground)[0])
    }

    /// Words on `rgb`.
    pub(crate) fn ink_on(rgb: u32) -> u32 {
        if Self::is_light(rgb) { 0x15120c } else { WHITE }
    }

    /// Whether there's no dial: a row of blocks.
    pub(crate) fn has_bars(&self) -> bool {
        self.gauge == Gauge::Bars
    }

    /// The figure stands in a hub, or alone: what else is in the dial goes under it.
    pub(crate) fn has_full_middle(&self) -> bool {
        matches!(self.gauge, Gauge::Needle { .. } | Gauge::Bars | Gauge::Wedge)
    }
}

/// From one colour to another, `share` of the way.
fn between(from: u32, to: u32, share: f32) -> u32 {
    let part = |shift: u32| {
        let (a, b) = (((from >> shift) & 0xff) as f32, ((to >> shift) & 0xff) as f32);
        ((a + (b - a) * share.clamp(0.0, 1.0)).round() as u32) << shift
    };
    part(16) | part(8) | part(0)
}

/// From one colour to another between two places.
fn run(from: (f32, f32), to: (f32, f32), colours: [u32; 2], alpha: f32) -> Paint<'static> {
    let stops = vec![GradientStop::new(0.0, colour(colours[0], alpha)), GradientStop::new(1.0, colour(colours[1], alpha))];
    match LinearGradient::new(Point::from_xy(from.0, from.1), Point::from_xy(to.0, to.1), stops, SpreadMode::Pad, Transform::identity()) {
        Some(shader) => Paint { shader, anti_alias: true, ..Paint::default() },
        None => paint(colours[0], alpha),
    }
}

const BLOCKS: usize = 40;
/// How much of a block's place is its own.
const FILLED: f32 = 0.68;
const BARS: usize = 25;
const HUB: f32 = 0.46;

/// One dial to be drawn: where, and what it goes up to.
#[derive(Clone, Copy)]
pub(crate) struct Dial {
    pub middle: (f32, f32),
    pub radius: f32,
    /// Its last figure, from one figure to the next, and where the red starts.
    pub top: f32,
    pub step: f32,
    pub red: Option<f32>,
}

impl Canvas<'_> {
    /// The ground, and what's on it.
    pub(crate) fn ground(&mut self) {
        let Some(whole) = Rect::from_xywh(0.0, 0.0, ACROSS, self.down) else { return };
        let look = self.look;
        self.picture.fill_rect(whole, &run((0.0, 0.0), (0.0, self.down), look.ground, 1.0), self.place, None);
        let down = self.down;
        match look.pattern {
            Pattern::Plain => {}
            Pattern::Carbon => {
                // Woven: every other square the other way, each a little lighter to one side.
                let size = 9.0;
                for (way, rgb, alpha) in [(0, WHITE, 0.055), (1, 0x000000, 0.35)] {
                    let mut path = PathBuilder::new();
                    for row in 0..(down / size).ceil() as i32 {
                        for column in 0..(ACROSS / size).ceil() as i32 {
                            if (row + column).rem_euclid(2) != way {
                                continue;
                            }
                            let (x, y) = (column as f32 * size, row as f32 * size);
                            let (wide, high) = ((size - 1.0).min(ACROSS - x), (size - 1.0).min(down - y));
                            if let Some(square) = Rect::from_xywh(x, y, wide.max(0.1), high.max(0.1)) {
                                path.push_rect(square);
                            }
                        }
                    }
                    self.fill(path.finish(), &paint(rgb, alpha));
                }
            }
            Pattern::Stripes => {
                let mut path = PathBuilder::new();
                let mut from = 0.0;
                while from < ACROSS + down {
                    // Cut at the edges: nothing past them.
                    let (top, bottom) = ((from - ACROSS).max(0.0), from.min(down));
                    if bottom > top {
                        path.move_to(from - top, top);
                        path.line_to(from - bottom, bottom);
                    }
                    from += 26.0;
                }
                self.band(path.finish(), &paint(WHITE, 0.05), 7.0);
            }
            Pattern::Grid => {
                // A floor going away to the horizon.
                let far = down * 0.60;
                let mut path = PathBuilder::new();
                let mut y = 6.0;
                while far + y < down {
                    path.move_to(0.0, far + y);
                    path.line_to(ACROSS, far + y);
                    y *= 1.5;
                }
                for line in -14i32..=14 {
                    let (near, away) = (ACROSS / 2.0 + line as f32 * 130.0, ACROSS / 2.0 + line as f32 * 50.0);
                    // Cut where it leaves the display.
                    let edge = if near < 0.0 { 0.0 } else { ACROSS };
                    let share = if (0.0..=ACROSS).contains(&near) { 1.0 } else { (edge - away) / (near - away) };
                    path.move_to(away, far);
                    path.line_to(away + (near - away) * share, far + (down - far) * share);
                }
                self.band(path.finish(), &paint(look.accent, 0.20), 1.6);
            }
        }
    }

    /// Under a dial over the map: dark glass, or as the theme has it.
    pub(crate) fn dial_glass(&mut self, middle: (f32, f32), radius: f32) {
        let (rgb, reach) = (self.look.glass, radius + 14.0);
        if self.look.has_bars() {
            self.fill(round_rect(middle.0 - reach, middle.1 - reach, reach * 2.0, reach * 2.0, 34.0), &paint(rgb, 0.9));
        } else {
            self.fill(arc(middle, reach, 0.0, 360.0), &paint(rgb, 0.9));
        }
    }

    /// A dial without its value.
    pub(crate) fn face(&mut self, dial: Dial) {
        let look = self.look;
        let Dial { middle, radius, top, step, red } = dial;
        let marks = (top / step).round() as i32;
        if look.has_bars() {
            self.bars(dial, 0.0, 1.0, look.track, None);
            for mark in 0..=marks {
                let value = mark as f32 * step;
                let (x, y, wide, high) = bars_place(dial);
                let rgb = if red.is_some_and(|red| value >= red) { RED } else { look.dial_soft };
                let place = (x + wide * value / top, y + high + 24.0);
                self.words(Weight::Regular, &format!("{}", value as i32), radius * 0.098, place, Align::Middle, rgb, 1.0);
            }
            return;
        }
        if let Some(disc) = look.disc {
            let (above, under) = ((middle.0, middle.1 - radius), (middle.0, middle.1 + radius));
            self.fill(arc(middle, radius + 16.0, 0.0, 360.0), &run(above, under, disc, 1.0));
        }
        if let Some(rim) = look.rim {
            let (from, to) = ((middle.0 - radius * 0.7, middle.1 - radius), (middle.0 + radius * 0.7, middle.1 + radius));
            self.band(arc(middle, radius + 18.5, 0.0, 360.0), &run(from, to, rim, 1.0), 6.0);
        }
        let angle = |value: f32| look.from + look.round * value / top;
        let end = look.from + look.round;
        // The scale itself: how wide, and how far its marks reach in from its rim.
        let (wide, outer, long, short) = match look.gauge {
            Gauge::Ring => (16.0, 14.0, 30.0, 22.0),
            Gauge::Blocks => (20.0, 16.0, 24.0, 16.0),
            Gauge::Thin { .. } => (4.0, 8.0, 20.0, 14.0),
            Gauge::Needle { .. } => (3.0, 2.0, 24.0, 14.0),
            Gauge::Wedge | Gauge::Bars => (3.0, 0.0, 16.0, 9.0),
        };
        if look.gauge == Gauge::Blocks {
            let from = red.map_or(1.0, |red| red / top);
            self.blocks(middle, radius, 0.0, from, look.track, None);
            self.blocks(middle, radius, from, 1.0, between(look.track, RED, 0.5), None);
        } else {
            self.band(arc(middle, radius, look.from, end), &paint(look.track, 1.0), wide);
            if let Some(red) = red {
                let (at, wide) = if matches!(look.gauge, Gauge::Needle { .. }) { (radius - 3.0, 9.0) } else { (radius, wide) };
                let alpha = if look.gauge == Gauge::Ring { 0.45 } else { 0.85 };
                self.band(arc(middle, at, angle(red), end), &paint(RED, alpha), wide);
            }
        }
        if matches!(look.gauge, Gauge::Needle { .. }) {
            self.band(arc(middle, radius * HUB, 0.0, 360.0), &paint(look.track, 1.0), 3.0);
        }
        if look.gauge == (Gauge::Thin { bare: true }) {
            return;
        }
        // More marks where there's a needle to read by them.
        let between_figures = if matches!(look.gauge, Gauge::Needle { .. }) { 4 } else { 2 };
        for mark in 0..=marks * between_figures {
            let value = mark as f32 * step / between_figures as f32;
            let whole = mark % between_figures == 0;
            let in_red = red.is_some_and(|red| value >= red);
            let rgb = if in_red { RED } else { look.dial_ink };
            let reach = radius - if whole { long } else { short };
            if look.gauge != Gauge::Blocks || whole {
                let mark = [at(middle, radius - outer, angle(value)), at(middle, reach, angle(value))];
                self.band(lines(&mark, false), &paint(rgb, if whole { 0.75 } else { 0.35 }), if whole { 3.0 } else { 2.0 });
            }
            if whole {
                let (x, y) = at(middle, radius - if look.gauge == Gauge::Wedge { 38.0 } else { 52.0 }, angle(value));
                let rgb = if in_red { RED } else { look.dial_soft };
                self.words(Weight::Regular, &format!("{}", value as i32), 22.0, (x, y + 8.0), Align::Middle, rgb, 1.0);
            }
        }
    }

    /// The engine's green zone, along its dial's rim.
    pub(crate) fn eco(&mut self, dial: Dial) {
        let share = |rpm: f32| rpm / TOP_RPM;
        if self.look.has_bars() {
            let (x, y, wide, _) = bars_place(dial);
            let (from, to) = (x + wide * share(ECO_RPM.0), x + wide * share(ECO_RPM.1));
            self.band(lines(&[(from, y - 7.0), (to, y - 7.0)], false), &paint(GREEN, 0.9), 4.0);
            return;
        }
        let angle = |rpm: f32| self.look.from + self.look.round * share(rpm);
        let rgb = self.look.green();
        self.band(arc(dial.middle, dial.radius + 11.5, angle(ECO_RPM.0), angle(ECO_RPM.1)), &paint(rgb, 0.9), 4.0);
    }

    /// What a dial shows, `share` of the way round it. `other`: the colour's other end.
    pub(crate) fn value(&mut self, dial: Dial, share: f32, rgb: u32, other: Option<u32>) {
        let look = self.look;
        let Dial { middle, radius, .. } = dial;
        let share = share.clamp(0.0, 1.0);
        let (from, end) = (look.from, look.from + look.round * share);
        let needle = look.needle.unwrap_or(rgb);
        let along = |alpha: f32| match other {
            Some(other) => run((middle.0 - radius, middle.1), (middle.0 + radius, middle.1), [rgb, other], alpha),
            None => paint(rgb, alpha),
        };
        let shown = share > 0.004;
        match look.gauge {
            Gauge::Ring => {
                if shown {
                    self.band(arc(middle, radius, from, end), &along(1.0), 16.0);
                }
                self.line(lines(&[at(middle, radius - 34.0, end), at(middle, radius + 8.0, end)], false), &paint(needle, 1.0), 5.0);
            }
            Gauge::Needle { trail } => {
                if trail && shown {
                    self.band(arc(middle, radius, from, end), &along(1.0), 7.0);
                }
                // Out from the hub, narrower to its tip.
                let (root, tip) = (at(middle, radius * HUB, end), at(middle, radius - 7.0, end));
                let (sin, cos) = end.to_radians().sin_cos();
                let side = |(x, y): (f32, f32), far: f32| (x + cos * far, y + sin * far);
                let shape = [side(root, -6.0), side(tip, -1.6), side(tip, 1.6), side(root, 6.0)];
                self.fill(lines(&shape, true), &paint(needle, 1.0));
                self.band(arc(middle, radius * HUB, end - 22.0, end + 22.0), &paint(needle, 1.0), 5.0);
            }
            Gauge::Blocks => {
                self.blocks(middle, radius, 0.0, share, rgb, other);
                // One of its own colour, if it has one: the blocks say it already.
                if look.needle.is_some_and(|needle| needle != WHITE) {
                    self.line(lines(&[at(middle, radius - 14.0, end), at(middle, radius + 9.0, end)], false), &paint(needle, 1.0), 4.0);
                }
            }
            Gauge::Thin { .. } => {
                if shown {
                    for (wide, alpha) in [(15.0, 0.24), (5.0, 1.0)] {
                        self.band(arc(middle, radius, from, end), &along(alpha), wide);
                    }
                }
                let dot = at(middle, radius, end);
                self.fill(arc(dot, 13.0, 0.0, 360.0), &paint(other.unwrap_or(rgb), 0.35));
                self.fill(arc(dot, 7.5, 0.0, 360.0), &paint(WHITE, 1.0));
            }
            Gauge::Wedge => {
                let inner = radius * HUB;
                if shown {
                    let wide = radius - inner;
                    self.band(arc(middle, inner + wide / 2.0, from, end), &along(0.32), wide);
                    self.band(arc(middle, radius, from, end), &along(1.0), 6.0);
                }
                self.line(lines(&[at(middle, inner + 3.0, end), at(middle, radius + 2.0, end)], false), &paint(needle, 1.0), 4.0);
            }
            Gauge::Bars => self.bars(dial, 0.0, share, rgb, other),
        }
    }

    /// The limit, on a dial's rim.
    pub(crate) fn limit_mark(&mut self, dial: Dial, limit: f32) {
        let share = limit / dial.top;
        let mark = if self.look.has_bars() {
            let (x, y, wide, _) = bars_place(dial);
            let x = x + wide * share;
            [(x, y - 3.0), (x - 9.0, y - 18.0), (x + 9.0, y - 18.0)]
        } else {
            let angle = self.look.from + self.look.round * share;
            let far = dial.radius + 24.0;
            [at(dial.middle, dial.radius + 9.0, angle), at(dial.middle, far, angle - 2.6), at(dial.middle, far, angle + 2.6)]
        };
        self.fill(lines(&mark, true), &paint(RED, 1.0));
    }

    /// The blocks round a dial from one share of it to another.
    fn blocks(&mut self, middle: (f32, f32), radius: f32, from: f32, to: f32, rgb: u32, other: Option<u32>) {
        let each = self.look.round / BLOCKS as f32;
        let (first, last) = ((from * BLOCKS as f32).round() as usize, ((to * BLOCKS as f32).round() as usize).min(BLOCKS));
        let mut path = PathBuilder::new();
        for block in first..last {
            let start = self.look.from + each * (block as f32 + (1.0 - FILLED) / 2.0);
            if let Some(other) = other {
                let rgb = between(rgb, other, block as f32 / BLOCKS as f32);
                self.band(arc(middle, radius, start, start + each * FILLED), &paint(rgb, 1.0), 20.0);
            } else {
                arc_onto(&mut path, middle, radius, start, start + each * FILLED);
            }
        }
        self.band(path.finish(), &paint(rgb, 1.0), 20.0);
    }

    /// The row of slanted blocks, from one share of it to another; in the red, red.
    fn bars(&mut self, dial: Dial, from: f32, to: f32, rgb: u32, other: Option<u32>) {
        let (x, y, wide, high) = bars_place(dial);
        let each = wide / BARS as f32;
        let red = dial.red.map_or(BARS, |red| (red / dial.top * BARS as f32).round() as usize);
        let lit = rgb != self.look.track;
        for block in (from * BARS as f32).round() as usize..((to * BARS as f32).round() as usize).min(BARS) {
            let left = x + each * block as f32;
            let (slant, own) = (high * 0.16, each * 0.72);
            let shape = [(left + slant, y), (left + slant + own, y), (left + own, y + high), (left, y + high)];
            let rgb = match (block >= red, lit) {
                (true, true) => RED,
                (true, false) => between(rgb, RED, 0.45),
                (false, _) => other.map_or(rgb, |other| between(rgb, other, block as f32 / BARS as f32)),
            };
            self.fill(lines(&shape, true), &paint(rgb, 1.0));
        }
    }

    /// How large the figure in a dial is, where its line is under the middle, and the units'.
    pub(crate) fn figure(&self, radius: f32) -> (f32, f32, f32, f32) {
        match self.look.gauge {
            Gauge::Needle { .. } | Gauge::Wedge => (radius * 0.40, radius * 0.10, radius * 0.098, radius * 0.27),
            Gauge::Bars => (radius * 0.72, radius * 0.26, radius * 0.115, radius * 0.44),
            _ if radius < 150.0 => (86.0, 21.0, 21.0, 48.0),
            _ => (104.0, 26.0, 24.0, 58.0),
        }
    }

    /// A tank: its name, its figure, how full it is.
    pub(crate) fn tank(&mut self, (x, y): (f32, f32), width: f32, name: &str, figure: &str, share: f32, (told, accent): (u32, u32)) {
        let look = self.look;
        let normal = told == WHITE;
        self.words(Weight::Regular, name, 18.0, (x, y + 14.0), Align::Left, look.faint, 1.0);
        self.words(Weight::Bold, figure, 18.0, (x + width, y + 14.0), Align::Right, look.told(told), 1.0);
        let rgb = if normal { accent } else { told };
        let other = look.second.filter(|_| normal && accent == look.accent);
        let share = share.clamp(0.0, 1.0);
        let fill = |canvas: &mut Self, path, share: f32| canvas.fill(path, &paint(other.map_or(rgb, |other| between(rgb, other, share)), 1.0));
        match look.tank {
            Tank::Bar => {
                self.fill(round_rect(x, y + 23.0, width, 9.0, 4.5), &paint(look.track, 1.0));
                if share > 0.02 {
                    let paint = other.map_or_else(|| paint(rgb, 1.0), |other| run((x, 0.0), (x + width, 0.0), [rgb, other], 1.0));
                    self.fill(round_rect(x, y + 23.0, width * share, 9.0, 4.5), &paint);
                }
            }
            Tank::Blocks | Tank::Steps => {
                let count = if look.tank == Tank::Blocks { 12 } else { 14 };
                let each = (width + 3.0) / count as f32;
                let lit = (share * count as f32).ceil() as usize;
                for block in 0..count {
                    let part = block as f32 / (count - 1) as f32;
                    let high = if look.tank == Tank::Blocks { 9.0 } else { 4.0 + 8.0 * part };
                    let path = round_rect(x + each * block as f32, y + 33.0 - high, each - 3.0, high, 1.5);
                    if block < lit { fill(self, path, part) } else { self.fill(path, &paint(look.track, 1.0)) }
                }
            }
            Tank::Line => {
                self.line(lines(&[(x + 2.0, y + 28.0), (x + width - 2.0, y + 28.0)], false), &paint(look.track, 1.0), 3.0);
                let end = x + 5.0 + (width - 10.0) * share;
                self.line(lines(&[(x + 2.0, y + 28.0), (end, y + 28.0)], false), &paint(rgb, 1.0), 3.0);
                fill(self, arc((end, y + 28.0), 5.0, 0.0, 360.0), 1.0);
            }
            Tank::Pointer => {
                // Its marks, the low end red.
                let (left, wide) = (x + 5.0, width - 10.0);
                for mark in 0..=8 {
                    let high = if mark % 4 == 0 { 9.0 } else { 5.0 };
                    let at = left + wide * mark as f32 / 8.0;
                    self.band(lines(&[(at, y + 33.0 - high), (at, y + 33.0)], false), &paint(look.soft, 0.75), 2.0);
                }
                self.band(lines(&[(left - 1.0, y + 33.0), (left + wide + 1.0, y + 33.0)], false), &paint(look.soft, 0.75), 2.0);
                self.band(lines(&[(left - 1.0, y + 33.0), (left + wide * 0.125, y + 33.0)], false), &paint(RED, 1.0), 3.5);
                let at = left + wide * share;
                fill(self, lines(&[(at, y + 34.0), (at - 5.0, y + 20.0), (at + 5.0, y + 20.0)], true), 1.0);
            }
        }
    }

    /// A shade from the display's top or side over the map.
    pub(crate) fn shade(&mut self, place: Option<Rect>, from: (f32, f32), to: (f32, f32), rgb: u32, alpha: f32) {
        let stops = vec![GradientStop::new(0.0, colour(rgb, alpha)), GradientStop::new(1.0, colour(rgb, 0.0))];
        let shade = LinearGradient::new(Point::from_xy(from.0, from.1), Point::from_xy(to.0, to.1), stops, SpreadMode::Pad, Transform::identity());
        if let (Some(shader), Some(place)) = (shade, place) {
            self.picture.fill_rect(place, &Paint { shader, anti_alias: true, ..Paint::default() }, self.place, None);
        }
    }
}

/// Where a dial's row of blocks is: its left, its top, its width and its height.
fn bars_place(dial: Dial) -> (f32, f32, f32, f32) {
    let Dial { middle: (x, y), radius, .. } = dial;
    (x - radius * 0.94, y - radius * 0.76, radius * 1.88, radius * 0.23)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_theme_comes_up_and_settles() {
        for look in &LOOKS {
            assert_eq!(look.swept(0.0), Swept { speed: 0.0, engine: 0.0, tanks: 0.0 }, "{}", look.id);
            assert_eq!(look.swept(SWEEP_TIME), Swept { speed: 0.0, engine: 0.0, tanks: 1.0 }, "{}", look.id);
            let most = (0..150).map(|step| look.swept(step as f32 / 100.0)).fold((0.0f32, 0.0f32), |most, now| (most.0.max(now.speed), most.1.max(now.engine)));
            assert!(most.0 > 0.99 && most.1 > 0.99, "{}: {most:?}", look.id);
        }
    }

    #[test]
    fn every_theme_is_its_own() {
        for (index, look) in LOOKS.iter().enumerate() {
            assert!(LOOKS[..index].iter().all(|other| other.id != look.id && (other.accent, other.ground) != (look.accent, look.ground)));
        }
    }

    #[test]
    fn a_colour_between_two() {
        assert_eq!((between(0x000000, 0xff8040, 0.0), between(0x000000, 0xff8040, 1.0), between(0x000000, 0x204060, 0.5)), (0, 0xff8040, 0x102030));
    }
}
