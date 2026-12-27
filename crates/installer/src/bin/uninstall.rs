//! `uninstall.exe`, beside TruckPlay: takes it off the PC. `/S`: without asking (TruckPlay's own uninstall starts it so).
//! Started again from the temporary folder, as a program can't remove itself.
#![windows_subsystem = "windows"]

use std::path::PathBuf;
use std::time::Duration;

use truckplay_installer::{is_running, remove, unregister};
use windows::Win32::UI::WindowsAndMessaging::{
    IDYES, MB_ICONINFORMATION, MB_ICONQUESTION, MB_OK, MB_YESNO, MESSAGEBOX_RESULT, MESSAGEBOX_STYLE, MessageBoxW,
};
use windows::core::{PCWSTR, w};

fn say(words: PCWSTR, style: MESSAGEBOX_STYLE) -> MESSAGEBOX_RESULT {
    // SAFETY: static strings, no owner window.
    unsafe { MessageBoxW(None, words, w!("TruckPlay"), style) }
}

fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let quiet = args.iter().any(|arg| arg == "/S");
    if let [from, folder, ..] = args.as_slice()
        && from == "--from"
    {
        // The one that started this has to end first.
        std::thread::sleep(Duration::from_millis(1200));
        remove(&PathBuf::from(folder));
        if !quiet {
            say(w!("TruckPlay is off this PC."), MB_OK | MB_ICONINFORMATION);
        }
        return;
    }
    if !quiet {
        let asked = w!(
            "Remove TruckPlay from this PC?\n\nYour settings, sign-ins and maps stay. To take it out of the game too, choose No, then use Setup > Uninstall in TruckPlay."
        );
        if say(asked, MB_YESNO | MB_ICONQUESTION) != IDYES {
            return;
        }
        if is_running() {
            say(w!("TruckPlay is still running. Quit it first: its icon is by the clock."), MB_OK | MB_ICONINFORMATION);
            return;
        }
    }
    let Ok(me) = std::env::current_exe() else { return };
    let Some(folder) = me.parent() else { return };
    unregister();
    let copy = std::env::temp_dir().join("truckplay-uninstall.exe");
    if std::fs::copy(&me, &copy).is_ok() {
        let mut again = std::process::Command::new(copy);
        again.arg("--from").arg(folder).current_dir(std::env::temp_dir());
        if quiet {
            again.arg("/S");
        }
        let _ = again.spawn();
    }
}
