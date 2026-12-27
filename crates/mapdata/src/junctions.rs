//! The ways a GPS route takes through junctions. The game's route is a chain of map nodes; between two
//! that are ends of the same prefab (a junction, a roundabout, a lane-closing stretch), the way is the
//! prefab's own lanes (its navigation curves, [`Prefab::path`]): round a roundabout the way traffic goes,
//! through a junction along its turning lane. Only the sectors the route crosses are read, so a new route
//! is resolved in a moment.
//!
//! Each junction where the route has a choice also gets its turn ([`Maneuver`]), in the terms the game's
//! own voice navigation uses: turn, keep or exit left or right, U-turn, a roundabout's exit.
//!
//! The game's route runs on its roads' lines, which on a road drawn as two carriageways (a motorway) is its
//! central reservation: each node gets how far to move it across, onto the side it drives ([`on_the_road`]),
//! and the ways through junctions end there.

use std::cmp::Ordering;
use std::collections::BTreeSet;
use crate::fast::HashMap;
use std::path::Path;

use crate::files::{FileError, GameFiles};
use crate::geometry::{self, Point, PrefabPlacement, distance};
use crate::lanes::{self, Carriageways};
use crate::prefab::Prefab;
use crate::sector::ItemData;
use crate::surface::{
    self,
    roads::{self, Looks, Section},
};
use crate::world::{self, Definitions, MapError, Prefabs};

/// A map node of a route: its uid and where it is.
#[derive(Clone, Copy, Debug)]
pub struct RouteNode {
    pub uid: u64,
    pub position: Point,
}

/// A way the route turns at a junction.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Turn {
    SlightLeft,
    Left,
    SharpLeft,
    SlightRight,
    Right,
    SharpRight,
    UTurn,
    /// Where the road forks: the side of it to keep to.
    KeepLeft,
    KeepRight,
    /// Off a bigger road, onto a lesser one leaving it (a motorway's exit).
    ExitLeft,
    ExitRight,
    /// Round a roundabout, out at its `n`th exit (counted from the way in, the way traffic goes).
    Roundabout(u8),
}

impl Turn {
    /// Its name, as the page knows it (`"keep-left"`, `"roundabout"`…).
    pub fn name(self) -> &'static str {
        match self {
            Self::SlightLeft => "slight-left",
            Self::Left => "left",
            Self::SharpLeft => "sharp-left",
            Self::SlightRight => "slight-right",
            Self::Right => "right",
            Self::SharpRight => "sharp-right",
            Self::UTurn => "u-turn",
            Self::KeepLeft => "keep-left",
            Self::KeepRight => "keep-right",
            Self::ExitLeft => "exit-left",
            Self::ExitRight => "exit-right",
            Self::Roundabout(_) => "roundabout",
        }
    }
}

/// The route's turn at a junction: which, and how far it turns (degrees from the way in to the way out,
/// right positive: for drawing a roundabout's exit where it is).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Maneuver {
    pub turn: Turn,
    pub angle: f32,
}

/// The way the route takes through one junction: from the node at index `span` of the route to the next,
/// its points (metres, x z, starting and ending right on the two nodes), and its turn there if it has a
/// choice.
#[derive(Clone, Debug, PartialEq)]
pub struct Junction {
    pub span: usize,
    pub path: Vec<Point>,
    pub maneuver: Option<Maneuver>,
}

/// What the route takes from the game's files: the way through each junction it crosses, and where it runs
/// across its roads.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Ways {
    pub junctions: Vec<Junction>,
    /// For each node of the route on a road (its index), how far to the right of the way the route goes the
    /// route runs there, metres (only those off the road's line).
    pub shifts: Vec<(usize, f32)>,
    /// The way of each node's roads, either way along them: what a route planned here has no word of, and the game's
    /// route has.
    pub forward: Vec<Point>,
}

/// The game's files (with the map mods the player plays), the map they're read for, and the definitions the
/// junctions need, read once.
pub struct Junctions {
    files: GameFiles,
    map: String,
    definitions: Definitions,
    looks: Looks,
}

impl Junctions {
    /// Opens the game installed in `dir` (the folder with `base.scs`), for its base map `map` (`europe`, `usa`).
    pub fn open(dir: &Path, map: &str) -> Result<Self, FileError> {
        Self::new(GameFiles::open(dir)?, map)
    }

    /// The map `map` (`europe`, or a standalone map mod's) as `files` have it: the game with the map mods the
    /// player plays mounted over it, as the map the cab shows was built from, so their junctions are found.
    pub fn new(files: GameFiles, map: &str) -> Result<Self, FileError> {
        let definitions = world::load_definitions(&files)?;
        let looks = surface::road_looks(&files);
        Ok(Self { files, map: map.to_owned(), definitions, looks })
    }

    /// The way through each prefab the route `nodes` crosses (each pair of consecutive nodes that are ends
    /// of one prefab), and its turn there; and where the route runs across its roads.
    pub fn junctions(&self, nodes: &[RouteNode]) -> Result<Ways, MapError> {
        // Every sector a node is in, and those around it (a prefab and its nodes may lie in different ones).
        let sectors: BTreeSet<(i32, i32)> = nodes
            .iter()
            .flat_map(|node| {
                let (x, z) = world::sector_of(node.position);
                (x - 1..=x + 1).flat_map(move |x| (z - 1..=z + 1).map(move |z| (x, z)))
            })
            .collect();
        let map = world::load_sectors(&self.files, &self.map, &sectors)?;
        let mut prefabs_at: HashMap<u64, Vec<usize>> = HashMap::default();
        for (index, item) in map.items.iter().enumerate() {
            if let ItemData::Prefab { nodes, .. } = &item.data {
                for &uid in nodes {
                    prefabs_at.entry(uid).or_default().push(index);
                }
            }
        }
        let mut prefabs = Prefabs::new(&self.files, &self.definitions);
        let shifted = shifted_nodes(&map, &self.definitions, &self.looks, &mut prefabs, &prefabs_at, nodes);
        let mut junctions = Vec::new();
        // The junctions whose way is its lanes, never the road's line, and where along the way (a share of its length,
        // first and last) the line is exactly on them: where it passes a barrier (a toll booth, a border gate: the one it
        // drives through), there; where trucks are kept to lanes of their own with no barrier on them, the middle.
        let mut on_lanes: HashMap<usize, [f32; 2]> = HashMap::default();
        for (span, pair) in nodes.windows(2).enumerate() {
            let (from, to) = (pair[0], pair[1]);
            let Some(items) = prefabs_at.get(&from.uid) else { continue };
            for &index in items {
                let ItemData::Prefab { model, nodes: ends, origin, .. } = &map.items[index].data else { continue };
                let (Some(a), Some(b)) =
                    (ends.iter().position(|&uid| uid == from.uid), ends.iter().position(|&uid| uid == to.uid))
                else {
                    continue;
                };
                let Some(prefab) = prefabs.get(*model) else { continue };
                let count = prefab.nodes.len();
                let (Some(first), Some(origin_node)) =
                    (ends.first().and_then(|uid| map.nodes.get(uid)), prefab.nodes.get(*origin as usize))
                else {
                    continue;
                };
                let own = |world: usize| geometry::prefab_own_node(world, *origin as usize, count);
                let Some(path) = prefab.path(own(a), own(b)) else { continue };
                let placement = PrefabPlacement::new(origin_node, first);
                let placed: Vec<Point> = path.iter().map(|&p| placement.place(p)).collect();
                let barriers = prefab
                    .lanes(own(a), own(b))
                    .and_then(|(chain, _)| barriers_along(prefab, &chain, &path, &self.definitions.barriers));
                if let Some(along) = barriers {
                    on_lanes.insert(span, along);
                } else if prefab.trucks_kept_apart(own(a), own(b)) {
                    on_lanes.insert(span, [0.5, 0.5]);
                }
                junctions.push(Junction { span, path: placed, maneuver: maneuver(prefab, own(a), own(b)) });
                break;
            }
        }
        // Each way through a junction ends where the route runs on the roads there; between two junctions,
        // on the way in's end (the lanes of the one meet the other's).
        let ends: HashMap<usize, Point> =
            junctions.iter().map(|junction| (junction.span + 1, junction.path[junction.path.len() - 1])).collect();
        let starts: HashMap<usize, Point> =
            junctions.iter().map(|junction| (junction.span, junction.path[0])).collect();
        let at = |node: usize| {
            shifted[node]
                .map(|(point, _, _)| point)
                .or_else(|| ends.get(&node).copied())
                .or_else(|| starts.get(&node).copied())
                .unwrap_or(nodes[node].position)
        };
        for junction in &mut junctions {
            let (start, end) = (shifted[junction.span], shifted[junction.span + 1]);
            // Through a toll plaza or a border, turning or not: on its lanes at the booth or gate it drives through
            // (owner 2026-11-11: the game's route went to a gate on the right, ours straight through between the booths,
            // at Edirne, then south of Innsbruck, where no booth is the trucks' own: the barrier on the way tells it).
            if let Some(&along) = on_lanes.get(&junction.span) {
                junction.path = onto_ends_from_lanes(&junction.path, at(junction.span), at(junction.span + 1), along);
                continue;
            }
            junction.path = match (junction.maneuver, start, end) {
                // Straight on (no turn to make: on along a motorway past its exit, through a lane closing),
                // between roads: on along them, as the road would run, not along whichever lane the
                // junction's way takes (a lane leaning towards the exit and back).
                (None, Some((from, _, leaving)), Some((to, _, arriving))) => hermite(from, leaving, to, arriving),
                _ => onto_ends(&junction.path, at(junction.span), at(junction.span + 1)),
            };
        }
        let shifts = shifted
            .iter()
            .enumerate()
            .filter_map(|(node, shifted)| {
                shifted.filter(|&(_, shift, _)| shift != 0.0).map(|(_, shift, _)| (node, shift))
            })
            .collect();
        let forward =
            nodes.iter().map(|node| map.nodes.get(&node.uid).map_or([1.0, 0.0], geometry::node_forward)).collect();
        Ok(Ways { junctions, shifts, forward })
    }
}

/// Less than this between a road's two surfaces is them meeting, metres: one asphalt (the gaps the game's looks have are none
/// or from 0.3 m).
const ONE_ASPHALT: f64 = 0.05;

/// A road a route is on: its surface, its two directions' lanes ([`lanes::directions_of`]), and whether the route goes along
/// it.
#[derive(Clone, Copy)]
struct OnRoad<'a> {
    section: &'a Section,
    ways: Option<Carriageways>,
    along: bool,
}

/// How far out of a road's line the middles of its two `ways` lie, its right's and its left's; `None` for a road one way. On
/// two surfaces with a gap between (separate asphalt), each one's middle, not the lanes leading on, which lean left past an
/// exit, where trucks never drive (owner 2026-10-31). On one surface, each way's lanes: a truck drives on its side of the
/// road, not down its middle (owner 2026-11-01), and a route down its middle jogs to them at every junction.
fn ways_apart(section: &Section, ways: Option<Carriageways>) -> Option<[f32; 2]> {
    let ways = ways?;
    let gap = section.inner.filter(|inner| inner[0] + inner[1] >= ONE_ASPHALT);
    Some(gap.map_or([ways.right, -ways.left], |inner| {
        [((inner[0] + section.outer[0]) / 2.0) as f32, ((inner[1] + section.outer[1]) / 2.0) as f32]
    }))
}

/// How far right of the way it goes a route on a road runs: on its own way ([`ways_apart`]), and on a road one way, on the
/// middle of its surface as the map draws it. Going `along` the road or against it; `keeps_right`: the side traffic keeps
/// to, which says which of its two ways it drives.
fn on_the_road(section: &Section, ways: Option<Carriageways>, along: bool, keeps_right: bool) -> f32 {
    match (ways_apart(section, ways), keeps_right, along) {
        (Some([right, _]), true, true) => right,
        (Some([_, left]), true, false) => left,
        (Some([_, left]), false, true) => -left,
        (Some([right, _]), false, false) => -right,
        (None, ..) => {
            let middle = ((section.outer[0] - section.outer[1]) / 2.0) as f32;
            if along { middle } else { -middle }
        }
    }
}

/// Where the route runs at each of its nodes, how far that is to the right of the way it goes, and that
/// way: on a road, as [`on_the_road`] says; at a node with no road (between two junctions), as on a
/// road: on the lanes it drives, taken from the junctions' own lanes: those both leading on where it goes,
/// into the junction ahead, and having come from where it came, out of the junction behind; or those of
/// either, if they have none in common; with none driven, the middle of the road's. `None` where nothing says.
fn shifted_nodes(
    map: &world::Map,
    definitions: &Definitions,
    looks: &Looks,
    prefabs: &mut Prefabs,
    prefabs_at: &HashMap<u64, Vec<usize>>,
    nodes: &[RouteNode],
) -> Vec<Option<(Point, f32, Point)>> {
    // The lanes a way through a junction drives at its end `at` (a node of the route), to or from the
    // route's node `other`, in the world; and the road's lanes there if it's one road both ways (traffic
    // each way, no central reservation between: lanes::carriageways_at).
    let mut driven = |at: usize, other: usize, entering: bool| -> (Vec<Point>, Vec<Point>) {
        let (Some(here), Some(there)) = (nodes.get(at).map(|n| n.uid), nodes.get(other).map(|n| n.uid)) else {
            return Default::default();
        };
        let Some(items) = prefabs_at.get(&here) else { return Default::default() };
        items
            .iter()
            .find_map(|&index| {
                let ItemData::Prefab { model, nodes: ends, origin, .. } = &map.items[index].data else { return None };
                let (a, b) = (ends.iter().position(|&uid| uid == here)?, ends.iter().position(|&uid| uid == there)?);
                let prefab = prefabs.get(*model)?;
                let first = ends.first().and_then(|uid| map.nodes.get(uid))?;
                let placement = PrefabPlacement::new(prefab.nodes.get(*origin as usize)?, first);
                let own = |world: usize| geometry::prefab_own_node(world, *origin as usize, prefab.nodes.len());
                let lanes = lanes::lanes_driven(prefab, own(a), own(b), entering);
                let end = &prefab.nodes[own(a)];
                let both_ways = !end.curves_in.is_empty()
                    && !end.curves_out.is_empty()
                    && lanes::carriageways_at(prefab, own(a)).is_none();
                let road = if both_ways { lanes::lanes_at(prefab, own(a)) } else { Vec::new() };
                let place = |lanes: Vec<Point>| lanes.into_iter().map(|lane| placement.place(lane)).collect();
                Some((place(lanes), place(road)))
            })
            .unwrap_or_default()
    };
    let sections: HashMap<usize, Section> = roads::road_sections(map, definitions, looks).into_iter().collect();
    let roads: HashMap<(u64, u64), usize> = map
        .items
        .iter()
        .enumerate()
        .filter_map(|(index, item)| match &item.data {
            ItemData::Road { start_node, end_node, .. } => Some(((*start_node, *end_node), index)),
            _ => None,
        })
        .collect();
    // The road between two consecutive nodes.
    let road = |from: usize, to: usize| -> Option<OnRoad> {
        let (a, b) = (nodes.get(from)?.uid, nodes.get(to)?.uid);
        let (index, along) =
            roads.get(&(a, b)).map(|&road| (road, true)).or_else(|| roads.get(&(b, a)).map(|&road| (road, false)))?;
        let ItemData::Road { look, .. } = &map.items[index].data else { return None };
        Some(OnRoad { section: sections.get(&index)?, ways: looks.get(*look).and_then(|look| look.ways), along })
    };
    // The way the route goes at a node: the node's (its roads') way, or against it.
    let way_at = |index: usize, along: Option<bool>| -> Option<Point> {
        let forward = geometry::node_forward(map.nodes.get(&nodes[index].uid)?);
        let along = along.unwrap_or_else(|| {
            let before = nodes[index.saturating_sub(1)].position;
            let after = nodes[(index + 1).min(nodes.len() - 1)].position;
            forward[0] * (after[0] - before[0]) + forward[1] * (after[1] - before[1]) >= 0.0
        });
        Some(if along { forward } else { [-forward[0], -forward[1]] })
    };
    // How far right of a node's line, facing the way the route goes there, lanes lie.
    let across = |index: usize, way: Point, lanes: &[Point]| -> Vec<f32> {
        let line = nodes[index].position;
        lanes.iter().map(|lane| lanes::right_of(way, [lane[0] - line[0], lane[1] - line[1]])).collect()
    };
    // Each node's way, its road, the middle of the lanes driven there, and of one road both ways there.
    let found: Vec<_> = (0..nodes.len())
        .map(|index| {
            let on_road = road(index, index + 1).map(|road| (road, index, index + 1)).or_else(|| {
                index.checked_sub(1).and_then(|before| road(before, index).map(|road| (road, before, index)))
            });
            // The stretch the node is on: a road from `first` to `last`, or the node alone.
            let (on, first, last) = match on_road {
                Some((on, first, last)) => (Some(on), first, last),
                None => (None, index, index),
            };
            let along = on.map(|on| on.along);
            let way = way_at(index, along)?;
            let (ahead_way, behind_way) = (way_at(last, along)?, way_at(first, along)?);
            let (ahead, ahead_road) = driven(last, last + 1, true);
            let (behind, behind_road) =
                first.checked_sub(1).map_or_else(Default::default, |before| driven(first, before, false));
            let (ahead, behind) = (across(last, ahead_way, &ahead), across(first, behind_way, &behind));
            let road_both_ways = [across(last, ahead_way, &ahead_road), across(first, behind_way, &behind_road)];
            let both: Vec<f32> =
                ahead.iter().copied().filter(|a| behind.iter().any(|b| (a - b).abs() < SAME_LANE)).collect();
            let middle = |lanes: &[f32]| (!lanes.is_empty()).then(|| lanes.iter().sum::<f32>() / lanes.len() as f32);
            let driven = middle(&both).or_else(|| middle(&ahead)).or_else(|| middle(&behind));
            Some((way, on, driven, road_both_ways.iter().find_map(|lanes| middle(lanes))))
        })
        .collect();
    // The side traffic keeps to at each node of a road whose ways run apart, by the side the lanes driven lie on (the UK's
    // and Ireland's roads are the same looks); where no junction near says, as at the nearest node that does.
    let says: Vec<Option<bool>> = found
        .iter()
        .map(|node| {
            let (_, on, lanes, _) = node.as_ref()?;
            on.filter(|on| ways_apart(on.section, on.ways).is_some())?;
            lanes.map(|lanes| lanes >= 0.0)
        })
        .collect();
    let keeps_right = |index: usize| {
        let (back, on) = (says[..=index].iter().rev().flatten().next(), says[index..].iter().flatten().next());
        back.or(on).copied().unwrap_or(true)
    };
    let shifts: Vec<Option<f32>> = found
        .iter()
        .enumerate()
        .map(|(index, node)| {
            let (_, on, lanes, both_ways) = node.as_ref()?;
            match on {
                Some(on) => Some(on_the_road(on.section, on.ways, on.along, keeps_right(index))),
                None => lanes.or(*both_ways),
            }
        })
        .collect();
    // How far off its lanes a route runs on a road, where a junction's lanes meet them.
    let off_lanes: Vec<Option<f32>> = found
        .iter()
        .zip(&shifts)
        .map(|(node, shift)| {
            let (_, on, lanes, _) = node.as_ref()?;
            on.as_ref()?;
            Some((*shift)? - (*lanes)?)
        })
        .collect();
    // A node between two junctions, on a carriageway: as far off the lanes as the roads either side of the junctions run,
    // going over from one to the other along the way, so the line doesn't step across in a short piece (ProMods joins its
    // roads by 6.6 m pieces).
    let between_junctions = |node: usize| matches!(found[node], Some((_, None, _, None)));
    let off_between = |index: usize| -> f32 {
        let before = (0..index).rev().find(|&node| !between_junctions(node));
        let after = (index + 1..nodes.len()).find(|&node| !between_junctions(node));
        let off = |node: Option<usize>| node.and_then(|node| off_lanes[node]).unwrap_or(0.0);
        let along = |from: usize, to: usize| {
            (from..to).map(|node| distance(nodes[node].position, nodes[node + 1].position)).sum::<f32>()
        };
        let (first, last) = (before.unwrap_or(0), after.unwrap_or(nodes.len() - 1));
        off(before) + (off(after) - off(before)) * along(first, index) / along(first, last).max(1e-3)
    };
    found
        .iter()
        .enumerate()
        .map(|(index, node)| {
            let (way, ..) = node.as_ref()?;
            let shift = shifts[index]? + if between_junctions(index) { off_between(index) } else { 0.0 };
            let at = nodes[index].position;
            Some(([at[0] - way[1] * shift, at[1] + way[0] * shift], shift, *way))
        })
        .collect()
}

/// Lanes this close across their road (metres) at its two ends are the same lane (a lane is 4.5 m).
const SAME_LANE: f32 = 1.0;

/// The game's road curve from `from` (leaving along `leaving`) to `to` (arriving along `arriving`): a cubic
/// Hermite curve with tangents as long as the distance between them (geometry::road_curve), a point about
/// every 8 m.
fn hermite(from: Point, leaving: Point, to: Point, arriving: Point) -> Vec<Point> {
    let length = distance(from, to);
    let segments = (length / 8.0).ceil().clamp(1.0, 64.0) as usize;
    (0..=segments).map(|i| geometry::hermite(from, leaving, to, arriving, length, i as f32 / segments as f32)).collect()
}

/// Below this (degrees, either way), a way out of a junction goes on straight.
const STRAIGHT: f32 = 20.0;
/// A fork: the way the route doesn't take goes on within this of straight, and the route's within
/// `FORK_TAKEN` (a slip road leaves its motorway at an angle).
const FORK_OTHER: f32 = 25.0;
const FORK_TAKEN: f32 = 50.0;
const SLIGHT: f32 = 45.0;
const TURN: f32 = 135.0;
const SHARP: f32 = 165.0;

/// The route's turn through `prefab`, in at its node `from` and out at `to`; `None` where there's nothing
/// to do: no choice there (a bend, a lane closing, a one-way piece: only the one way on from where it
/// comes in), or the road simply goes on (straight through a crossing, on along a motorway past an exit).
///
/// - Round a roundabout, where the way taken goes on its ring ([`round`]): out at the exit it reaches in turn. A way past
///   one (the motorway under it) is as any other.
/// - Through a junction large enough to have several places to choose at ([`LARGE`]), by the first of them where there's
///   something to do ([`along_the_way`]).
/// - Otherwise by how far the way out turns from the way in. Where another way goes on straight too, it's
///   a fork: an exit where the way taken has fewer lanes than the one going on (a motorway's slip road),
///   nothing where it has more (the motorway, past its exit), else kept to on its side (the side of its
///   end across the way in). Otherwise a slight, plain or sharp turn, or back the way it came; straight on
///   is nothing to do.
pub fn maneuver(prefab: &Prefab, from: usize, to: usize) -> Option<Maneuver> {
    let (chain, taken) = prefab.lanes(from, to)?;
    let ways: Vec<(usize, Vec<usize>)> = (0..prefab.nodes.len())
        .filter(|&end| end != from && end != to)
        .filter_map(|end| prefab.lanes(from, end).map(|(chain, _)| (end, chain)))
        .collect();
    if ways.is_empty() {
        return None;
    }
    // A prefab node's direction points into the prefab: the way in at the node the route comes in at, and
    // back against the way out at the others.
    let way_in = prefab.nodes[from].direction;
    let turn_to = |end: usize| signed_angle(way_in, prefab.nodes[end].direction.map(|d| -d));
    let angle = turn_to(to);
    if let Some(round) = round(prefab, &chain) {
        // The exits passed before it: each other way out that leaves the ring sooner (two parting after the ring are one).
        let mut before: Vec<f32> = ways
            .iter()
            .filter_map(|(_, way)| self::round(prefab, way))
            .map(|other| other.leaves)
            .filter(|&leaves| leaves < round.leaves - SAME_EXIT)
            .collect();
        before.sort_by(f32::total_cmp);
        before.dedup_by(|a, b| (*a - *b).abs() < SAME_EXIT);
        // Long roads to and from it bend on their way: where the exit is, is seen from the ring then.
        let angle = if round.enters.max(taken - round.leaves) > LARGE / 2.0 { round.angle } else { angle };
        return Some(Maneuver { turn: Turn::Roundabout((before.len() + 1).min(u8::MAX as usize) as u8), angle });
    }
    if taken > LARGE {
        let others: Vec<usize> = ways.iter().map(|&(end, _)| end).collect();
        return along_the_way(prefab, from, to, &others);
    }
    let other = ways
        .iter()
        .map(|&(end, _)| (end, turn_to(end)))
        .filter(|&(_, other)| other.abs() < FORK_OTHER)
        .min_by(|a, b| a.1.abs().total_cmp(&b.1.abs()));
    let turn = match (angle.abs(), other) {
        (taken_angle, Some((other, _))) if taken_angle < FORK_TAKEN => {
            // Which side of the other way the route's end lies, across the way in.
            let ends = (prefab.nodes[to].position, prefab.nodes[other].position);
            let across = (ends.0[0] - ends.1[0]) * -way_in[1] + (ends.0[1] - ends.1[1]) * way_in[0];
            let right = if across.abs() > 0.5 { across > 0.0 } else { angle > turn_to(other) };
            let lanes = |end: usize| prefab.nodes[end].curves_out.len();
            match (lanes(to).cmp(&lanes(other)), right) {
                (Ordering::Less, true) => Turn::ExitRight,
                (Ordering::Less, false) => Turn::ExitLeft,
                (Ordering::Greater, _) => return None,
                (Ordering::Equal, true) => Turn::KeepRight,
                (Ordering::Equal, false) => Turn::KeepLeft,
            }
        }
        (a, _) if a < STRAIGHT => return None,
        (a, _) if a < SLIGHT => {
            if angle > 0.0 {
                Turn::SlightRight
            } else {
                Turn::SlightLeft
            }
        }
        (a, _) if a < TURN => {
            if angle > 0.0 {
                Turn::Right
            } else {
                Turn::Left
            }
        }
        (a, _) if a < SHARP => {
            if angle > 0.0 {
                Turn::SharpRight
            } else {
                Turn::SharpLeft
            }
        }
        _ => Turn::UTurn,
    };
    Some(Maneuver { turn, angle })
}

/// A way through a junction longer than this (metres) may pass several places to choose at: the way in and the way out don't
/// tell what to do there. (A motorway's exit through a loop leaves to the right and comes out heading left.)
const LARGE: f32 = 120.0;
/// Two ways out of a roundabout leaving its ring this near each other (metres along it) are one exit.
const SAME_EXIT: f32 = 6.0;

/// A way round a roundabout: how far along the way it comes on the ring and leaves it, and how far round it goes (degrees
/// from straight on, right positive), from the ring's middle.
struct Round {
    enters: f32,
    leaves: f32,
    angle: f32,
}

/// The roundabout `chain` (lanes one after another) goes round, the first on it; `None` where it's on none.
fn round(prefab: &Prefab, chain: &[usize]) -> Option<Round> {
    let (first, points) = chain.iter().enumerate().find_map(|(at, &curve)| Some((at, prefab.ring(curve)?)))?;
    // On the ring for as long as its lanes are: a ring's lanes all lead back to themselves.
    let on = chain[first..].iter().take_while(|&&curve| prefab.ring(curve).is_some()).count();
    let last = first + on - 1;
    let length = |curves: &[usize]| curves.iter().map(|&curve| prefab.curves[curve].length).sum::<f32>();
    let middle = points.iter().fold([0.0, 0.0], |sum, p| [sum[0] + p[0], sum[1] + p[1]]);
    let middle = [middle[0] / points.len() as f32, middle[1] / points.len() as f32];
    let (inward, outward) = (prefab.curves[chain[first]].start, prefab.curves[chain[last]].end);
    let angle = signed_angle(
        [middle[0] - inward[0], middle[1] - inward[1]],
        [outward[0] - middle[0], outward[1] - middle[1]],
    );
    Some(Round { enters: length(&chain[..first]), leaves: length(&chain[..=last]), angle })
}

/// How far beside each other (metres) two ways are still one road: its lanes.
const TOGETHER: f32 = 10.0;
/// From where to where a way's turn at a place is measured, metres before and after it.
const BEFORE: f32 = 15.0;
const AFTER: f32 = 45.0;

/// What there is to do on the way from `from` to `to` through a large junction, its other ways out being at `others`:
/// where each of those parts from it, which of the two goes on and which leaves, and to which side. The first place with
/// something to do; `None` where the way taken simply goes on past them all.
fn along_the_way(prefab: &Prefab, from: usize, to: usize, others: &[usize]) -> Option<Maneuver> {
    let taken = prefab.path(from, to)?;
    let mut found: Option<(f32, Maneuver)> = None;
    for &end in others {
        let Some(other) = prefab.path(from, end) else { continue };
        // As far as the two run side by side.
        let Some(parts) = (0..taken.len()).find(|&at| nearest(&other, taken[at]).0 > TOGETHER) else { continue };
        let along: f32 = taken[..=parts].windows(2).map(|pair| distance(pair[0], pair[1])).sum();
        let beside = nearest(&other, taken[parts]).1;
        // By the time they're that far apart, they've parted for a while.
        let way_in = heading(&taken, along - TOGETHER * 3.0 - BEFORE);
        let turned = |path: &[Point], at: f32| signed_angle(way_in, heading(path, at + AFTER));
        let (angle, on) = (turned(&taken, along), turned(&other, beside));
        if angle.abs() < STRAIGHT && angle.abs() + 5.0 < on.abs() {
            continue;
        }
        let lanes = |end: usize| prefab.nodes[end].curves_out.len();
        let right = angle > on;
        let turn = if angle.abs() < FORK_TAKEN && on.abs() < FORK_OTHER {
            match (lanes(to).cmp(&lanes(end)), on.abs() + 5.0 < angle.abs()) {
                (Ordering::Greater, _) => continue,
                (Ordering::Less, _) | (Ordering::Equal, true) => {
                    if right { Turn::ExitRight } else { Turn::ExitLeft }
                }
                (Ordering::Equal, false) => {
                    if right { Turn::KeepRight } else { Turn::KeepLeft }
                }
            }
        } else {
            match (angle.abs(), angle > 0.0) {
                (a, _) if a < STRAIGHT => continue,
                (a, true) if a < SLIGHT => Turn::SlightRight,
                (a, false) if a < SLIGHT => Turn::SlightLeft,
                (a, true) if a < TURN => Turn::Right,
                (a, false) if a < TURN => Turn::Left,
                (a, true) if a < SHARP => Turn::SharpRight,
                (a, false) if a < SHARP => Turn::SharpLeft,
                _ => Turn::UTurn,
            }
        };
        if found.as_ref().is_none_or(|(first, _)| along < *first) {
            found = Some((along, Maneuver { turn, angle }));
        }
    }
    found.map(|(_, maneuver)| maneuver)
}

/// How far `at` is from the line `path`, and how far along it the place nearest it is.
fn nearest(path: &[Point], at: Point) -> (f32, f32) {
    let (mut best, mut along) = ((f32::MAX, 0.0), 0.0);
    for pair in path.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        let length = distance(a, b);
        let share = if length > 0.0 {
            (((at[0] - a[0]) * (b[0] - a[0]) + (at[1] - a[1]) * (b[1] - a[1])) / (length * length)).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let away = distance(at, [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share]);
        if away < best.0 {
            best = (away, along + length * share);
        }
        along += length;
    }
    best
}

/// The way `path` runs `along` metres from its start (at its first or last stretch, before or past it).
fn heading(path: &[Point], along: f32) -> Point {
    let (mut gone, mut way) = (0.0, [0.0, -1.0]);
    for pair in path.windows(2) {
        let length = distance(pair[0], pair[1]);
        if length <= 0.01 {
            continue;
        }
        way = [(pair[1][0] - pair[0][0]) / length, (pair[1][1] - pair[0][1]) / length];
        gone += length;
        if gone > along {
            break;
        }
    }
    way
}

/// The turn from the way `from` to the way `to` (unit directions on the ground, x east and z south),
/// degrees, right positive.
fn signed_angle(from: Point, to: Point) -> f32 {
    let cross = from[0] * to[1] - from[1] * to[0];
    let dot = from[0] * to[0] + from[1] * to[1];
    cross.atan2(dot).to_degrees()
}

/// `path` moved to start at `start` and end at `end`: shifted by the gap at each end, easing from the
/// one to the other along it. A prefab's lanes start beside its nodes (in their lane), and the route
/// runs on along the roads' middles.
fn onto_ends(path: &[Point], start: Point, end: Point) -> Vec<Point> {
    let (Some(&first), Some(&last)) = (path.first(), path.last()) else { return Vec::new() };
    let (from, to) = ([start[0] - first[0], start[1] - first[1]], [end[0] - last[0], end[1] - last[1]]);
    let mut along = vec![0.0];
    for pair in path.windows(2) {
        along.push(along.last().unwrap() + distance(pair[0], pair[1]));
    }
    let total = along.last().copied().unwrap_or(0.0).max(f32::EPSILON);
    path.iter()
        .zip(&along)
        .map(|(p, &at)| {
            let t = at / total;
            [p[0] + from[0] + (to[0] - from[0]) * t, p[1] + from[1] + (to[1] - from[1]) * t]
        })
        .collect()
}

/// `path` moved to start at `start` and end at `end` as [`onto_ends`], each end's gap easing out on the way to
/// `on[0]` of its length and in from `on[1]` (shares of it, 0 to 1): on its own lanes from the one to the other (a toll
/// booth or a border gate it drives through, a toll plaza's truck lanes in its middle).
fn onto_ends_from_lanes(path: &[Point], start: Point, end: Point, on: [f32; 2]) -> Vec<Point> {
    let (Some(&first), Some(&last)) = (path.first(), path.last()) else { return Vec::new() };
    let (from, to) = ([start[0] - first[0], start[1] - first[1]], [end[0] - last[0], end[1] - last[1]]);
    let shares = shares_along(path);
    let [on_from, on_to] = [on[0].clamp(0.0, 1.0), on[1].clamp(0.0, 1.0)];
    path.iter()
        .zip(&shares)
        .map(|(p, &t)| {
            let a = if t < on_from { 1.0 - t / on_from } else { 0.0 };
            let b = if t > on_to { (t - on_to) / (1.0 - on_to) } else { 0.0 };
            [p[0] + from[0] * a + to[0] * b, p[1] + from[1] * a + to[1] * b]
        })
        .collect()
}

/// How far along `path` each of its points is, as a share of its length (0 at the first, 1 at the last).
fn shares_along(path: &[Point]) -> Vec<f32> {
    let mut along = vec![0.0];
    for pair in path.windows(2) {
        along.push(along.last().unwrap() + distance(pair[0], pair[1]));
    }
    let total = along.last().copied().unwrap_or(0.0).max(f32::EPSILON);
    along.iter().map(|at| at / total).collect()
}

/// Where along the way of `chain` (its points `path`, in the prefab's own space) it passes barriers ([`Prefab::
/// passes_barrier`]), first and last, as shares of its length: each barrier's lane at its middle, at the point of the
/// way nearest it. `None` where it passes none.
fn barriers_along(
    prefab: &Prefab,
    chain: &[usize],
    path: &[Point],
    barriers: &crate::fast::HashSet<u64>,
) -> Option<[f32; 2]> {
    let shares = shares_along(path);
    let mut found: Option<[f32; 2]> = None;
    for curve in chain.iter().filter_map(|&curve| prefab.curves.get(curve)) {
        if !curve.semaphore.is_some_and(|profile| barriers.contains(&profile)) {
            continue;
        }
        let middle = curve.points(2)[1].0;
        let nearest =
            (0..path.len()).min_by(|&a, &b| distance(path[a], middle).total_cmp(&distance(path[b], middle)))?;
        let share = shares[nearest];
        found = Some(found.map_or([share, share], |[first, last]| [first.min(share), last.max(share)]));
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prefab::{NavCurve, PrefabNode};

    fn section(outer: [f64; 2], inner: Option<[f64; 2]>) -> Section {
        Section { outer, inner, strips: Vec::new(), ground_from: outer }
    }

    /// Lanes lying apart, each way's middle this far out.
    fn apart(out: f32) -> Option<Carriageways> {
        Some(Carriageways { left: -out, left_lanes: 2, right: out, right_lanes: 2 })
    }

    #[test]
    fn a_route_runs_on_the_middle_of_the_surface_of_its_own_carriageway() {
        // Two lanes and a shoulder each way, 4.25 m out from the road's line to 17.25 m.
        let motorway = section([17.25, 17.25], Some([4.25, 4.25]));
        assert_eq!(on_the_road(&motorway, apart(6.5), true, true), 10.75);
        assert_eq!(on_the_road(&motorway, apart(6.5), false, true), 10.75);
        // Keeping left, as in the UK: left of the way it goes.
        assert_eq!(on_the_road(&motorway, apart(6.5), true, false), -10.75);
        assert_eq!(on_the_road(&motorway, apart(6.5), false, false), -10.75);
        // Wider on one side: each way on its own.
        let uneven = section([14.0, 18.0], Some([4.0, 4.0]));
        assert_eq!(
            (on_the_road(&uneven, apart(6.5), true, true), on_the_road(&uneven, apart(6.5), false, true)),
            (9.0, 11.0)
        );
        // Lanes 4 m apart, surfaces 2 m (ATS's `us_tmpl14`, 3+3: read as one road the route ran down the gap).
        assert_eq!(on_the_road(&section([19.0, 19.0], Some([1.0, 1.0])), apart(8.75), true, true), 10.0);
    }

    #[test]
    fn on_one_surface_a_route_runs_on_its_lanes_if_they_lie_apart() {
        // A 2-1-2 road: 6.75 m out each way, the turning lane between them paved.
        let road = section([12.45, 12.45], None);
        assert_eq!(
            (on_the_road(&road, apart(6.75), true, true), on_the_road(&road, apart(6.75), false, true)),
            (6.75, 6.75)
        );
        assert_eq!(
            (on_the_road(&road, apart(6.75), true, false), on_the_road(&road, apart(6.75), false, false)),
            (-6.75, -6.75)
        );
    }

    #[test]
    fn on_a_road_both_ways_a_route_runs_on_its_own_side() {
        // One lane each way, nothing between them.
        let road = section([3.75, 3.75], None);
        assert_eq!(
            (on_the_road(&road, apart(2.25), true, true), on_the_road(&road, apart(2.25), false, true)),
            (2.25, 2.25)
        );
        assert_eq!(on_the_road(&road, apart(2.25), true, false), -2.25);
        // Two surfaces meeting, a painted middle.
        assert_eq!(on_the_road(&section([9.5, 9.5], Some([0.0, 0.0])), apart(4.75), true, true), 4.75);
        // Finland's `balt23`, two lanes each way, a 2 m reservation: on the surface of its own side, not on the reservation.
        let split = section([11.0, 11.0], Some([1.0, 1.0]));
        assert_eq!(
            (on_the_road(&split, apart(5.5), true, true), on_the_road(&split, apart(5.5), false, true)),
            (6.0, 6.0)
        );
    }

    #[test]
    fn on_a_road_one_way_a_route_runs_on_its_middle() {
        assert_eq!(on_the_road(&section([9.0, 9.0], None), None, true, true), 0.0);
        // A road whose surface lies off its line, seen from either way along it.
        let aside = section([0.0, 4.5], None);
        assert_eq!((on_the_road(&aside, None, true, true), on_the_road(&aside, None, false, true)), (-2.25, 2.25));
    }

    #[test]
    fn straight_on_runs_along_the_road_between_the_carriageway_ends() {
        // Heading east on the carriageway 6.5 m right of a motorway's line: on it the whole way.
        let curve = hermite([0.0, 6.5], [1.0, 0.0], [100.0, 6.5], [1.0, 0.0]);
        assert_eq!((curve[0], curve[curve.len() - 1]), ([0.0, 6.5], [100.0, 6.5]));
        assert!(curve.iter().all(|p| (p[1] - 6.5).abs() < 1e-4));
        assert_eq!(curve.len(), 14);
    }

    /// A prefab from its ends (where, and the way into the prefab there) and its lanes (from, to, and the
    /// lanes they lead on to), each lane straight.
    fn prefab(ends: &[(Point, Point)], lanes: &[(Point, Point, Vec<usize>)]) -> Prefab {
        let near = |a: Point, b: Point| (a[0] - b[0]).hypot(a[1] - b[1]) < 0.1;
        let nodes = ends
            .iter()
            .map(|&(position, direction)| PrefabNode {
                height: 0.0,
                position,
                direction,
                lanes: 0,
                curves_in: (0..lanes.len()).filter(|&i| near(lanes[i].0, position)).collect(),
                curves_out: (0..lanes.len()).filter(|&i| near(lanes[i].1, position)).collect(),
                rise: 0.0,
                terrain_points: Vec::new(),
            })
            .collect();
        let curves = lanes
            .iter()
            .map(|(start, end, next)| {
                let length = (end[0] - start[0]).hypot(end[1] - start[1]);
                let way = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
                NavCurve {
                    heights: [0.0, 0.0],
                    start: *start,
                    end: *end,
                    start_direction: way,
                    end_direction: way,
                    rotations: [[1.0, 0.0, 0.0, 0.0]; 2],
                    length,
                    next: next.clone(),
                    trucks: true,
                    semaphore: None,
                }
            })
            .collect();
        Prefab { nodes, map_points: Vec::new(), spawn_points: Vec::new(), triggers: Vec::new(), curves }
    }

    fn turn(prefab: &Prefab, from: usize, to: usize) -> Option<Turn> {
        maneuver(prefab, from, to).map(|maneuver| maneuver.turn)
    }

    #[test]
    fn turns_at_a_crossing_by_how_far_the_way_out_turns() {
        // In from the south (heading north, -z); out east, north or west. x east, z south.
        let (south, east, north, west) = ([0.0, 20.0], [20.0, 0.0], [0.0, -20.0], [-20.0, 0.0]);
        let crossing = prefab(
            &[(south, [0.0, -1.0]), (east, [-1.0, 0.0]), (north, [0.0, 1.0]), (west, [1.0, 0.0])],
            &[(south, east, vec![]), (south, north, vec![]), (south, west, vec![])],
        );
        assert_eq!(turn(&crossing, 0, 1), Some(Turn::Right));
        assert_eq!(turn(&crossing, 0, 3), Some(Turn::Left));
        // Straight on is nothing to do.
        assert_eq!(turn(&crossing, 0, 2), None);
        // Where there's no other way, there's no turn to make.
        let bend = prefab(&[(south, [0.0, -1.0]), (east, [-1.0, 0.0])], &[(south, east, vec![])]);
        assert_eq!(turn(&bend, 0, 1), None);
    }

    #[test]
    fn a_slip_road_is_an_exit_and_the_motorway_past_it_nothing() {
        // A three-lane motorway heading north: two lanes go on, one leaves to the right.
        let (start, on, off) = ([0.0, 0.0], [-2.0, -40.0], [15.0, -38.0]);
        let exit = prefab(
            &[(start, [0.0, -1.0]), (on, [0.0, 1.0]), (off, [-0.3, 0.95])],
            &[(start, on, vec![]), ([1.0, 0.0], on, vec![]), (start, off, vec![])],
        );
        assert_eq!(turn(&exit, 0, 2), Some(Turn::ExitRight));
        assert_eq!(turn(&exit, 0, 1), None);
        // As many lanes each way: a fork, kept to on its side.
        let fork = prefab(
            &[(start, [0.0, -1.0]), (on, [0.0, 1.0]), (off, [-0.3, 0.95])],
            &[(start, on, vec![]), (start, off, vec![])],
        );
        assert_eq!(turn(&fork, 0, 2), Some(Turn::KeepRight));
        assert_eq!(turn(&fork, 0, 1), Some(Turn::KeepLeft));
    }

    #[test]
    fn a_roundabouts_exits_count_the_way_traffic_goes() {
        // Driving on the right: round anticlockwise as seen from above (x east, z south: south, east, north,
        // west). In from the south; its exits east (1st), north (2nd), west (3rd).
        let ring = [[0.0, 10.0], [10.0, 0.0], [0.0, -10.0], [-10.0, 0.0]];
        let (south, east, north, west) = ([0.0, 30.0], [30.0, 0.0], [0.0, -30.0], [-30.0, 0.0]);
        let roundabout = prefab(
            &[(south, [0.0, -1.0]), (east, [-1.0, 0.0]), (north, [0.0, 1.0]), (west, [1.0, 0.0])],
            &[
                (south, ring[0], vec![1]),
                (ring[0], ring[1], vec![2, 5]),
                (ring[1], ring[2], vec![3, 6]),
                (ring[2], ring[3], vec![4, 7]),
                (ring[3], ring[0], vec![1]),
                (ring[1], east, vec![]),
                (ring[2], north, vec![]),
                (ring[3], west, vec![]),
            ],
        );
        assert!(roundabout.ring(1).is_some() && roundabout.ring(0).is_none());
        assert_eq!(turn(&roundabout, 0, 1), Some(Turn::Roundabout(1)));
        assert_eq!(turn(&roundabout, 0, 2), Some(Turn::Roundabout(2)));
        assert_eq!(turn(&roundabout, 0, 3), Some(Turn::Roundabout(3)));
    }

    /// A motorway heading north under a roundabout: its slip road up to it, the roundabout's exits east and west, and
    /// another slip road from it back onto the motorway's far end.
    fn interchange() -> Prefab {
        let (south, north) = ([0.0, 400.0], [0.0, -400.0]);
        let ring = [[40.0, 25.0], [65.0, 0.0], [40.0, -25.0], [15.0, 0.0]];
        let (east, west) = ([300.0, 0.0], [-300.0, 0.0]);
        prefab(
            &[(south, [0.0, -1.0]), (north, [0.0, 1.0]), (east, [-1.0, 0.0]), (west, [1.0, 0.0])],
            &[
                (south, [0.0, 250.0], vec![2, 3]),            // 0, 1: two lanes in
                ([1.0, 400.0], [1.0, 250.0], vec![2, 3]),
                ([0.0, 250.0], north, vec![]),                // 2: on under it
                ([0.0, 250.0], [38.0, 60.0], vec![4]),        // 3: the slip road
                ([38.0, 60.0], ring[0], vec![5]),
                (ring[0], ring[1], vec![6, 9]),               // 5 to 8: round it
                (ring[1], ring[2], vec![7]),
                (ring[2], ring[3], vec![8, 10]),
                (ring[3], ring[0], vec![5]),
                (ring[1], east, vec![]),                      // 9: out east
                (ring[2], [38.0, -60.0], vec![11, 12]),       // 10: out north, then the motorway or on west
                ([38.0, -60.0], north, vec![]),
                ([38.0, -60.0], west, vec![]),
            ],
        )
    }

    #[test]
    fn the_motorway_under_a_roundabout_is_no_roundabout() {
        let interchange = interchange();
        // Straight on along it: nothing to do, whatever is over it.
        assert_eq!(turn(&interchange, 0, 1), None);
        // Off it and round: the exits in turn, however long the roads from them are.
        assert_eq!(turn(&interchange, 0, 2), Some(Turn::Roundabout(1)));
        assert_eq!(turn(&interchange, 0, 3), Some(Turn::Roundabout(2)));
    }

    #[test]
    fn an_avenue_with_turning_places_is_no_roundabout() {
        // North along one side, back along the other, a way across at either end: its lanes lead round, but it's a street.
        let (south, north, off) = ([10.0, 200.0], [10.0, -200.0], [60.0, -60.0]);
        let avenue = prefab(
            &[(south, [0.0, -1.0]), (north, [0.0, 1.0]), (off, [-1.0, 0.0])],
            &[
                (south, [10.0, 100.0], vec![1]),
                ([10.0, 100.0], [10.0, -100.0], vec![2, 3, 6]),
                ([10.0, -100.0], north, vec![]),
                ([10.0, -100.0], [-10.0, -100.0], vec![4]),
                ([-10.0, -100.0], [-10.0, 100.0], vec![5]),
                ([-10.0, 100.0], [10.0, 100.0], vec![1]),
                ([10.0, -100.0], off, vec![]),
            ],
        );
        assert!(avenue.ring(1).is_none());
        assert_eq!(turn(&avenue, 0, 1), None);
    }

    #[test]
    fn a_loop_off_the_motorway_is_an_exit_to_its_side() {
        // Off to the right and round a loop, out heading west: "exit right", not "turn left".
        let (south, north, west) = ([0.0, 300.0], [0.0, -500.0], [-300.0, -30.0]);
        let cloverleaf = prefab(
            &[(south, [0.0, -1.0]), (north, [0.0, 1.0]), (west, [1.0, 0.0])],
            &[
                (south, [0.0, 100.0], vec![2, 3]),
                ([1.0, 300.0], [1.0, 100.0], vec![2, 3]),
                ([0.0, 100.0], north, vec![]),
                ([0.0, 100.0], [20.0, 20.0], vec![4]),
                ([20.0, 20.0], [60.0, -20.0], vec![5]),
                ([60.0, -20.0], [100.0, -40.0], vec![6]),
                ([100.0, -40.0], [90.0, -90.0], vec![7]),
                ([90.0, -90.0], [40.0, -60.0], vec![8]),
                ([40.0, -60.0], west, vec![]),
                ([0.5, 100.0], north, vec![]),
            ],
        );
        assert_eq!(turn(&cloverleaf, 0, 2), Some(Turn::ExitRight));
        assert_eq!(turn(&cloverleaf, 0, 1), None);
    }

    #[test]
    fn a_path_through_a_prefab_meets_the_route_on_its_nodes() {
        // A lane 2 m to the side of the road's middle, from one node to the next.
        let lane = [[0.0, 2.0], [10.0, 2.0], [20.0, 2.0]];
        let path = onto_ends(&lane, [0.0, 0.0], [20.0, 0.0]);
        assert_eq!(path.first(), Some(&[0.0, 0.0]));
        assert_eq!(path.last(), Some(&[20.0, 0.0]));
        assert!((path[1][1]).abs() < 1e-6);
        // Each end its own gap: halfway, half of each.
        let path = onto_ends(&lane, [0.0, 0.0], [20.0, 4.0]);
        assert!((path[1][1] - 2.0).abs() < 1e-6 && (path[1][0] - 10.0).abs() < 1e-6);
    }

    #[test]
    fn through_a_toll_plaza_the_route_runs_on_the_trucks_booth() {
        // The truck's booth 12 m right of the road's middle, its lanes there from 10 m to 30 m; the road's middle at
        // either end, the lanes in and out 2 m beside it.
        let lanes = [[0.0, 2.0], [10.0, 12.0], [20.0, 12.0], [30.0, 12.0], [40.0, 2.0]];
        let path = onto_ends_from_lanes(&lanes, [0.0, 0.0], [40.0, 0.0], [0.5, 0.5]);
        assert_eq!((path[0], path[4]), ([0.0, 0.0], [40.0, 0.0]));
        // At the booth (the middle), on the truck's lane; on the way to it, the gap easing out.
        assert_eq!(path[2], [20.0, 12.0]);
        assert!(path[1][1] > 10.0 && path[1][1] < 12.0 && path[3][1] > 10.0 && path[3][1] < 12.0);
        // A booth off the middle (a quarter along: its lane from 10 m on): on the lane there, and on it till the
        // gate three quarters along, the gaps easing in and out before and after.
        let path = onto_ends_from_lanes(&lanes, [0.0, 0.0], [40.0, 0.0], [0.25, 0.75]);
        assert_eq!((path[1], path[2], path[3]), ([10.0, 12.0], [20.0, 12.0], [30.0, 12.0]));
        assert_eq!((path[0], path[4]), ([0.0, 0.0], [40.0, 0.0]));
    }
}
