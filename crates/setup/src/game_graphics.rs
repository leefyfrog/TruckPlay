//! The game's own graphics, made lighter on a press: what costs a weak PC the most (the mirrors, which draw the world
//! again, the shadows, the grass) turned down in the game's settings (`config.cfg`), and put back on another.
//!
//! A setting is only ever turned down, never up, and only one the game wrote there itself: a version of the game without
//! it is given nothing it doesn't know. What was there before is kept beside TruckPlay's logs, and put back value by
//! value: what the player has changed in the game since stays as they have it. The game writes the file as it closes, so
//! nothing is done while it runs.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::game::Kind;
use crate::places;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    /// The player's own settings.
    #[default]
    Own,
    Balanced,
    Fastest,
}

/// How a setting is turned down.
#[derive(Clone, Copy)]
enum To {
    /// No more than this.
    Most(f64),
    /// No less than this (what counts how much is left out).
    Least(f64),
    Exactly(&'static str),
}
use To::{Exactly, Least, Most};

/// Each setting, and what it's turned down to at `Balanced` (`None`: left) and `Fastest`.
const SETTINGS: &[(&str, Option<To>, To)] = &[
    // How many pixels the game draws, each way: 1 is the screen's own.
    ("r_scale_x", Some(Most(1.0)), Most(0.75)),
    ("r_scale_y", Some(Most(1.0)), Most(0.75)),
    // The mirrors: how far they show, how finely, and with which lighting.
    ("r_mirror_view_distance", Some(Most(100.0)), Most(80.0)),
    ("r_mirror_scale_x", Some(Most(1.0)), Most(0.5)),
    ("r_mirror_scale_y", Some(Most(1.0)), Most(0.5)),
    ("r_deferred_mirrors", Some(Most(1.0)), Most(0.0)),
    // Shadows.
    ("r_sun_shadow_texture_size", Some(Most(2048.0)), Most(1024.0)),
    ("r_sun_shadow_quality", Some(Most(2.0)), Most(1.0)),
    ("r_interior_shadow", None, Most(0.0)),
    ("r_cloud_shadows", Some(Most(0.0)), Most(0.0)),
    ("r_ssao", Some(Most(0.0)), Most(0.0)),
    // What grows, what shines.
    ("g_grass_density", Some(Most(1.0)), Most(0.0)),
    ("g_veg_detail", Some(Most(1.0)), Most(0.0)),
    ("g_reflection", Some(Most(1.0)), Most(0.0)),
    ("r_dof", Some(Most(0.0)), Most(0.0)),
    ("r_sunshafts", Some(Most(0.0)), Most(0.0)),
    // How far lamps and other vehicles are drawn in full.
    ("g_light_distance_factor", None, Most(0.5)),
    ("g_light_span_factor", None, Most(0.5)),
    ("g_lod_factor_traffic", None, Most(0.75)),
    ("g_lod_factor_parked", None, Most(0.75)),
    // How many of the textures' finest sizes are left out.
    ("r_texture_detail", None, Least(1.0)),
    // The settings are the player's own now, not one of the game's presets.
    ("g_gfx_quality", Some(Exactly("-1")), Exactly("-1")),
];

/// What was done to a game's settings: each one's value before, and the one given.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
struct Done {
    level: Level,
    changed: BTreeMap<String, (String, String)>,
}

/// `uset name "value"`: the name, and where in the line its value is.
fn setting(line: &str) -> Option<(&str, std::ops::Range<usize>)> {
    let rest = line.trim_start().strip_prefix("uset ")?.trim_start();
    let name = rest.split_whitespace().next()?;
    let open = line.find('"')? + 1;
    let close = open + line[open..].find('"')?;
    Some((name, open..close))
}

/// `config` with each setting `change` gives another value for.
fn with(config: &str, mut change: impl FnMut(&str, &str) -> Option<String>) -> String {
    config
        .split_inclusive('\n')
        .map(|line| {
            let Some((name, at)) = setting(line) else { return line.to_owned() };
            match change(name, &line[at.clone()]) {
                Some(value) => format!("{}{value}{}", &line[..at.start], &line[at.end..]),
                None => line.to_owned(),
            }
        })
        .collect()
}

/// The value `value` is turned down to; `None`: it's low enough, or nothing that can be told.
fn turned_down(value: &str, to: To) -> Option<String> {
    if let Exactly(wanted) = to {
        return (value != wanted).then(|| wanted.to_owned());
    }
    let now: f64 = value.trim().parse().ok().filter(|now: &f64| now.is_finite())?;
    match to {
        Most(most) if now > most => Some(most.to_string()),
        Least(least) if now < least => Some(least.to_string()),
        _ => None,
    }
}

/// `config` as the player had it: what was changed put back, but for what they've changed since.
fn put_back(config: &str, done: &Done) -> String {
    with(config, |name, value| {
        let (before, given) = done.changed.get(name)?;
        same(value, given).then(|| before.clone())
    })
}

/// Whether two values are the same one: the game writes `0.75` back as it likes (`0.750000`).
fn same(a: &str, b: &str) -> bool {
    a == b || matches!((a.parse::<f64>(), b.parse::<f64>()), (Ok(a), Ok(b)) if (a - b).abs() < 1e-4)
}

/// `config`, the player's own, at `level`, and what was done to it.
fn lightened(config: &str, level: Level) -> (String, Done) {
    let mut done = Done { level, ..Done::default() };
    let light = with(config, |name, value| {
        let (_, balanced, fastest) = SETTINGS.iter().find(|(each, ..)| *each == name)?;
        let to = match level {
            Level::Own => return None,
            Level::Balanced => (*balanced)?,
            Level::Fastest => *fastest,
        };
        let given = turned_down(value, to)?;
        done.changed.insert(name.to_owned(), (value.to_owned(), given.clone()));
        Some(given)
    });
    // Its preset named otherwise alone changes nothing.
    if done.changed.keys().all(|name| name == "g_gfx_quality") {
        done.changed.clear();
        return (config.to_owned(), done);
    }
    (light, done)
}

fn config_of(kind: Kind) -> Option<PathBuf> {
    Some(places::game_documents(kind)?.join("config.cfg")).filter(|config| config.is_file())
}

fn done_file(kind: Kind) -> Option<PathBuf> {
    Some(places::truckplay_documents()?.join(format!("game-graphics-{}.json", kind.steam_app())))
}

fn read_done(file: &Path) -> Done {
    std::fs::read_to_string(file).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

/// Written whole or not at all: a file half written would be the game's settings lost.
fn write_whole(file: &Path, text: &str) -> std::io::Result<()> {
    let beside = file.with_extension("truckplay-new");
    std::fs::write(&beside, text).and_then(|()| std::fs::rename(&beside, file)).inspect_err(|_| {
        let _ = std::fs::remove_file(&beside);
    })
}

/// The settings in `config` at `level`, what was done to them in `record`. How many are turned down now.
fn set_in(config: &Path, record: &Path, level: Level) -> std::io::Result<usize> {
    let now = std::fs::read_to_string(config)?;
    let own = put_back(&now, &read_done(record));
    let (light, done) = lightened(&own, level);
    if let Some(folder) = record.parent() {
        std::fs::create_dir_all(folder)?;
    }
    // What they were, written down before they're changed; the config not written (read-only), as it was again.
    let before = std::fs::read_to_string(record).ok();
    write_whole(record, &serde_json::to_string_pretty(&done).map_err(std::io::Error::other)?)?;
    if light != now
        && let Err(error) = write_whole(config, &light)
    {
        let _ = match before {
            Some(before) => write_whole(record, &before),
            None => std::fs::remove_file(record),
        };
        return Err(error);
    }
    Ok(done.changed.len())
}

/// The level chosen, for the games with settings of their own here.
pub fn level() -> Option<Level> {
    let games: Vec<_> = Kind::ALL.into_iter().filter(|kind| config_of(*kind).is_some()).collect();
    if games.is_empty() {
        return None;
    }
    let levels = games.into_iter().filter_map(done_file).map(|file| read_done(&file).level);
    Some(levels.fold(Level::Own, |level, next| if level == Level::Own { next } else { level }))
}

/// Sets every game's graphics to `level`: how many settings are turned down now, in the one with the most.
pub fn set(level: Level) -> Result<usize, String> {
    if crate::game::running() {
        return Err("Close the game first. It writes its settings as it closes.".into());
    }
    let mut most = None;
    for kind in Kind::ALL {
        let (Some(config), Some(record)) = (config_of(kind), done_file(kind)) else { continue };
        let changed = set_in(&config, &record, level).map_err(|error| {
            format!("The game’s settings can’t be changed. Is its config.cfg set to read-only? ({error})")
        })?;
        most = most.max(Some(changed));
    }
    most.ok_or_else(|| "The game has no settings yet. Start it once, close it, and try again.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONFIG: &str = "# prism3d variable config data\r\n\r\nuset r_scale_y \"2\"\r\nuset r_scale_x \"1\"\r\nuset r_mirror_view_distance \"400\"\r\nuset r_sun_shadow_quality \"1\"\r\nuset r_texture_detail \"0\"\r\nuset g_grass_density \"2\"\r\nuset g_lang \"en_us\"\r\nuset r_ssao \"odd\"\r\n";

    fn value<'a>(config: &'a str, name: &str) -> &'a str {
        config.lines().find_map(|line| setting(line).filter(|(each, _)| *each == name).map(|(_, at)| &line[at])).unwrap()
    }

    #[test]
    fn turns_down_what_is_there_and_nothing_up() {
        let (light, done) = lightened(CONFIG, Level::Balanced);
        assert_eq!((value(&light, "r_scale_y"), value(&light, "r_scale_x")), ("1", "1"));
        assert_eq!((value(&light, "r_mirror_view_distance"), value(&light, "g_grass_density")), ("100", "1"));
        // Low already, unknown, or not graphics: as they were. Not there: not added.
        assert_eq!((value(&light, "r_sun_shadow_quality"), value(&light, "r_ssao"), value(&light, "g_lang")), ("1", "odd", "en_us"));
        assert!(!light.contains("r_dof"));
        assert_eq!(done.changed.len(), 3);
        assert_eq!(light.matches("\r\n").count(), CONFIG.matches("\r\n").count());
        let (light, _) = lightened(CONFIG, Level::Fastest);
        assert_eq!((value(&light, "r_scale_y"), value(&light, "r_scale_x")), ("0.75", "0.75"));
        assert_eq!((value(&light, "r_texture_detail"), value(&light, "g_grass_density")), ("1", "0"));
    }

    #[test]
    fn puts_back_the_players_own_but_not_over_what_they_changed_since() {
        let (light, done) = lightened(CONFIG, Level::Fastest);
        assert_eq!(put_back(&light, &done), CONFIG);
        // Written back by the game in its own way, and one changed in its menu.
        let since = light.replace("r_scale_y \"0.75\"", "r_scale_y \"0.750000\"").replace("g_grass_density \"0\"", "g_grass_density \"3\"");
        let back = put_back(&since, &done);
        assert_eq!((value(&back, "r_scale_y"), value(&back, "g_grass_density")), ("2", "3"));
    }

    #[test]
    fn goes_from_level_to_level_and_back_in_the_file() {
        let folder = std::env::temp_dir().join(format!("truckplay-graphics-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let (config, record) = (folder.join("config.cfg"), folder.join("kept").join("graphics.json"));
        std::fs::write(&config, CONFIG).unwrap();
        let read = || std::fs::read_to_string(&config).unwrap();
        assert!(set_in(&config, &record, Level::Fastest).unwrap() > 3);
        assert_eq!(read_done(&record).level, Level::Fastest);
        // From the player's own again, not from the lightest: it comes back up.
        set_in(&config, &record, Level::Balanced).unwrap();
        assert_eq!(read(), lightened(CONFIG, Level::Balanced).0);
        // Chosen twice, what they were isn't forgotten.
        set_in(&config, &record, Level::Balanced).unwrap();
        assert_eq!(set_in(&config, &record, Level::Own).unwrap(), 0);
        assert_eq!(read(), CONFIG);
        assert_eq!(read_done(&record), Done::default());
        // The config can't be written (a folder where its new one goes): what's known of it stays.
        set_in(&config, &record, Level::Fastest).unwrap();
        let known = read_done(&record);
        std::fs::create_dir(config.with_extension("truckplay-new")).unwrap();
        assert!(set_in(&config, &record, Level::Balanced).is_err());
        assert_eq!(read_done(&record), known);
        let _ = std::fs::remove_dir_all(&folder);
    }
}
