//! The Maps app's own vector tiles (`truckplay_mapdata::tiles`), read for the cluster's map: the land, the water, the
//! game's map areas and the roads, on the game's ground (metres, x east, z south). Its last zoom's alone.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// The zoom read: the tiles' last.
const ZOOM: u8 = 14;
/// Tiles across the world at it, and metres in a degree (`truckplay_mapdata::area::METRES_PER_DEGREE`).
const ACROSS: f64 = (1u32 << ZOOM) as f64;
const METRES_PER_DEGREE: f64 = 111_319.490_793_273_57;
/// A tile's side on the ground, metres (the ground lies along the equator, where the map barely bends).
pub const SIDE: f32 = (360.0 * METRES_PER_DEGREE / ACROSS) as f32;
/// The most tiles kept.
const KEPT: usize = 12;

pub type Place = [f32; 2];

/// What a shape is painted as, from the ground up.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Ground {
    Sea,
    Land,
    Water,
    Area(u8),
}

/// Quietest first: later ones are drawn on top.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Class {
    Rail,
    Minor,
    Local,
    Trunk,
    Motorway,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub from: Place,
    pub to: Place,
}

impl Bounds {
    fn of<'a>(points: impl Iterator<Item = &'a Place>) -> Self {
        let none = Self { from: [f32::MAX; 2], to: [f32::MIN; 2] };
        points.fold(none, |b, p| Self {
            from: [b.from[0].min(p[0]), b.from[1].min(p[1])],
            to: [b.to[0].max(p[0]), b.to[1].max(p[1])],
        })
    }

    pub fn meets(&self, other: &Self) -> bool {
        self.from[0] <= other.to[0] && self.to[0] >= other.from[0] && self.from[1] <= other.to[1] && self.to[1] >= other.from[1]
    }
}

#[derive(Clone, Debug)]
pub struct Shape {
    pub ground: Ground,
    pub rings: Vec<Vec<Place>>,
    pub bounds: Bounds,
}

#[derive(Clone, Debug)]
pub struct Road {
    pub class: Class,
    /// Metres.
    pub width: f32,
    /// Over how many others it passes, and whether it's in a tunnel.
    pub level: u8,
    pub tunnel: bool,
    pub line: Vec<Place>,
    pub bounds: Bounds,
}

/// A place worth a mark on the way.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stop {
    Fuel,
    Parking,
}

#[derive(Clone, Debug, Default)]
pub struct Tile {
    pub shapes: Vec<Shape>,
    pub roads: Vec<Road>,
    pub stops: Vec<(Stop, Place)>,
}

/// The tiles of one map, read as they're come near.
pub struct Tiles {
    folder: PathBuf,
    /// By column and row; with when each was last asked for.
    kept: BTreeMap<(u32, u32), (Tile, u64)>,
    asked: u64,
}

impl Tiles {
    /// Those in `map`, a map's folder: where its `map.json` says they are.
    pub fn of_map(map: &Path) -> Option<Self> {
        let manifest = std::fs::read_to_string(map.join("map.json")).ok()?;
        Some(Self::in_folder(map.join(named(&manifest, "tiles").unwrap_or("tiles"))))
    }

    pub fn in_folder(folder: PathBuf) -> Self {
        Self { folder, kept: BTreeMap::new(), asked: 0 }
    }

    /// The tiles that meet `view`, those not read yet read now, `most` at most (a tile is some milliseconds' work): `false`
    /// with more to read.
    pub fn read(&mut self, view: Bounds, most: usize) -> bool {
        self.asked += 1;
        let (mut left, mut all) = (most, true);
        let (from, to) = (tile_at(view.from), tile_at(view.to));
        for y in from.1..=to.1 {
            for x in from.0..=to.0 {
                if let Some(tile) = self.kept.get_mut(&(x, y)) {
                    tile.1 = self.asked;
                } else if left > 0 {
                    left -= 1;
                    let file = self.folder.join(ZOOM.to_string()).join(x.to_string()).join(format!("{y}.pbf"));
                    // One not written is open sea (`truckplay_mapdata::tiles::SeaTiles`).
                    let tile = std::fs::read(file).ok().and_then(|bytes| decode(&bytes, x, y)).unwrap_or_else(|| sea(x, y));
                    self.kept.insert((x, y), (tile, self.asked));
                } else {
                    all = false;
                }
            }
        }
        while self.kept.len() > KEPT {
            let oldest = self.kept.iter().min_by_key(|(_, (_, asked))| *asked).map(|(&at, (_, asked))| (at, *asked));
            match oldest {
                Some((at, asked)) if asked < self.asked => self.kept.remove(&at),
                _ => break,
            };
        }
        all
    }

    pub fn shown(&self) -> impl Iterator<Item = &Tile> {
        self.kept.values().map(|(tile, _)| tile)
    }

    #[cfg(test)]
    pub fn put(&mut self, x: u32, y: u32, tile: Tile) {
        self.kept.insert((x, y), (tile, u64::MAX));
    }
}

/// The words after `"name":"` in a small manifest.
fn named<'a>(json: &'a str, name: &str) -> Option<&'a str> {
    let rest = json.split_once(&format!("\"{name}\""))?.1.trim_start().strip_prefix(':')?.trim_start().strip_prefix('"')?;
    rest.split_once('"').map(|(words, _)| words).filter(|words| !words.is_empty() && !words.contains(['\\', '/', '.']))
}

pub fn tile_at([x, z]: Place) -> (u32, u32) {
    let across = |metres: f32| ((f64::from(metres) / f64::from(SIDE) + ACROSS / 2.0).floor()).clamp(0.0, ACROSS - 1.0) as u32;
    (across(x), across(z))
}

/// Where tile (`x`, `y`) begins on the ground.
fn corner(x: u32, y: u32) -> [f64; 2] {
    let side = 360.0 * METRES_PER_DEGREE / ACROSS;
    let south = std::f64::consts::PI * (1.0 - 2.0 * f64::from(y) / ACROSS);
    [(f64::from(x) - ACROSS / 2.0) * side, -south.sinh().atan().to_degrees() * METRES_PER_DEGREE]
}

fn sea(x: u32, y: u32) -> Tile {
    let [left, top] = corner(x, y).map(|at| at as f32);
    let ring = vec![[left, top], [left + SIDE, top], [left + SIDE, top + SIDE], [left, top + SIDE]];
    Tile { shapes: vec![Shape { ground: Ground::Sea, bounds: Bounds::of(ring.iter()), rings: vec![ring] }], ..Tile::default() }
}

// ---------- The tiles' bytes: protocol buffers, as the Mapbox Vector Tile format has them ----------

fn varint(at: &mut &[u8]) -> Option<u64> {
    let mut value = 0;
    for shift in (0..64).step_by(7) {
        let (&byte, rest) = at.split_first()?;
        *at = rest;
        value |= u64::from(byte & 0x7f) << shift;
        if byte < 0x80 {
            return Some(value);
        }
    }
    None
}

enum Field<'a> {
    Number(u64),
    Bytes(&'a [u8]),
    Double(f64),
}

/// The next field: its number and what it holds; `None` at the end, or at what can't be read.
fn field<'a>(at: &mut &'a [u8]) -> Option<(u64, Field<'a>)> {
    let key = varint(at)?;
    let value = match key & 7 {
        0 => Field::Number(varint(at)?),
        1 => {
            let (bytes, rest) = at.split_at_checked(8)?;
            *at = rest;
            Field::Double(f64::from_le_bytes(bytes.try_into().ok()?))
        }
        2 => {
            let length = usize::try_from(varint(at)?).ok()?;
            let (bytes, rest) = at.split_at_checked(length)?;
            *at = rest;
            Field::Bytes(bytes)
        }
        5 => {
            let (bytes, rest) = at.split_at_checked(4)?;
            *at = rest;
            Field::Double(f64::from(f32::from_le_bytes(bytes.try_into().ok()?)))
        }
        _ => return None,
    };
    Some((key >> 3, value))
}

#[derive(Clone, Debug, PartialEq)]
enum Value {
    Words(String),
    Number(f64),
    Truth(bool),
}

fn value(mut bytes: &[u8]) -> Option<Value> {
    let (number, held) = field(&mut bytes)?;
    Some(match (number, held) {
        (1, Field::Bytes(words)) => Value::Words(String::from_utf8_lossy(words).into_owned()),
        (2 | 3, Field::Double(number)) => Value::Number(number),
        (4 | 5, Field::Number(number)) => Value::Number(number as f64),
        (6, Field::Number(number)) => Value::Number(((number >> 1) as i64 ^ -((number & 1) as i64)) as f64),
        (7, Field::Number(number)) => Value::Truth(number != 0),
        _ => return None,
    })
}

fn decode(mut bytes: &[u8], x: u32, y: u32) -> Option<Tile> {
    let mut tile = Tile::default();
    while !bytes.is_empty() {
        if let (3, Field::Bytes(layer)) = field(&mut bytes)? {
            read_layer(layer, x, y, &mut tile);
        }
    }
    // The ground from the sea up; the areas over it as they came.
    tile.shapes.sort_by_key(|shape| shape.ground);
    Some(tile)
}

/// A layer's shapes into `tile`; one of no use here (the buildings, the signs) is passed over whole.
fn read_layer(layer: &[u8], x: u32, y: u32, tile: &mut Tile) -> Option<()> {
    let (mut name, mut extent) = (&b""[..], 4096.0);
    let (mut keys, mut values, mut features) = (Vec::new(), Vec::new(), Vec::new());
    let mut at = layer;
    while !at.is_empty() {
        match field(&mut at)? {
            (1, Field::Bytes(words)) => {
                name = words;
                if !matches!(name, b"sea" | b"land" | b"water" | b"area" | b"road" | b"place") {
                    return None;
                }
            }
            (2, Field::Bytes(feature)) => features.push(feature),
            (3, Field::Bytes(key)) => keys.push(key),
            (4, Field::Bytes(held)) => values.push(value(held)),
            (5, Field::Number(units)) => extent = units as f64,
            _ => {}
        }
    }
    let (from, to) = (corner(x, y), corner(x + 1, y + 1));
    let scale = [(to[0] - from[0]) / extent, (to[1] - from[1]) / extent];
    let place = |units: [i64; 2]| -> Place { [0, 1].map(|axis| (from[axis] + units[axis] as f64 * scale[axis]) as f32) };
    for feature in features {
        let (mut tags, mut geometry) = (&b""[..], &b""[..]);
        let mut at = feature;
        while !at.is_empty() {
            match field(&mut at)? {
                (2, Field::Bytes(bytes)) => tags = bytes,
                (4, Field::Bytes(bytes)) => geometry = bytes,
                _ => {}
            }
        }
        let mut props = Vec::new();
        while !tags.is_empty() {
            let (key, held) = (varint(&mut tags)? as usize, varint(&mut tags)? as usize);
            if let (Some(key), Some(Some(held))) = (keys.get(key), values.get(held)) {
                props.push((*key, held));
            }
        }
        let prop = |name: &[u8]| props.iter().find(|(key, _)| *key == name).map(|(_, held)| *held);
        let number = |name: &[u8]| match prop(name) {
            Some(Value::Number(number)) => *number,
            _ => 0.0,
        };
        let lines: Vec<Vec<Place>> =
            lines_of(geometry)?.into_iter().map(|line| line.into_iter().map(place).collect()).collect();
        if name == b"place" {
            let stop = match prop(b"kind") {
                Some(Value::Words(kind)) if kind == "fuel" => Stop::Fuel,
                Some(Value::Words(kind)) if kind == "parking" => Stop::Parking,
                _ => continue,
            };
            tile.stops.extend(lines.iter().flatten().map(|&at| (stop, at)));
        } else if name == b"road" {
            let class = match prop(b"class") {
                Some(Value::Words(class)) => match class.as_str() {
                    "motorway" => Class::Motorway,
                    "trunk" => Class::Trunk,
                    "local" => Class::Local,
                    "rail" => Class::Rail,
                    _ => Class::Minor,
                },
                _ => Class::Minor,
            };
            tile.roads.extend(lines.into_iter().filter(|line| line.len() > 1).map(|line| Road {
                class,
                width: number(b"width") as f32,
                level: number(b"level").clamp(0.0, 9.0) as u8,
                tunnel: prop(b"tunnel") == Some(&Value::Truth(true)),
                bounds: Bounds::of(line.iter()),
                line,
            }));
        } else {
            let ground = match name {
                b"sea" => Ground::Sea,
                b"land" => Ground::Land,
                b"water" => Ground::Water,
                _ => Ground::Area(number(b"color").clamp(0.0, 3.0) as u8),
            };
            tile.shapes.push(Shape { ground, bounds: Bounds::of(lines.iter().flatten()), rings: lines });
        }
    }
    Some(())
}

/// A feature's lines (a polygon's rings), in the tile's units.
fn lines_of(mut at: &[u8]) -> Option<Vec<Vec<[i64; 2]>>> {
    let mut lines: Vec<Vec<[i64; 2]>> = Vec::new();
    let mut pen = [0i64; 2];
    while !at.is_empty() {
        let command = varint(&mut at)?;
        if command & 7 == 7 {
            continue;
        }
        for _ in 0..command >> 3 {
            for part in &mut pen {
                let step = varint(&mut at)?;
                *part += (step >> 1) as i64 ^ -((step & 1) as i64);
            }
            match command & 7 {
                1 => lines.push(vec![pen]),
                2 => lines.last_mut()?.push(pen),
                _ => return None,
            }
        }
    }
    Some(lines)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn number(value: u64) -> Vec<u8> {
        let (mut value, mut bytes) = (value, Vec::new());
        while value >= 0x80 {
            bytes.push(value as u8 | 0x80);
            value >>= 7;
        }
        bytes.push(value as u8);
        bytes
    }

    fn held(field: u64, bytes: &[u8]) -> Vec<u8> {
        [number(field << 3 | 2), number(bytes.len() as u64), bytes.to_vec()].concat()
    }

    fn zigzag(value: i64) -> Vec<u8> {
        number(((value << 1) ^ (value >> 63)) as u64)
    }

    /// A road from the tile's corner to its middle, as `truckplay_mapdata::tiles` writes one, among a layer passed over.
    fn tile_bytes() -> Vec<u8> {
        let geometry = [number(1 << 3 | 1), zigzag(0), zigzag(0), number(1 << 3 | 2), zigzag(8192), zigzag(8192)].concat();
        let feature = [held(2, &[0, 0, 1, 1, 2, 2]), number(3 << 3), number(2), held(4, &geometry)].concat();
        let road = [
            held(1, b"road"),
            held(2, &feature),
            held(3, b"class"),
            held(3, b"width"),
            held(3, b"tunnel"),
            held(4, &held(1, b"motorway")),
            held(4, &[number(3 << 3 | 1), 12.5f64.to_le_bytes().to_vec()].concat()),
            held(4, &[7 << 3, 1]),
            number(5 << 3),
            number(16384),
        ]
        .concat();
        [held(3, &[held(1, b"building"), vec![0xff; 40]].concat()), held(3, &road)].concat()
    }

    #[test]
    fn reads_a_road_where_it_is_on_the_ground() {
        let tile = decode(&tile_bytes(), 8192, 8192).unwrap();
        let road = &tile.roads[0];
        assert_eq!((road.class, road.width, road.tunnel, tile.roads.len()), (Class::Motorway, 12.5, true, 1));
        // The world's middle is the ground's.
        assert!(road.line[0][0].abs() < 0.1 && road.line[0][1].abs() < 0.1);
        assert!((road.line[1][0] - SIDE / 2.0).abs() < 0.5 && (road.line[1][1] - SIDE / 2.0).abs() < 0.5);
        assert_eq!(tile_at([10.0, 10.0]), (8192, 8192));
        assert_eq!(tile_at([-10.0, SIDE + 1.0]), (8191, 8193));
    }

    #[test]
    fn a_tile_that_ends_too_soon_is_no_harm() {
        let bytes = tile_bytes();
        for end in 0..bytes.len() {
            let _ = decode(&bytes[..end], 1, 1);
        }
    }

    #[test]
    fn reads_the_tiles_round_the_truck_a_few_at_a_time_and_lets_go_of_the_rest() {
        let map = std::env::temp_dir().join(format!("truckplay-tiles-{}", std::process::id()));
        std::fs::create_dir_all(map.join("tiles-7").join("14").join("8192")).unwrap();
        std::fs::write(map.join("map.json"), r#"{"scale":19,"tiles":"tiles-7"}"#).unwrap();
        std::fs::write(map.join("tiles-7").join("14").join("8192").join("8192.pbf"), tile_bytes()).unwrap();
        let mut tiles = Tiles::of_map(&map).unwrap();
        let view = |x: f32| Bounds { from: [x - 100.0, -100.0], to: [x + 100.0, 100.0] };
        assert!(!tiles.read(view(0.0), 2) && !tiles.read(view(0.0), 1) && tiles.read(view(0.0), 1));
        assert_eq!(tiles.shown().map(|tile| tile.roads.len()).sum::<usize>(), 1);
        // The other three aren't there: the sea.
        assert_eq!(tiles.shown().filter(|tile| tile.shapes.first().is_some_and(|s| s.ground == Ground::Sea)).count(), 3);
        for step in 1..20 {
            tiles.read(view(step as f32 * SIDE), 9);
        }
        assert!(tiles.kept.len() <= KEPT && !tiles.kept.contains_key(&(8192, 8192)));
        let _ = std::fs::remove_dir_all(&map);
        assert!(Tiles::of_map(&map).is_none());
    }
}
