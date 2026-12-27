//! TruckPlay's game plugin (`truckplay.dll`), in the game's `bin/win_x64/plugins` folder, where the game loads
//! SDK plugins from (and TruckersMP's client too).
//!
//! Installing writes the new plugin beside the one there, then moves it over it, so the game never finds
//! half a file. TruckPlay's probe (`truckplay-probe.exe`, `truckplay_shared::probe`) goes with it, beside it: the
//! plugin runs it to find the DirectX functions it hooks outside the game. Two things can stand in the way, and each is told apart: the game running (it holds the
//! plugin it loaded: close it first), and a folder that needs administrator rights (Steam installed under
//! Program Files). For the latter TruckPlay starts itself again with them, for that one copy only
//! ([`install_as_administrator`]): Windows asks the player once, and nothing else runs with those rights.

use std::io;
use std::path::{Path, PathBuf};

use windows::Win32::Foundation::{CloseHandle, ERROR_CANCELLED, WAIT_OBJECT_0};
use windows::Win32::System::Threading::{GetExitCodeProcess, INFINITE, WaitForSingleObject};
use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
use windows::core::{HSTRING, PCWSTR, w};

use crate::game::Game;

/// The plugin's file, in the game's plugins folder.
pub const FILE_NAME: &str = "truckplay.dll";
/// The plugin's and the probe's files from when TruckPlay was called WestPlay: out as the new ones go in, or the game would
/// load both.
const OLD_FILES: [&str; 2] = ["westplay.dll", "westplay-probe.exe"];
/// The argument TruckPlay is started with, as administrator, to copy the plugin and nothing else.
const COPY_ARGUMENT: &str = "--truckplay-install-plugin";
/// The same, to remove it and nothing else (uninstalling).
const REMOVE_ARGUMENT: &str = "--truckplay-remove-plugin";

/// Windows' errors for a file another program holds open (the game, its plugin loaded).
const ERROR_SHARING_VIOLATION: i32 = 32;
const ERROR_LOCK_VIOLATION: i32 = 33;
/// Exit codes of the copy run as administrator.
const EXIT_COPIED: u32 = 0;
const EXIT_IN_USE: u32 = 2;
const EXIT_FAILED: u32 = 1;
/// Or which file it failed at, and Windows' error for it (its low 16 bits).
const EXIT_PLUGIN: u32 = 0x1_0000;
const EXIT_PROBE: u32 = 0x2_0000;
const EXIT_FOLDER: u32 = 0x3_0000;

/// The plugin in a game, against TruckPlay's own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Missing,
    /// The same as TruckPlay's.
    Current,
    /// Another version (an older TruckPlay's, or a newer one's).
    Different,
}

/// Why the plugin couldn't be installed (or removed).
#[derive(Debug)]
pub enum InstallError {
    /// The game is running, holding the plugin it loaded: it can be replaced once the game is closed.
    InUse,
    /// The plugins folder needs administrator rights.
    NeedsAdministrator,
    /// The player said no to Windows' administrator prompt.
    Declined,
    /// This file of the game's plugins folder couldn't be written or removed, and Windows' reason.
    File(PathBuf, io::Error),
    Io(io::Error),
}

impl std::fmt::Display for InstallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InUse => write!(f, "the game is running: close it to install the plugin"),
            Self::NeedsAdministrator => write!(f, "the game's folder needs administrator rights"),
            Self::Declined => write!(f, "administrator rights weren't given"),
            Self::File(path, error) => write!(f, "{}: {error}", path.display()),
            Self::Io(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for InstallError {}

impl From<io::Error> for InstallError {
    fn from(error: io::Error) -> Self {
        match error.raw_os_error() {
            Some(ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION) => Self::InUse,
            _ if error.kind() == io::ErrorKind::PermissionDenied => Self::NeedsAdministrator,
            _ => Self::Io(error),
        }
    }
}

/// `error` of the file `path`: which of them stands in the way said, if it's neither the game nor rights.
fn at(path: &Path) -> impl FnOnce(io::Error) -> InstallError {
    let path = path.to_path_buf();
    move |error| match InstallError::from(error) {
        InstallError::Io(error) => InstallError::File(path, error),
        other => other,
    }
}

/// The plugin installed in `game`, against TruckPlay's own (`ours`, the file TruckPlay ships), with the probe beside
/// it against the one beside ours (when TruckPlay ships one: a development build may not have built it).
pub fn state(game: &Game, ours: &Path) -> io::Result<State> {
    let installed = match std::fs::read(game.plugins_dir().join(FILE_NAME)) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(State::Missing),
        Err(error) => return Err(error),
    };
    if installed != std::fs::read(ours)? || game.plugins_dir().join(OLD_FILES[0]).exists() {
        return Ok(State::Different);
    }
    let our_probe = probe_beside(ours);
    if our_probe.is_file() && std::fs::read(game.plugins_dir().join(PROBE)).ok() != Some(std::fs::read(&our_probe)?) {
        return Ok(State::Different);
    }
    Ok(State::Current)
}

/// The probe's file (`truckplay_shared::probe::FILE_NAME`), beside the plugin's.
pub const PROBE: &str = truckplay_shared::probe::FILE_NAME;

/// The probe TruckPlay ships beside its plugin (`ours`).
fn probe_beside(ours: &Path) -> PathBuf {
    ours.with_file_name(PROBE)
}

/// Other CarPlay apps TruckPlay can't share the trucks' screens with, by their plugin's file in the game's
/// plugins folder (lower case), and the name the companion says.
const OTHER_APPS: &[(&str, &str)] = &[
    // YMN One: its plugin takes the trucks' GPS screens for its own texture, pink while its app isn't running,
    // TruckPlay's screen never seen (a player's game.log, 2026-10-27: "[mem server] Failed to init update for
    // object '/home/YamanDrive/gps.tobj'").
    ("yamandrivebridge.dll", "ymnOne"),
];

/// The other CarPlay apps installed in `game` ([`OTHER_APPS`]), each once.
pub fn other_apps(game: &Game) -> Vec<&'static str> {
    other_apps_in(&game.plugins_dir())
}

fn other_apps_in(plugins: &Path) -> Vec<&'static str> {
    let Ok(entries) = std::fs::read_dir(plugins) else { return Vec::new() };
    let names: Vec<String> =
        entries.flatten().map(|entry| entry.file_name().to_string_lossy().to_lowercase()).collect();
    let mut found: Vec<&'static str> =
        OTHER_APPS.iter().filter(|(file, _)| names.iter().any(|name| name == file)).map(|(_, app)| *app).collect();
    found.dedup();
    found
}

/// Installs TruckPlay's plugin (`ours`) in `game`: written beside the one there, then moved over it.
pub fn install(game: &Game, ours: &Path) -> Result<PathBuf, InstallError> {
    copy_into(ours, &game.plugins_dir())
}

/// Takes the plugin out of `game` (only TruckPlay's own file, and a copy left half-written).
pub fn uninstall(game: &Game) -> Result<(), InstallError> {
    remove_from(&game.plugins_dir())
}

fn remove_from(plugins: &Path) -> Result<(), InstallError> {
    let target = plugins.join(FILE_NAME);
    // The game holding it (running) told apart from a folder needing rights, as when installing.
    if target.exists() {
        std::fs::OpenOptions::new().write(true).open(&target).map_err(at(&target))?;
    }
    for file in [target, plugins.join(format!("{FILE_NAME}.partial")), plugins.join(format!("{PROBE}.partial"))] {
        match std::fs::remove_file(&file) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(at(&file)(error)),
        }
    }
    // The probe held by another program (as when installing): out of the way under another name, no longer TruckPlay's
    // probe, and removed once it can be.
    let probe = plugins.join(PROBE);
    if std::fs::remove_file(&probe).is_err_and(|error| error.kind() != io::ErrorKind::NotFound) {
        move_aside(&probe).map_err(at(&probe))?;
    }
    remove_moved_aside(plugins);
    remove_old(plugins)
}

/// The files under the old name, gone: the plugin surely (told apart: the game holding it, or rights), the probe if it
/// can be.
fn remove_old(plugins: &Path) -> Result<(), InstallError> {
    let [plugin, probe] = OLD_FILES.map(|file| plugins.join(file));
    if plugin.exists() {
        std::fs::OpenOptions::new().write(true).open(&plugin).map_err(at(&plugin))?;
        std::fs::remove_file(&plugin).map_err(at(&plugin))?;
    }
    let _ = std::fs::remove_file(probe);
    Ok(())
}

fn copy_into(ours: &Path, plugins: &Path) -> Result<PathBuf, InstallError> {
    let target = plugins.join(FILE_NAME);
    // The game holds the plugin it loaded: tell that apart from a folder needing rights (moving over a
    // loaded file is refused as "access denied" too). Opening it to write, as nobody may while it's loaded,
    // says "in use"; it's closed again untouched. (Append alone isn't enough: Windows lets a loaded DLL be
    // opened for that.)
    if target.exists() {
        std::fs::OpenOptions::new().write(true).open(&target).map_err(at(&target))?;
    }
    std::fs::create_dir_all(plugins).map_err(at(plugins))?;
    remove_old(plugins)?;
    remove_moved_aside(plugins);
    // The probe first, so a plugin that runs it finds it there.
    let our_probe = probe_beside(ours);
    if our_probe.is_file() {
        let probe = plugins.join(PROBE);
        // The plugin isn't loaded (above), so the game isn't what holds the probe: another program can (a graphics
        // driver or an overlay that looked into it as it ran keeps it open), and then nothing may be put over it, even
        // with administrator rights. Windows does let it be renamed: moved aside, the new one takes its place.
        if replace(&our_probe, &probe).is_err() {
            let _ = move_aside(&probe);
            replace(&our_probe, &probe)?;
        }
    }
    replace(ours, &target)?;
    Ok(target)
}

/// What a probe held by another program is renamed with, and a number.
const MOVED_ASIDE: &str = ".old";
/// The most probes left aside at once: more, and something else is wrong.
const MOVED_ASIDE_MOST: usize = 8;

fn move_aside(probe: &Path) -> io::Result<()> {
    let free = (0..MOVED_ASIDE_MOST).map(|n| aside(probe, n)).find(|path| !path.exists());
    std::fs::rename(probe, free.ok_or_else(|| io::Error::other("too many copies of it moved aside"))?)
}

fn aside(probe: &Path, n: usize) -> PathBuf {
    let mut name = probe.as_os_str().to_owned();
    name.push(format!("{MOVED_ASIDE}{n}"));
    PathBuf::from(name)
}

/// The probes moved aside that nothing holds any more, removed.
fn remove_moved_aside(plugins: &Path) {
    for n in 0..MOVED_ASIDE_MOST {
        let _ = std::fs::remove_file(aside(&plugins.join(PROBE), n));
    }
}

/// `from` copied over `target`: written beside it, then moved over it, so nothing finds half a file.
fn replace(from: &Path, target: &Path) -> Result<(), InstallError> {
    let mut partial = target.as_os_str().to_owned();
    partial.push(".partial");
    let partial = PathBuf::from(partial);
    std::fs::copy(from, &partial).map_err(at(&partial))?;
    if let Err(error) = std::fs::rename(&partial, target) {
        let _ = std::fs::remove_file(&partial);
        return Err(at(target)(error));
    }
    Ok(())
}

/// Installs the plugin with administrator rights: TruckPlay starts itself again with them (Windows asks the
/// player), copies the plugin, and ends; this waits for it.
pub fn install_as_administrator(game: &Game, ours: &Path) -> Result<(), InstallError> {
    let plugins = game.plugins_dir();
    as_administrator(format!("{COPY_ARGUMENT} {} {}", quoted(ours), quoted(&plugins)), &plugins)
}

/// Removes the plugin with administrator rights, as [`install_as_administrator`] copies it.
pub fn uninstall_as_administrator(game: &Game) -> Result<(), InstallError> {
    let plugins = game.plugins_dir();
    as_administrator(format!("{REMOVE_ARGUMENT} {}", quoted(&plugins)), &plugins)
}

/// TruckPlay started again with administrator rights and `arguments` (Windows asks the player), waited for; what went
/// wrong was in `plugins`.
fn as_administrator(arguments: String, plugins: &Path) -> Result<(), InstallError> {
    let exe = std::env::current_exe()?;
    let (exe, arguments) = (HSTRING::from(exe.as_os_str()), HSTRING::from(arguments));
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(exe.as_ptr()),
        lpParameters: PCWSTR(arguments.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    // SAFETY: `info` is complete and its strings live through the call.
    if let Err(error) = unsafe { ShellExecuteExW(&mut info) } {
        return Err(if error.code() == ERROR_CANCELLED.to_hresult() {
            InstallError::Declined
        } else {
            InstallError::Io(io::Error::other(error))
        });
    }
    let mut code = EXIT_FAILED;
    // SAFETY: the process handle came from the call above (`SEE_MASK_NOCLOSEPROCESS`) and is closed once.
    unsafe {
        if WaitForSingleObject(info.hProcess, INFINITE) == WAIT_OBJECT_0 {
            let _ = GetExitCodeProcess(info.hProcess, &mut code);
        }
        let _ = CloseHandle(info.hProcess);
    }
    of_exit_code(code, plugins)
}

/// The exit code of the copy run as administrator, for how it went in `plugins`.
fn exit_code(done: &Result<(), InstallError>, plugins: &Path) -> u32 {
    match done {
        Ok(()) => EXIT_COPIED,
        Err(InstallError::InUse) => EXIT_IN_USE,
        Err(InstallError::File(path, error)) => {
            let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
            let file = if path == plugins {
                EXIT_FOLDER
            } else if name.starts_with(PROBE) {
                EXIT_PROBE
            } else {
                EXIT_PLUGIN
            };
            file | error.raw_os_error().map_or(0, |code| code as u32 & 0xffff)
        }
        // Refused even with the rights.
        Err(InstallError::NeedsAdministrator) => EXIT_FOLDER | ERROR_ACCESS_DENIED,
        Err(_) => EXIT_FAILED,
    }
}

/// Windows' error for what it doesn't let be done.
const ERROR_ACCESS_DENIED: u32 = 5;

/// How the copy run as administrator went, from its exit code ([`exit_code`]).
fn of_exit_code(code: u32, plugins: &Path) -> Result<(), InstallError> {
    let path = match code & !0xffff {
        EXIT_PLUGIN => plugins.join(FILE_NAME),
        EXIT_PROBE => plugins.join(PROBE),
        EXIT_FOLDER => plugins.to_path_buf(),
        _ => {
            return match code {
                EXIT_COPIED => Ok(()),
                EXIT_IN_USE => Err(InstallError::InUse),
                _ => Err(InstallError::Io(io::Error::other("the plugin couldn't be copied or removed"))),
            };
        }
    };
    let error = match code & 0xffff {
        0 => io::Error::other("the plugin couldn't be copied or removed"),
        code => io::Error::from_raw_os_error(code as i32),
    };
    Err(InstallError::File(path, error))
}

/// For TruckPlay's `main`, first thing: when it was started to copy (or remove) the plugin as administrator,
/// does that and returns the exit code (TruckPlay then ends); otherwise `None`, and it starts as usual.
pub fn run_as_administrator_copy(args: &[String]) -> Option<i32> {
    let (done, plugins) = match args {
        [_, argument, ours, plugins] if argument == COPY_ARGUMENT => {
            (copy_into(Path::new(ours), Path::new(plugins)).map(|_| ()), plugins)
        }
        [_, argument, plugins] if argument == REMOVE_ARGUMENT => (remove_from(Path::new(plugins)), plugins),
        _ => return None,
    };
    Some(exit_code(&done, Path::new(plugins)) as i32)
}

/// A path as one command-line argument.
fn quoted(path: &Path) -> String {
    format!("\"{}\"", path.display())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::{FoundBy, Kind};

    #[test]
    fn finds_other_carplay_apps_by_their_plugin() {
        let (game, _, root) = setup("others");
        let plugins = game.plugins_dir();
        std::fs::create_dir_all(&plugins).unwrap();
        std::fs::write(plugins.join(FILE_NAME), b"ours").unwrap();
        assert!(other_apps(&game).is_empty());
        // As its installer names it, whatever the case.
        std::fs::write(plugins.join("YamanDriveBridge.dll"), b"theirs").unwrap();
        assert_eq!(other_apps(&game), ["ymnOne"]);
        // No plugins folder at all: none.
        std::fs::remove_dir_all(&plugins).unwrap();
        assert!(other_apps(&game).is_empty());
        let _ = std::fs::remove_dir_all(root);
    }

    /// A game folder (temporary) and TruckPlay's plugin beside it.
    fn setup(name: &str) -> (Game, PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("truckplay-plugin-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let ours = root.join("ours.dll");
        std::fs::write(&ours, b"the plugin, version 2").unwrap();
        std::fs::write(probe_beside(&ours), b"the probe, version 2").unwrap();
        let game =
            Game { kind: Kind::Ets2, dir: root.join("game"), found_by: FoundBy::Chosen, version: None, dlcs: vec![] };
        (game, ours, root)
    }

    #[test]
    fn installs_replaces_and_takes_out_the_plugin() {
        let (game, ours, root) = setup("cycle");
        assert_eq!(state(&game, &ours).unwrap(), State::Missing);
        let installed = install(&game, &ours).unwrap();
        assert_eq!(installed, game.plugins_dir().join(FILE_NAME));
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        // An older one there: replaced whole.
        std::fs::write(&installed, b"the plugin, version 1").unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Different);
        install(&game, &ours).unwrap();
        assert_eq!(std::fs::read(&installed).unwrap(), b"the plugin, version 2");
        assert!(!game.plugins_dir().join(format!("{FILE_NAME}.partial")).exists());
        // The probe beside it; an older or missing one makes the plugin not current.
        let probe = game.plugins_dir().join(PROBE);
        assert_eq!(std::fs::read(&probe).unwrap(), b"the probe, version 2");
        std::fs::write(&probe, b"the probe, version 1").unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Different);
        std::fs::remove_file(&probe).unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Different);
        install(&game, &ours).unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        uninstall(&game).unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Missing);
        assert!(!probe.exists(), "taken out with the plugin");
        uninstall(&game).unwrap();
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn the_plugin_under_its_old_name_goes_as_the_new_one_comes() {
        let (game, ours, root) = setup("renamed");
        let plugins = game.plugins_dir();
        std::fs::create_dir_all(&plugins).unwrap();
        let old = || OLD_FILES.iter().filter(|file| plugins.join(file).exists()).count();
        let bring_back = || OLD_FILES.iter().for_each(|file| std::fs::write(plugins.join(file), b"old").unwrap());
        bring_back();
        assert_eq!(state(&game, &ours).unwrap(), State::Missing);
        install(&game, &ours).unwrap();
        assert_eq!((state(&game, &ours).unwrap(), old()), (State::Current, 0));
        // Come back beside it: put right again.
        bring_back();
        assert_eq!(state(&game, &ours).unwrap(), State::Different);
        uninstall(&game).unwrap();
        assert_eq!((state(&game, &ours).unwrap(), old()), (State::Missing, 0));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn says_so_while_the_game_holds_the_plugin() {
        use windows::Win32::Foundation::FreeLibrary;
        use windows::Win32::System::LibraryLoader::LoadLibraryW;
        let (game, ours, root) = setup("in-use");
        // Loaded as the game loads a plugin (a real DLL: Windows' own small version.dll, copied in under the
        // plugin's name), which no file lock stands in for: Windows lets a loaded DLL be opened to append.
        let installed = game.plugins_dir().join(FILE_NAME);
        std::fs::create_dir_all(game.plugins_dir()).unwrap();
        std::fs::copy(r"C:\Windows\System32\version.dll", &installed).unwrap();
        // SAFETY: a copy of a system DLL, loaded only to hold the file open, and freed below.
        let module = unsafe { LoadLibraryW(&HSTRING::from(installed.as_os_str())) }.unwrap();
        assert!(matches!(install(&game, &ours), Err(InstallError::InUse)));
        assert!(matches!(uninstall(&game), Err(InstallError::InUse) | Err(InstallError::NeedsAdministrator)));
        // SAFETY: the module was loaded above and is freed once.
        unsafe { FreeLibrary(module) }.unwrap();
        install(&game, &ours).unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_probe_another_program_holds_is_moved_aside() {
        use std::os::windows::fs::OpenOptionsExt;
        let (game, ours, root) = setup("held-probe");
        install(&game, &ours).unwrap();
        let probe = game.plugins_dir().join(PROBE);
        std::fs::write(&probe, b"the probe, version 1").unwrap();
        // Held as such programs hold it: it may be read and renamed (FILE_SHARE_READ | FILE_SHARE_DELETE), not written.
        let held = std::fs::OpenOptions::new().read(true).share_mode(0x1 | 0x4).open(&probe).unwrap();
        install(&game, &ours).unwrap();
        assert_eq!(std::fs::read(&probe).unwrap(), b"the probe, version 2");
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        drop(held);
        // Let go, whatever was left aside goes at the next look.
        install(&game, &ours).unwrap();
        assert!(!aside(&probe, 0).exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn says_which_file_and_why_through_the_administrators_copy() {
        let plugins = Path::new(r"C:\Game\bin\win_x64\plugins");
        let said =
            |error: InstallError| of_exit_code(exit_code(&Err(error), plugins), plugins).unwrap_err().to_string();
        // 1224: a file with a user-mapped section open.
        let mapped = || io::Error::from_raw_os_error(1224);
        let of_probe = said(InstallError::File(plugins.join(PROBE), mapped()));
        assert!(of_probe.contains(PROBE) && of_probe.contains(&mapped().to_string()), "{of_probe}");
        assert!(said(InstallError::File(plugins.join(FILE_NAME), mapped())).contains(FILE_NAME));
        assert!(matches!(
            of_exit_code(exit_code(&Err(InstallError::InUse), plugins), plugins),
            Err(InstallError::InUse)
        ));
        assert!(of_exit_code(exit_code(&Ok(()), plugins), plugins).is_ok());
    }

    #[test]
    fn copies_as_administrator_only_when_started_for_it() {
        let (game, ours, root) = setup("admin");
        let plugins = game.plugins_dir();
        let args = |argument: &str| {
            vec!["truckplay.exe".into(), argument.into(), ours.display().to_string(), plugins.display().to_string()]
        };
        assert_eq!(run_as_administrator_copy(&["truckplay.exe".into()]), None);
        assert_eq!(run_as_administrator_copy(&args("--something-else")), None);
        assert_eq!(run_as_administrator_copy(&args(COPY_ARGUMENT)), Some(0));
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        let _ = std::fs::remove_dir_all(root);
    }
}
