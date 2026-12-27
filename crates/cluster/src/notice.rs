//! A notification between the dials: out of its icon, there for a moment, and back into it.

use tiny_skia::PathBuilder;

use crate::look::Look;
use crate::text::Weight;
use crate::{Align, Canvas, arc, lines, paint, round_rect};

/// What a notification shows.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Notice {
    pub icon: Icon,
    pub title: String,
    pub words: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Icon {
    #[default]
    Bell,
    Music,
    Fuel,
    Rest,
    Route,
    Award,
    Voice,
    Service,
    Speed,
    Weather,
}

impl Icon {
    /// As the page names it; one it doesn't know: the bell.
    pub fn named(name: &str) -> Self {
        match name {
            "music" => Self::Music,
            "fuel" => Self::Fuel,
            "rest" => Self::Rest,
            "route" => Self::Route,
            "award" => Self::Award,
            "voice" => Self::Voice,
            "service" => Self::Service,
            "speed" => Self::Speed,
            "weather" => Self::Weather,
            _ => Self::Bell,
        }
    }
}

impl Canvas<'_> {
    /// `come`: how far it's out, 0 to 1. `x`: its middle; `room`: the most it's wide.
    pub(crate) fn notice(&mut self, notice: &Notice, come: f32, (x, top): (f32, f32), room: f32, high: f32, accent: u32) {
        let look = self.look;
        let two = high > 50.0 && !notice.words.is_empty();
        let (title, words) = if two { (21.0, 17.0) } else { (20.0, 18.0) };
        let around = high + 24.0;
        let has = |canvas: &Self, line: &str, size: f32, bold: bool| if bold { canvas.bold } else { canvas.plain }.width(line, size);
        let (first, second) = (has(self, &notice.title, title, true), has(self, &notice.words, words, false));
        let gap = if notice.words.is_empty() { 0.0 } else { 12.0 };
        let needed = if two { first.max(second) } else { first + gap + second };
        let whole = (needed + around + 2.0).min(room);
        let ease = 1.0 - (1.0 - come.clamp(0.0, 1.0)).powi(3);
        let wide = high + (whole - high) * ease;
        let left = x - wide / 2.0;
        let shown = (come * 4.0).min(1.0);
        let round = high / 2.0;
        self.fill(round_rect(left, top, wide, high, round), &paint(accent, 0.95 * shown));
        self.fill(round_rect(left + 2.0, top + 2.0, wide - 4.0, high - 4.0, round - 2.0), &paint(look.glass, shown));
        let middle = (left + round, top + round);
        self.fill(arc(middle, round - 6.0, 0.0, 360.0), &paint(accent, shown));
        self.icon(notice.icon, middle, (round - 6.0) / 24.0, Look::ink_on(accent), accent, shown);
        // The words once there's room for them.
        let clear = ((come - 0.55) / 0.45).clamp(0.0, 1.0);
        if clear <= 0.0 {
            return;
        }
        let (start, room) = (left + high + 6.0, whole - around);
        if two {
            self.fitted(Weight::Bold, &notice.title, title, room, (start, top + high / 2.0 - 3.0), Align::Left, look.ink, clear);
            self.fitted(Weight::Regular, &notice.words, words, room, (start, top + high / 2.0 + 19.0), Align::Left, look.faint, clear);
        } else {
            let line = top + high / 2.0 + 7.0;
            let first = first.min(if notice.words.is_empty() { room } else { room * 0.62 });
            self.fitted(Weight::Bold, &notice.title, title, first + 1.0, (start, line), Align::Left, look.ink, clear);
            if !notice.words.is_empty() {
                self.fitted(Weight::Regular, &notice.words, words, room - first - gap, (start + first + gap, line), Align::Left, look.faint, clear);
            }
        }
    }

    /// An icon round `middle`, `unit` large (it's drawn 32 across), on `ground`.
    fn icon(&mut self, icon: Icon, middle: (f32, f32), unit: f32, rgb: u32, ground: u32, alpha: f32) {
        let point = |x: f32, y: f32| (middle.0 + x * unit, middle.1 + y * unit);
        let ink = paint(rgb, alpha);
        let body = |x: f32, y: f32, wide: f32, high: f32, round: f32| {
            let (left, top) = point(x, y);
            round_rect(left, top, wide * unit, high * unit, round * unit)
        };
        let ring = |x: f32, y: f32, radius: f32| arc(point(x, y), radius * unit, 0.0, 360.0);
        match icon {
            Icon::Bell => {
                let mut bell = PathBuilder::new();
                let place = |(x, y): (f32, f32)| (x, y);
                let start = place(point(-12.0, 7.0));
                bell.move_to(start.0, start.1);
                let curve = |bell: &mut PathBuilder, a: (f32, f32), b: (f32, f32), c: (f32, f32)| bell.cubic_to(a.0, a.1, b.0, b.1, c.0, c.1);
                curve(&mut bell, point(-6.0, 2.0), point(-10.0, -13.0), point(0.0, -13.0));
                curve(&mut bell, point(10.0, -13.0), point(6.0, 2.0), point(12.0, 7.0));
                bell.close();
                self.fill(bell.finish(), &ink);
                self.fill(ring(0.0, 11.0, 3.2), &ink);
            }
            Icon::Music => {
                self.fill(ring(-6.5, 8.5, 4.6), &ink);
                self.fill(ring(7.5, 6.0, 4.6), &ink);
                self.line(lines(&[point(-3.0, 8.5), point(-3.0, -9.0), point(11.0, -11.5), point(11.0, 6.0)], false), &ink, 2.8 * unit);
                self.line(lines(&[point(-3.0, -7.0), point(11.0, -9.5)], false), &ink, 4.5 * unit);
            }
            Icon::Fuel => {
                self.fill(body(-10.0, -12.0, 13.0, 24.0, 2.5), &ink);
                self.fill(body(-7.0, -9.0, 7.0, 6.0, 1.0), &paint(ground, alpha));
                let hose = [point(3.0, 1.0), point(6.5, 1.0), point(6.5, 8.0), point(10.5, 8.0), point(10.5, -4.0), point(6.0, -9.0)];
                self.line(lines(&hose, false), &ink, 2.4 * unit);
            }
            Icon::Rest => {
                // A cup, steaming.
                self.fill(body(-11.0, -3.0, 17.0, 14.0, 4.0), &ink);
                self.line(arc(point(6.0, 3.0), 4.5 * unit, 0.0, 180.0), &ink, 2.4 * unit);
                for x in [-7.0, -2.5, 2.0] {
                    self.line(lines(&[point(x, -7.0), point(x + 1.2, -12.0)], false), &ink, 2.2 * unit);
                }
            }
            Icon::Route => {
                self.line(lines(&[point(-7.0, 13.0), point(-7.0, -12.0)], false), &ink, 2.8 * unit);
                self.fill(lines(&[point(-7.0, -12.0), point(11.0, -12.0), point(7.0, -6.0), point(11.0, 0.0), point(-7.0, 0.0)], true), &ink);
            }
            Icon::Award => {
                let star: Vec<_> = (0..10)
                    .map(|corner| {
                        let (sin, cos) = (corner as f32 * 36.0).to_radians().sin_cos();
                        let far = if corner % 2 == 0 { 14.0 } else { 6.0 };
                        point(sin * far, -cos * far)
                    })
                    .collect();
                self.fill(lines(&star, true), &ink);
            }
            Icon::Voice => {
                self.fill(body(-4.5, -13.0, 9.0, 17.0, 4.5), &ink);
                self.line(arc(point(0.0, -1.0), 9.0 * unit, 90.0, 270.0), &ink, 2.4 * unit);
                self.line(lines(&[point(0.0, 8.0), point(0.0, 12.5)], false), &ink, 2.4 * unit);
            }
            Icon::Service => {
                // A cog.
                for tooth in 0..8 {
                    let (sin, cos) = (tooth as f32 * 45.0).to_radians().sin_cos();
                    self.line(lines(&[point(sin * 7.0, -cos * 7.0), point(sin * 11.5, -cos * 11.5)], false), &ink, 4.2 * unit);
                }
                self.fill(ring(0.0, 0.0, 9.0), &ink);
                self.fill(ring(0.0, 0.0, 4.0), &paint(ground, alpha));
            }
            Icon::Speed => {
                self.line(arc(point(0.0, 3.0), 12.0 * unit, -115.0, 115.0), &ink, 2.8 * unit);
                self.line(lines(&[point(0.0, 3.0), point(6.0, -4.0)], false), &ink, 2.8 * unit);
                self.fill(ring(0.0, 3.0, 3.0), &ink);
            }
            Icon::Weather => {
                self.fill(ring(-5.0, 2.0, 7.0), &ink);
                self.fill(ring(4.0, -1.0, 8.5), &ink);
                self.fill(body(-12.0, 1.0, 25.0, 8.5, 4.2), &ink);
            }
        }
    }
}
