//! TruckPlay was WestPlay: what a copy from before its own name left on the PC, taken over under the new one. The player's
//! settings, sign-ins and maps (the app's data folders), and its folder in Documents. Its plugin in the game is
//! `plugin`'s, its mod in the game's own folder `uninstall`'s.

use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crate::places;

/// The app's data folders, in the player's roaming and local ones: as Tauri names them, by the app's id.
pub const DATA: &str = "app.truckplay";
const OLD_DATA: &str = "app.westplay";
/// The folder in Documents, and the plugin's own in the local data folder.
pub const FOLDER: &str = "TruckPlay";
const OLD_FOLDER: &str = "WestPlay";
/// What came with the app under the old name, beside it, and what's there in its place.
const BESIDE: [(&str, &str); 4] = [
    ("westplay.dll", "truckplay.dll"),
    ("westplay-maps.exe", "truckplay-maps.exe"),
    ("westplay-probe.exe", "truckplay-probe.exe"),
    ("ui/icons/westplay", "ui/icons/truckplay"),
];
/// How long a data folder something still holds (a browser that has just closed) is tried again.
const HELD_FOR: Duration = Duration::from_secs(8);

/// Takes over what the old name left, before anything of the app's opens its folders: what it did, for the log.
pub fn take_over() -> Vec<String> {
    let mut said = Vec::new();
    let mut say = |what: &str, done: io::Result<Moved>| match done {
        Ok(Moved::Nothing) => {}
        Ok(moved) => said.push(format!("renamed: {what}: {moved:?}")),
        Err(error) => said.push(format!("renamed: {what}: not taken over: {error}")),
    };
    let folder = |name: &str| std::env::var_os(name).map(PathBuf::from);
    for (what, place) in [("the settings", folder("APPDATA")), ("the maps and sign-ins", folder("LOCALAPPDATA"))] {
        if let Some(place) = place {
            say(what, data(&place.join(OLD_DATA), &place.join(DATA), HELD_FOR));
        }
    }
    // The plugin's own: found again whenever it isn't there.
    if let Some(local) = folder("LOCALAPPDATA") {
        say("the plugin's folder", merge(&local.join(OLD_FOLDER), &local.join(FOLDER)));
    }
    if let Some(documents) = places::documents() {
        let old = documents.join(OLD_FOLDER);
        // The mod under its old name: made anew under its own as it's put in again.
        for kind in ["westplay.scs", "westplay_ats.scs"] {
            for file in [old.join(kind), old.join(format!("{kind}.partial"))] {
                let _ = std::fs::remove_file(file);
            }
        }
        say("the folder in Documents", merge(&old, &documents.join(FOLDER)));
    }
    if let Some(app) = std::env::current_exe().ok().as_deref().and_then(Path::parent) {
        for (old, new) in BESIDE {
            let old = app.join(old);
            if app.join(new).exists() {
                let _ = if old.is_dir() { std::fs::remove_dir_all(old) } else { std::fs::remove_file(old) };
            }
        }
    }
    said
}

#[derive(Debug, PartialEq, Eq)]
enum Moved {
    /// Nothing under the old name, or both there already.
    Nothing,
    Whole,
    /// Held by something: used where it is for now, under the new name too, and moved another time.
    Linked,
    /// What the new one hadn't.
    Merged,
}

/// The data folder `old` as `new`: moved, never a second one begun beside it.
fn data(old: &Path, new: &Path, held_for: Duration) -> io::Result<Moved> {
    let is_link = |path: &Path| std::fs::symlink_metadata(path).is_ok_and(|found| found.file_type().is_symlink());
    if is_link(new) && old.is_dir() {
        // Only linked the last time: moved now, if it can be. The link alone goes.
        std::fs::remove_dir(new)?;
    }
    if !old.is_dir() || new.exists() {
        return Ok(Moved::Nothing);
    }
    let until = Instant::now() + held_for;
    loop {
        match std::fs::rename(old, new) {
            Ok(()) => return Ok(Moved::Whole),
            Err(_) if Instant::now() < until => std::thread::sleep(Duration::from_millis(250)),
            Err(_) => return link(old, new).map(|()| Moved::Linked),
        }
    }
}

/// `new` a junction to the folder `old`: made without administrator rights, and whatever holds files in it.
fn link(old: &Path, new: &Path) -> io::Result<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let made = std::process::Command::new("cmd.exe")
        .raw_arg(format!("/C mklink /J \"{}\" \"{}\"", new.display(), old.display()))
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()?;
    if made.success() { Ok(()) } else { Err(io::Error::other("the folder is in use, and couldn't be linked to")) }
}

/// The folder `old` as `new`; both there (the game ran the new plugin first): what `new` hasn't moved into it, the rest
/// of `old` the older, and gone.
fn merge(old: &Path, new: &Path) -> io::Result<Moved> {
    if !old.is_dir() {
        return Ok(Moved::Nothing);
    }
    if !new.exists() && std::fs::rename(old, new).is_ok() {
        return Ok(Moved::Whole);
    }
    std::fs::create_dir_all(new)?;
    for entry in std::fs::read_dir(old)?.flatten() {
        let to = new.join(entry.file_name());
        if !to.exists() {
            std::fs::rename(entry.path(), &to)?;
        }
    }
    std::fs::remove_dir_all(old)?;
    Ok(Moved::Merged)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("truckplay-renamed-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn write(path: PathBuf, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[test]
    fn the_data_moves_whole_and_once() {
        let root = root("data");
        let (old, new) = (root.join(OLD_DATA), root.join(DATA));
        assert_eq!(data(&old, &new, Duration::ZERO).unwrap(), Moved::Nothing);
        assert!(!new.exists());
        write(old.join("maps/a/map.json"), "a map");
        write(old.join("settings.json"), "mine");
        assert_eq!(data(&old, &new, Duration::ZERO).unwrap(), Moved::Whole);
        assert_eq!(std::fs::read_to_string(new.join("maps/a/map.json")).unwrap(), "a map");
        assert!(!old.exists());
        // One come back (an older copy started since) is left alone, and never over the player's own.
        write(old.join("settings.json"), "another");
        assert_eq!(data(&old, &new, Duration::ZERO).unwrap(), Moved::Nothing);
        assert_eq!(std::fs::read_to_string(new.join("settings.json")).unwrap(), "mine");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_folder_begun_already_takes_what_it_hasnt() {
        let root = root("merge");
        let (old, new) = (root.join(OLD_FOLDER), root.join(FOLDER));
        write(old.join("game-graphics-227300.json"), "before");
        write(old.join("logs/plugin.log"), "old");
        write(new.join("logs/plugin.log"), "new");
        assert_eq!(merge(&old, &new).unwrap(), Moved::Merged);
        assert_eq!(std::fs::read_to_string(new.join("game-graphics-227300.json")).unwrap(), "before");
        assert_eq!(std::fs::read_to_string(new.join("logs/plugin.log")).unwrap(), "new");
        assert!(!old.exists());
        assert_eq!(merge(&old, &new).unwrap(), Moved::Nothing);
        let _ = std::fs::remove_dir_all(root);
    }
}
