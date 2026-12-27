//! The cluster's type: Instrument Sans, as the screen's own, its letters drawn as shapes.

use tiny_skia::{Path, PathBuilder};
use ttf_parser::{Face, GlyphId, OutlineBuilder};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Weight {
    Regular,
    Bold,
}

pub struct Font {
    face: Face<'static>,
}

struct Shape<'a> {
    path: &'a mut PathBuilder,
    x: f32,
    y: f32,
    scale: f32,
}

impl Shape<'_> {
    fn at(&self, x: f32, y: f32) -> (f32, f32) {
        (self.x + x * self.scale, self.y - y * self.scale)
    }
}

impl OutlineBuilder for Shape<'_> {
    fn move_to(&mut self, x: f32, y: f32) {
        let (x, y) = self.at(x, y);
        self.path.move_to(x, y);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        let (x, y) = self.at(x, y);
        self.path.line_to(x, y);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let ((x1, y1), (x, y)) = (self.at(x1, y1), self.at(x, y));
        self.path.quad_to(x1, y1, x, y);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let ((x1, y1), (x2, y2), (x, y)) = (self.at(x1, y1), self.at(x2, y2), self.at(x, y));
        self.path.cubic_to(x1, y1, x2, y2, x, y);
    }
    fn close(&mut self) {
        self.path.close();
    }
}

impl Font {
    pub fn new(weight: Weight) -> Self {
        let bytes: &'static [u8] = match weight {
            Weight::Regular => include_bytes!("../fonts/InstrumentSans-Regular.ttf"),
            Weight::Bold => include_bytes!("../fonts/InstrumentSans-Bold.ttf"),
        };
        Self { face: Face::parse(bytes, 0).expect("a font of our own") }
    }

    /// A letter's shape; one the font doesn't have is a space.
    fn glyph(&self, letter: char) -> Option<GlyphId> {
        self.face.glyph_index(letter).or_else(|| self.face.glyph_index(' '))
    }

    fn advance(&self, letter: char) -> f32 {
        self.glyph(letter).and_then(|glyph| self.face.glyph_hor_advance(glyph)).map_or(0.0, f32::from)
    }

    pub fn width(&self, words: &str, size: f32) -> f32 {
        words.chars().map(|letter| self.advance(letter)).sum::<f32>() * size / f32::from(self.face.units_per_em())
    }

    /// The words as one shape, from `x`, their line at `y`.
    pub fn outline(&self, words: &str, size: f32, x: f32, y: f32) -> Option<Path> {
        let scale = size / f32::from(self.face.units_per_em());
        let mut path = PathBuilder::new();
        let mut at = x;
        for letter in words.chars() {
            if let Some(glyph) = self.glyph(letter) {
                self.face.outline_glyph(glyph, &mut Shape { path: &mut path, x: at, y, scale });
            }
            at += self.advance(letter) * scale;
        }
        path.finish()
    }
}
