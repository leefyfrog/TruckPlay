//! As the truck's switched on: its maker's logo and TruckPlay's name on black, before the instruments come up.

use tiny_skia::{Color, FilterQuality, Pixmap, PixmapPaint};

use crate::text::Weight;
use crate::{ACROSS, Align, Canvas, Fit, GREY, Layout, Painter, Patch, WHITE, WHOLE, paint, round_rect};

/// How long it takes to come together, stays, and goes dark again, seconds.
const COMES: f32 = 0.9;
const STAYS: f32 = 2.7;
/// All of it; the instruments come up from here.
pub const WELCOME: f32 = 3.1;
/// How long those take from black.
const COME_UP: f32 = 0.45;

/// How bright the display is `seconds` after the truck was switched on: dark between the welcome and the instruments.
pub fn brightness(seconds: f32) -> f32 {
    let share = if seconds < WELCOME { (WELCOME - seconds) / (WELCOME - STAYS) } else { (seconds - WELCOME) / COME_UP };
    share.clamp(0.0, 1.0)
}

/// A picture from a file, at the height it's drawn in.
pub struct Picture(Pixmap);

impl Picture {
    /// A PNG's bytes; `None`: not one, or an empty or a huge one.
    pub fn read(png: &[u8], high: u32) -> Option<Self> {
        let whole = Pixmap::decode_png(png).ok()?;
        let (from_wide, from_high) = (whole.width(), whole.height());
        if from_wide.max(from_high) > 4096 || high == 0 {
            return None;
        }
        let high = high.min(from_high);
        let wide = (from_wide * high / from_high).max(1);
        let mut picture = Pixmap::new(wide, high)?;
        // Each pixel all of what's in its place, evenly: a logo's fine lines stay.
        for (at, pixel) in picture.data_mut().chunks_exact_mut(4).enumerate() {
            let (x, y) = (at as u32 % wide, at as u32 / wide);
            let span = |at: u32, of: u32, from: u32| (at * from / of, ((at + 1) * from).div_ceil(of).min(from));
            let ((left, right), (top, bottom)) = (span(x, wide, from_wide), span(y, high, from_high));
            let mut sum = [0u32; 4];
            for row in top..bottom {
                for column in left..right {
                    let place = ((row * from_wide + column) * 4) as usize;
                    sum.iter_mut().zip(&whole.data()[place..place + 4]).for_each(|(sum, part)| *sum += u32::from(*part));
                }
            }
            let count = (right - left) * (bottom - top);
            // Blue first, as the cluster's picture has it.
            for (part, from) in pixel.iter_mut().zip([2, 1, 0, 3]) {
                *part = (sum[from] / count) as u8;
            }
        }
        Some(Self(picture))
    }

    /// Its shape, all in one colour.
    pub(crate) fn inked(&self, rgb: u32) -> Self {
        let mut picture = self.0.clone();
        for pixel in picture.data_mut().chunks_exact_mut(4) {
            let solid = u32::from(pixel[3]);
            for (part, shift) in pixel[..3].iter_mut().zip([0, 8, 16]) {
                *part = (((rgb >> shift) & 0xff) * solid / 255) as u8;
            }
        }
        Self(picture)
    }
}

/// What the welcome shows beside TruckPlay's name.
pub struct Welcome<'a> {
    /// The truck's maker's logo; without one, its name.
    pub logo: Option<&'a Picture>,
    pub maker: &'a str,
    pub mark: Option<&'a Picture>,
}

impl Painter {
    /// The welcome, `seconds` after the truck was switched on: which patches of the picture changed.
    pub fn welcome(&mut self, welcome: &Welcome, fit: Fit, seconds: f32) -> Vec<Patch> {
        // Together already: as last drawn, only its light changes ([`brightness`]).
        if self.welcomed.replace(seconds).is_some_and(|before| before >= COMES && seconds >= before) {
            return Vec::new();
        }
        self.still_for = None;
        self.drawn.clear();
        self.dark = false;
        self.picture.fill(Color::BLACK);
        let mut canvas = Canvas::new(&mut self.picture, fit, Layout::Quiet, &self.bold, &self.plain, self.look);
        canvas.welcome(welcome, (seconds / COMES).clamp(0.0, 1.0));
        vec![WHOLE]
    }
}

impl Canvas<'_> {
    /// `come`: how far it has come together, 0 to 1.
    fn welcome(&mut self, welcome: &Welcome, come: f32) {
        let ease = 1.0 - (1.0 - come).powi(3);
        let middle = self.down / 2.0;
        let (gap, name) = (44.0, 58.0);
        let logo_high = (self.down * 0.40).min(190.0);
        let logo_wide = match welcome.logo {
            Some(logo) => logo_high * logo.0.width() as f32 / logo.0.height() as f32,
            None => self.bold.width(welcome.maker, name),
        };
        let (mark_high, mark_gap) = if welcome.mark.is_some() { (78.0, 20.0) } else { (0.0, 0.0) };
        let ours = mark_high + mark_gap + self.bold.width("TruckPlay", name);
        let left = (ACROSS - logo_wide - gap * 2.0 - ours) / 2.0;
        let line = left + logo_wide + gap;
        // Out of the line between them, each to its side.
        let slide = 36.0 * (1.0 - ease);
        let baseline = middle + name * 0.35;
        match welcome.logo {
            Some(logo) => self.picture_at(logo, (left + slide, middle - logo_high / 2.0), logo_high, ease),
            None => {
                self.words(Weight::Bold, welcome.maker, name, (left + slide, baseline), Align::Left, WHITE, ease);
            }
        }
        let tall = (logo_high * 0.72) * ease;
        self.fill(round_rect(line - 1.25, middle - tall / 2.0, 2.5, tall, 1.25), &paint(GREY, 0.8 * ease));
        let mut at = line + gap - slide;
        if let Some(mark) = welcome.mark {
            self.picture_at(mark, (at, middle - mark_high / 2.0), mark_high, ease);
            at += mark_high + mark_gap;
        }
        self.words(Weight::Bold, "TruckPlay", name, (at, baseline), Align::Left, WHITE, ease);
    }

    /// The maker's name over the gear; under it on the map's smaller dial, whose numbers leave no room there.
    pub(crate) fn badge(&mut self, badge: Option<&Picture>) {
        let Some(badge) = badge else { return };
        let (radius, _, (x, y)) = self.dials();
        let shape = badge.0.width() as f32 / badge.0.height() as f32;
        let (wide, lower) = if self.layout == Layout::Map || self.look.has_full_middle() { (0.52, 0.60) } else { (0.72, -0.47) };
        let high = (radius * 0.12).min(radius * wide / shape);
        self.picture_at(badge, (x - high * shape / 2.0, y + radius * lower - high / 2.0), high, 0.92);
    }

    fn picture_at(&mut self, picture: &Picture, (x, y): (f32, f32), high: f32, alpha: f32) {
        let scale = high / picture.0.height() as f32;
        let place = self.place.pre_translate(x, y).pre_scale(scale, scale);
        let paint = PixmapPaint { opacity: alpha.clamp(0.0, 1.0), quality: FilterQuality::Bilinear, ..PixmapPaint::default() };
        self.picture.draw_pixmap(0, 0, picture.0.as_ref(), &paint, place, None);
    }
}

#[cfg(test)]
mod tests {
    use tiny_skia::Transform;

    use super::*;
    use crate::State;

    /// A red picture, `wide` x `high`.
    fn png(wide: u32, high: u32) -> Vec<u8> {
        let mut picture = Pixmap::new(wide, high).unwrap();
        picture.fill(Color::from_rgba8(255, 0, 0, 255));
        picture.encode_png().unwrap()
    }

    #[test]
    fn reads_a_picture_at_the_height_its_drawn_in() {
        let picture = Picture::read(&png(300, 200), 50).unwrap();
        assert_eq!((picture.0.width(), picture.0.height()), (75, 50));
        // Blue first.
        assert_eq!(picture.0.data()[..4], [0, 0, 255, 255]);
        // No larger than it is.
        assert_eq!(Picture::read(&png(30, 20), 50).unwrap().0.height(), 20);
        assert!(Picture::read(b"not a picture", 50).is_none());
    }

    #[test]
    fn comes_together_stays_and_makes_way_for_the_instruments() {
        let mut painter = Painter::new();
        let logo = Picture::read(&png(300, 200), 190).unwrap();
        let welcome = Welcome { logo: Some(&logo), maker: "Scania", mark: None };
        let mut at = |seconds: f32| painter.welcome(&welcome, Fit::default(), seconds).len();
        assert_eq!((at(0.0), at(0.4), at(1.0), at(1.5), at(2.9)), (1, 1, 1, 0, 0));
        // Then the instruments, all of them; and the next time from the start.
        let state = State { on: true, ..State::default() };
        assert_eq!(painter.draw(&state, Fit::default(), Layout::Gauges, None), [WHOLE]);
        assert_eq!(painter.welcome(&welcome, Fit::default(), 1.2).len(), 1);
    }

    #[test]
    fn goes_dark_between_the_two() {
        assert_eq!((brightness(0.5), brightness(STAYS)), (1.0, 1.0));
        assert!(brightness(WELCOME - 0.1) < 0.4 && brightness(WELCOME) == 0.0);
        assert_eq!(brightness(WELCOME + COME_UP), 1.0);
    }

    /// For a look, with a logo and TruckPlay's mark from files.
    #[test]
    #[ignore = "writes pictures; set CLUSTER_PNG, CLUSTER_LOGO and CLUSTER_MARK"]
    fn pictures() {
        let read = |name: &str| std::fs::read(std::env::var(name).unwrap()).unwrap();
        let (logo, mark) = (Picture::read(&read("CLUSTER_LOGO"), 190).unwrap(), Picture::read(&read("CLUSTER_MARK"), 78).unwrap());
        let base = std::env::var("CLUSTER_PNG").unwrap();
        for (index, (logo, seconds)) in [(Some(&logo), 0.18), (Some(&logo), 2.0), (None, 2.0)].into_iter().enumerate() {
            let mut painter = Painter::new();
            if index == 2 {
                painter.set_badge(Picture::read(&read("CLUSTER_BADGE"), 24));
                for (name, layout) in [("g", Layout::Gauges), ("m", Layout::Map)] {
                    let state = State { on: true, gear: 12, rpm: 1180.0, speed: 22.0, ..State::default() };
                    painter.draw(&state, Fit { shape: 2.67, ..Fit::default() }, layout, None);
                    painter.picture.save_png(format!("{base}b{name}.png")).unwrap();
                }
            }
            painter.welcome(&Welcome { logo, maker: "VOLVO", mark: Some(&mark) }, Fit { shape: 2.67, ..Fit::default() }, seconds);
            let mut seen = Pixmap::new(1024, 383).unwrap();
            let paint = PixmapPaint { quality: FilterQuality::Bilinear, ..PixmapPaint::default() };
            seen.draw_pixmap(0, 0, painter.picture.as_ref(), &paint, Transform::from_scale(1.0, 383.0 / 480.0), None);
            seen.data_mut().chunks_exact_mut(4).for_each(|pixel| pixel.swap(0, 2));
            seen.save_png(format!("{base}w{index}.png")).unwrap();
        }
    }
}
