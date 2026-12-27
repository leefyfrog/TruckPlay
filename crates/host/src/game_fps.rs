//! The game's own frames a second while the truck drives, kept for each level of its graphics
//! (`truckplay_setup::game_graphics`): what each is worth on this PC, for the player to choose by.

use std::collections::BTreeMap;
use std::path::PathBuf;

use truckplay_setup::game_graphics::{self, Level};

/// From this fast (m/s) it's driving: a view that changes, not a yard's wall.
const DRIVING: f32 = 5.0;
/// Said once there's this much of it, seconds; and older driving counts ever less past this much.
const ENOUGH: f64 = 60.0;
const MOST: f64 = 3600.0;
/// Written down every so many seconds driven.
const SAVE_EVERY: u32 = 30;

#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
struct Driven {
    seconds: f64,
    frames: f64,
}

/// A level's average, as the companion shows it.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
pub struct Average {
    pub level: Level,
    pub fps: u32,
}

pub struct GameFps {
    file: PathBuf,
    driven: BTreeMap<Level, Driven>,
    /// The level the game was started at (`None`: no game).
    level: Option<Level>,
    unsaved: u32,
}

impl GameFps {
    pub fn read(file: PathBuf) -> Self {
        let driven = std::fs::read_to_string(&file).ok().and_then(|text| serde_json::from_str(&text).ok());
        Self { file, driven: driven.unwrap_or_default(), level: None, unsaved: 0 }
    }

    /// The game started, or closed.
    pub fn game(&mut self, running: bool) {
        self.save();
        self.level = running.then(game_graphics::level).flatten();
    }

    /// A second of the game's at `rate` frames, the truck at `speed` (m/s).
    pub fn second(&mut self, rate: f32, speed: f32) {
        let Some(level) = self.level else { return };
        if speed.abs() < DRIVING || !(1.0..1000.0).contains(&rate) {
            return;
        }
        let driven = self.driven.entry(level).or_default();
        if driven.seconds >= MOST {
            driven.seconds /= 2.0;
            driven.frames /= 2.0;
        }
        driven.seconds += 1.0;
        driven.frames += f64::from(rate);
        self.unsaved += 1;
        if self.unsaved >= SAVE_EVERY {
            self.save();
        }
    }

    pub fn averages(&self) -> Vec<Average> {
        let enough = self.driven.iter().filter(|(_, driven)| driven.seconds >= ENOUGH);
        enough.map(|(&level, driven)| Average { level, fps: (driven.frames / driven.seconds).round() as u32 }).collect()
    }

    fn save(&mut self) {
        if std::mem::take(&mut self.unsaved) == 0 {
            return;
        }
        let text = serde_json::to_string(&self.driven).unwrap_or_default();
        if let Err(error) = std::fs::write(&self.file, text) {
            crate::log!("the game's frame rates can't be kept: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn averages_the_driving_at_each_level_and_keeps_it() {
        let file = std::env::temp_dir().join(format!("truckplay-fps-{}.json", std::process::id()));
        let _ = std::fs::remove_file(&file);
        let mut fps = GameFps::read(file.clone());
        fps.second(60.0, 20.0);
        assert!(fps.averages().is_empty(), "no game");
        fps.level = Some(Level::Own);
        for _ in 0..40 {
            fps.second(30.0, 20.0);
            // Standing, or a rate there can't be: not counted.
            fps.second(90.0, 0.0);
            fps.second(f32::NAN, 20.0);
        }
        assert!(fps.averages().is_empty(), "not enough yet");
        for _ in 0..40 {
            fps.second(40.0, -20.0);
        }
        fps.level = Some(Level::Balanced);
        for _ in 0..60 {
            fps.second(55.0, 20.0);
        }
        let both = vec![Average { level: Level::Own, fps: 35 }, Average { level: Level::Balanced, fps: 55 }];
        assert_eq!(fps.averages(), both);
        fps.save();
        assert_eq!(GameFps::read(file.clone()).averages(), both);
        assert_eq!(serde_json::to_string(&both[0]).unwrap(), r#"{"level":"own","fps":35}"#);
        // A lot of it: what's new still counts.
        for _ in 0..8000 {
            fps.second(20.0, 20.0);
        }
        assert!(fps.averages()[1].fps < 24);
        let _ = std::fs::remove_file(&file);
    }
}
