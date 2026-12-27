//! What's in the blind spots: a light down that side of the display.
//!
//! Yellow into orange with something there, orange into red while the truck is indicating its way. How bright, from one
//! moment to the next, is the caller's ([`crate::State::blind_glow`]).

use tiny_skia::{GradientStop, Paint, Point, RadialGradient, Rect, SpreadMode, Transform};

use crate::{ACROSS, Blind, Canvas, Layout, TOP_ROOM, colour, paint, round_rect};

/// From the light's far end to its heart, at the display's edge. The far end the darker colour: yellow, dim, is olive.
const THERE: [u32; 3] = [0xff5a00, 0xff9500, 0xffd020];
const IN_THE_WAY: [u32; 3] = [0xe0001c, 0xff1420, 0xff6a1a];

fn colours(blind: Blind) -> Option<[u32; 3]> {
    match blind {
        Blind::Clear => None,
        Blind::Vehicle => Some(THERE),
        Blind::InTheWay => Some(IN_THE_WAY),
    }
}

/// Round `heart`, `wide` and `high` to where there's nothing of it left.
fn glow(heart: (f32, f32), wide: f32, high: f32, [far, near, core]: [u32; 3], alpha: f32) -> Option<Paint<'static>> {
    let stop = |at: f32, rgb: u32, share: f32| GradientStop::new(at, colour(rgb, share * alpha));
    let stops = vec![stop(0.0, core, 0.92), stop(0.22, near, 0.66), stop(0.55, far, 0.32), stop(1.0, far, 0.0)];
    let round = Transform::from_row(wide, 0.0, 0.0, high, heart.0, heart.1);
    let shader = RadialGradient::new(Point::zero(), 0.0, Point::zero(), 1.0, stops, SpreadMode::Pad, round)?;
    Some(Paint { shader, anti_alias: true, ..Paint::default() })
}

impl Canvas<'_> {
    /// The light down one side.
    pub(crate) fn blind_light(&mut self, blind: Blind, alpha: f32, right: bool) {
        let Some(colours) = colours(blind) else { return };
        let (radius, speed, _) = self.dials();
        // Over the map, under the turn's room and no further in than the dial's own: other parts are drawn there.
        let (top, wide) = match self.layout {
            Layout::Map => (TOP_ROOM + 3.0, speed.0 + radius + 20.0),
            Layout::Quiet => (0.0, 330.0),
            Layout::Gauges | Layout::Trip => (0.0, speed.0 + radius * 0.8),
        };
        let high = self.down - top;
        let middle = top + high / 2.0;
        let edge = if right { ACROSS } else { 0.0 };
        // Its top and bottom gone dark by the turn's room; past the display's own, where there's none.
        let reach = if top > 0.0 { high * 0.5 } else { high * 0.72 };
        let place = Rect::from_xywh(if right { ACROSS - wide } else { 0.0 }, top, wide, high);
        if let (Some(place), Some(light)) = (place, glow((edge, middle), wide, reach, colours, alpha)) {
            self.picture.fill_rect(place, &light, self.place, None);
        }
        // The lamp it comes from, solid along the edge.
        let (thick, long) = (16.0, high * 0.70);
        let left = if right { ACROSS - thick } else { 0.0 };
        self.fill(round_rect(left, middle - long / 2.0, thick, long, 7.5), &paint(colours[1], alpha));
        let (thin, short) = (5.0, long - 14.0);
        let left = if right { ACROSS - thin - 5.0 } else { 5.0 };
        self.fill(round_rect(left, middle - short / 2.0, thin, short, 2.5), &paint(colours[2], alpha));
    }
}
