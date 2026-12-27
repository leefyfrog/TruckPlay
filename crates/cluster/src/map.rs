//! The cluster's map: the roads ahead of the truck and the route, tilted, seen from behind it, as a car's digital
//! instruments have it. Each road is a ribbon on the ground, seen in perspective; a class at a time is one shape, so a town
//! full of streets is a few shapes to fill.

use std::collections::BTreeMap;

use tiny_skia::{Path, PathBuilder};

use crate::tiles::{Bounds, Class, Ground, Place, Road, Stop, Tiles};

/// Where the map is seen from.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Eye {
    pub at: Place,
    /// The way the truck faces, a unit direction.
    pub facing: Place,
    /// Layout units a metre takes at the truck.
    pub scale: f32,
}

/// How far down the eye looks (degrees from straight down), and how far it is from the truck, in the picture's heights.
const PITCH: f32 = 50.0;
const AWAY: f32 = 1.35;
/// The nearest the ground is drawn, as a share of how far the truck is.
const NEAREST: f32 = 0.34;
/// How far ahead it's drawn, in the picture's widths.
const FURTHEST: f32 = 0.92;

/// A colour, `0xRRGGBB` (the Maps app's by night: ui/src/cabin/maps/style.ts).
const SEA: u32 = 0x0c3f63;
pub const LAND: u32 = 0x0e2630;
const AREAS: [u32; 4] = [0x15323d, 0x193842, 0x23434f, 0x0d3b36];
const TUNNEL: u32 = 0x193544;
const ROUTE: u32 = 0x5b9dff;
const ROUTE_EDGE: u32 = 0x1f56b4;

fn road_colour(class: Class) -> (u32, u32) {
    match class {
        Class::Rail => (0x34495a, 0x34495a),
        Class::Minor => (0x3b5672, 0x1a3040),
        Class::Local => (0x456494, 0x1b3144),
        Class::Trunk => (0x5674b0, 0x24395a),
        Class::Motorway => (0x6787c8, 0x293f66),
    }
}

/// How wide a road is drawn, metres: its own, but wide enough to tell; and how much wider its edge.
fn road_width(road: &Road, scale: f32) -> f32 {
    let least = match road.class {
        Class::Rail => 1.6,
        Class::Minor => 3.4,
        Class::Local => 5.6,
        Class::Trunk => 8.0,
        Class::Motorway => 10.0,
    };
    road.width.min(40.0).max(least / scale)
}

/// The ground as the picture has it: `across` by `down` units, the truck at `truck`.
pub struct View {
    eye: Eye,
    right: Place,
    truck: (f32, f32),
    away: f32,
    sin: f32,
    cos: f32,
    near: f32,
    far: f32,
    across: f32,
}

impl View {
    pub fn new(eye: Eye, across: f32, down: f32, truck: (f32, f32)) -> Self {
        let (sin, cos) = PITCH.to_radians().sin_cos();
        let away = down * AWAY;
        Self {
            eye,
            right: [-eye.facing[1], eye.facing[0]],
            truck,
            away,
            sin,
            cos,
            near: away * (NEAREST - 1.0) / sin,
            far: across * FURTHEST,
            across,
        }
    }

    /// A place as the truck has it: to its right and ahead, in layout units on the ground.
    fn ground(&self, place: Place) -> Place {
        let [x, z] = [place[0] - self.eye.at[0], place[1] - self.eye.at[1]];
        let part = |way: Place| (x * way[0] + z * way[1]) * self.eye.scale;
        [part(self.right), part(self.eye.facing)]
    }

    /// Where a place on the ground is in the picture.
    fn seen(&self, [right, ahead]: Place) -> (f32, f32) {
        let nearer = self.away / (self.away + ahead * self.sin);
        (self.truck.0 + right * nearer, self.truck.1 - ahead * self.cos * nearer)
    }

    /// The highest the ground reaches in the picture.
    pub fn horizon(&self) -> f32 {
        self.seen([0.0, self.far]).1
    }

    /// What of the world can be in the picture.
    pub fn bounds(&self) -> Bounds {
        let wide = |ahead: f32| (self.across / 2.0) * (self.away + ahead * self.sin) / self.away;
        let corners = [(self.near, -1.0), (self.near, 1.0), (self.far, -1.0), (self.far, 1.0)].map(|(ahead, side)| {
            let right = side * wide(ahead);
            [0, 1].map(|axis| self.eye.at[axis] + (self.right[axis] * right + self.eye.facing[axis] * ahead) / self.eye.scale)
        });
        let least = |axis: usize| corners.iter().map(|corner| corner[axis]).fold(f32::MAX, f32::min);
        let most = |axis: usize| corners.iter().map(|corner| corner[axis]).fold(f32::MIN, f32::max);
        Bounds { from: [least(0), least(1)], to: [most(0), most(1)] }
    }

    /// The stretches of a line between the nearest and the furthest drawn.
    fn stretches(&self, line: &[Place]) -> Vec<Vec<Place>> {
        let mut stretches: Vec<Vec<Place>> = Vec::new();
        let mut open = false;
        for pair in line.windows(2) {
            let [a, b] = [pair[0], pair[1]];
            let along = b[1] - a[1];
            let (mut from, mut to) = (0.0f32, 1.0f32);
            if along == 0.0 {
                if a[1] < self.near || a[1] > self.far {
                    open = false;
                    continue;
                }
            } else {
                let (near, far) = ((self.near - a[1]) / along, (self.far - a[1]) / along);
                from = from.max(near.min(far));
                to = to.min(near.max(far));
            }
            if from >= to {
                open = false;
                continue;
            }
            let at = |t: f32| [a[0] + (b[0] - a[0]) * t, a[1] + along * t];
            if !open || from > 0.0 {
                stretches.push(vec![at(from)]);
            }
            if let Some(stretch) = stretches.last_mut() {
                stretch.push(at(to));
            }
            open = to >= 1.0;
        }
        stretches
    }

    /// `line` (on the ground) as a ribbon `width` layout units wide into `path`: always round the same way, so ribbons that
    /// cross are one shape.
    fn ribbon(&self, path: &mut PathBuilder, line: &[Place], width: f32) {
        for mut stretch in self.stretches(line) {
            stretch.dedup_by(|a, b| (a[0] - b[0]).hypot(a[1] - b[1]) < 0.4);
            let count = stretch.len();
            if count < 2 {
                continue;
            }
            let way = |from: Place, to: Place| {
                let (x, y) = (to[0] - from[0], to[1] - from[1]);
                let long = x.hypot(y).max(1e-6);
                [x / long, y / long]
            };
            let half = width / 2.0;
            // A little past its ends: the next road goes on from there.
            let (first, last) = (way(stretch[0], stretch[1]), way(stretch[count - 2], stretch[count - 1]));
            stretch[0] = [stretch[0][0] - first[0] * half * 0.6, stretch[0][1] - first[1] * half * 0.6];
            stretch[count - 1] = [stretch[count - 1][0] + last[0] * half * 0.6, stretch[count - 1][1] + last[1] * half * 0.6];
            let across: Vec<Place> = (0..count)
                .map(|at| {
                    let before = way(stretch[at.max(1) - 1], stretch[at.max(1)]);
                    let after = way(stretch[at.min(count - 2)], stretch[at.min(count - 2) + 1]);
                    let (x, y) = (-(before[1] + after[1]), before[0] + after[0]);
                    let long = x.hypot(y);
                    if long < 0.3 {
                        return [-before[1] * half, before[0] * half];
                    }
                    // Out to where the two sides meet, but no spike at a sharp bend.
                    let out = (2.0 / long).min(1.8) * half / long;
                    [x * out, y * out]
                })
                .collect();
            let side = |at: usize, side: f32| {
                self.seen([stretch[at][0] + across[at][0] * side, stretch[at][1] + across[at][1] * side])
            };
            let (x, y) = side(0, 1.0);
            path.move_to(x, y);
            for (at, way) in (1..count).map(|at| (at, 1.0)).chain((0..count).rev().map(|at| (at, -1.0))) {
                let (x, y) = side(at, way);
                path.line_to(x, y);
            }
            path.close();
        }
    }

    /// A ring (on the ground) cut to what's drawn, into `path`.
    fn ring(&self, path: &mut PathBuilder, ring: &[Place]) {
        let cut = |ring: &[Place], inside: &dyn Fn(f32) -> bool, edge: f32| -> Vec<Place> {
            let mut kept = Vec::with_capacity(ring.len() + 4);
            for (at, &b) in ring.iter().enumerate() {
                let a = ring[(at + ring.len() - 1) % ring.len()];
                if inside(a[1]) != inside(b[1]) {
                    let t = (edge - a[1]) / (b[1] - a[1]);
                    kept.push([a[0] + (b[0] - a[0]) * t, edge]);
                }
                if inside(b[1]) {
                    kept.push(b);
                }
            }
            kept
        };
        let kept = cut(ring, &|ahead| ahead >= self.near, self.near);
        let kept = cut(&kept, &|ahead| ahead <= self.far, self.far);
        for (at, &place) in kept.iter().enumerate() {
            let (x, y) = self.seen(place);
            if at == 0 { path.move_to(x, y) } else { path.line_to(x, y) }
        }
        if !kept.is_empty() {
            path.close();
        }
    }

    /// The map's shapes in the order they're painted, with their colours; polygons by the even-odd rule.
    pub fn shapes(&self, tiles: &Tiles, route: &[Place]) -> Vec<(u32, bool, Path)> {
        let bounds = self.bounds();
        let mut painted = Vec::new();
        // The ground.
        let mut grounds: BTreeMap<Ground, PathBuilder> = BTreeMap::new();
        // By level, tunnels first in each: each class's edge, then its fill.
        let mut roads: BTreeMap<(u8, bool, bool, Class), PathBuilder> = BTreeMap::new();
        for tile in tiles.shown() {
            for shape in tile.shapes.iter().filter(|shape| shape.bounds.meets(&bounds)) {
                let path = grounds.entry(shape.ground).or_default();
                for ring in &shape.rings {
                    let ring: Vec<Place> = ring.iter().map(|&place| self.ground(place)).collect();
                    self.ring(path, &ring);
                }
            }
            for road in tile.roads.iter().filter(|road| road.bounds.meets(&bounds)) {
                let line: Vec<Place> = road.line.iter().map(|&place| self.ground(place)).collect();
                // Far off, the small ones are too thin to tell.
                let nearest = line.iter().map(|place| place[1]).fold(f32::MAX, f32::min);
                if road.class <= Class::Minor && nearest > self.far * 0.55 {
                    continue;
                }
                let width = road_width(road, self.eye.scale) * self.eye.scale;
                let key = |fill: bool| (road.level, !road.tunnel, fill, road.class);
                if !road.tunnel && road.class > Class::Minor && nearest < self.far * 0.6 {
                    self.ribbon(roads.entry(key(false)).or_default(), &line, width + 3.0);
                }
                self.ribbon(roads.entry(key(true)).or_default(), &line, width);
            }
        }
        for (ground, path) in grounds {
            let rgb = match ground {
                Ground::Sea | Ground::Water => SEA,
                Ground::Land => LAND,
                Ground::Area(colour) => AREAS[usize::from(colour.min(3))],
            };
            painted.extend(path.finish().map(|path| (rgb, true, path)));
        }
        for ((_, open, fill, class), path) in roads {
            let (colour, edge) = road_colour(class);
            let rgb = if !open { TUNNEL } else if fill { colour } else { edge };
            painted.extend(path.finish().map(|path| (rgb, false, path)));
        }
        // The route, from the truck on.
        let line: Vec<Place> = ahead(route, self.eye.at).into_iter().map(|place| self.ground(place)).collect();
        for (rgb, width) in [(ROUTE_EDGE, 19.0), (ROUTE, 13.0)] {
            let mut path = PathBuilder::new();
            self.ribbon(&mut path, &line, width);
            painted.extend(path.finish().map(|path| (rgb, false, path)));
        }
        painted
    }
}

impl View {
    /// The stops in sight, the furthest first: where each is in the picture, and how large next to one beside the truck.
    /// None so far off, or so near another of its kind, that they'd run into one another.
    pub fn stops(&self, tiles: &Tiles) -> Vec<(Stop, (f32, f32), f32)> {
        let mut seen: Vec<(Stop, Place)> = Vec::new();
        for &(stop, at) in tiles.shown().flat_map(|tile| &tile.stops) {
            let ground = self.ground(at);
            let near = |other: &(Stop, Place)| other.0 == stop && (other.1[0] - ground[0]).hypot(other.1[1] - ground[1]) < 30.0;
            if (self.near * 0.5..self.far * 0.5).contains(&ground[1]) && !seen.iter().any(near) {
                seen.push((stop, ground));
            }
        }
        seen.sort_by(|a, b| b.1[1].total_cmp(&a.1[1]));
        seen.into_iter()
            .map(|(stop, ground)| (stop, self.seen(ground), (self.away / (self.away + ground[1] * self.sin)).clamp(0.6, 1.15)))
            .collect()
    }
}

/// How much closer the map is as a turn `metres` ahead comes near at `speed` (m/s), as the Maps app's
/// (ui/src/cabin/maps/camera.ts `turnZoom`).
pub fn closer_at(metres: f32, speed: f32) -> f32 {
    let far = (speed.abs() * 9.0).clamp(70.0, 260.0);
    let t = ((far - metres) / (far * 0.6)).clamp(0.0, 1.0);
    1.0 + 0.8 * t * t * (3.0 - 2.0 * t)
}

/// This far off the route (metres), the truck isn't on it: it's shown whole.
const OFF_ROUTE: f32 = 60.0;

/// The part of the route still ahead of `truck`: from beside it on.
fn ahead(route: &[Place], truck: Place) -> Vec<Place> {
    let mut best: Option<(f32, usize, Place)> = None;
    for (at, pair) in route.windows(2).enumerate() {
        let way = [pair[1][0] - pair[0][0], pair[1][1] - pair[0][1]];
        let long = way[0] * way[0] + way[1] * way[1];
        let along = (truck[0] - pair[0][0]) * way[0] + (truck[1] - pair[0][1]) * way[1];
        let share = if long > 0.0 { (along / long).clamp(0.0, 1.0) } else { 0.0 };
        let place = [pair[0][0] + way[0] * share, pair[0][1] + way[1] * share];
        let off = (place[0] - truck[0]).hypot(place[1] - truck[1]);
        if best.is_none_or(|(least, ..)| off < least) {
            best = Some((off, at, place));
        }
    }
    match best {
        Some((off, at, place)) if off < OFF_ROUTE => {
            std::iter::once(place).chain(route[at + 1..].iter().copied()).collect()
        }
        _ => route.to_vec(),
    }
}

/// The scale at `speed` (m/s): close in town, further out on the motorway, as the Maps app's.
pub fn scale_for(speed: f32) -> f32 {
    let t = ((speed.abs() * 3.6 - 20.0) / 70.0).clamp(0.0, 1.0);
    1.5 * 0.45f32.powf(t * t * (3.0 - 2.0 * t))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn view(facing: Place) -> View {
        View::new(Eye { at: [100.0, 200.0], facing, scale: 1.0 }, 1280.0, 533.0, (640.0, 380.0))
    }

    #[test]
    fn what_is_ahead_is_up_and_what_is_right_is_right() {
        let north = view([0.0, -1.0]);
        assert_eq!(north.seen(north.ground([100.0, 200.0])), (640.0, 380.0));
        let (x, y) = north.seen(north.ground([150.0, 100.0]));
        assert!(x > 660.0 && y < 340.0);
        // Facing east, the south is to the right.
        let east = view([1.0, 0.0]);
        assert!(east.seen(east.ground([100.0, 260.0])).0 > 660.0);
        assert!(north.horizon() < 130.0 && north.horizon() > -400.0);
        assert!(north.bounds().meets(&Bounds { from: [100.0, 200.0], to: [100.0, 200.0] }));
    }

    #[test]
    fn a_line_is_cut_where_it_passes_the_eye() {
        let view = view([0.0, -1.0]);
        let cut = view.stretches(&[[0.0, -9000.0], [0.0, 9000.0], [50.0, 9000.0], [50.0, 0.0]]);
        assert_eq!(cut.len(), 2);
        assert!(cut.iter().flatten().all(|place| place[1] >= view.near - 0.01 && place[1] <= view.far + 0.01));
        assert!(view.stretches(&[[0.0, 9000.0], [9.0, 9000.0]]).is_empty());
    }

    #[test]
    fn the_route_begins_beside_the_truck() {
        let route = [[0.0, 0.0], [100.0, 0.0], [200.0, 0.0]];
        assert_eq!(ahead(&route, [130.0, 5.0]), vec![[130.0, 0.0], [200.0, 0.0]]);
        assert_eq!(ahead(&route, [130.0, 500.0]).len(), 3);
        assert!(ahead(&[], [0.0, 0.0]).is_empty());
    }
}
