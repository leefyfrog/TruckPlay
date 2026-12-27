//! TruckPlay starting with Windows: its line under the player's own `Run` key, there only while they want it.

use std::path::Path;

use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
use windows::Win32::System::Registry::{HKEY_CURRENT_USER, REG_SZ, RegDeleteKeyValueW, RegSetKeyValueW};
use windows::core::{HSTRING, PCWSTR, w};

use crate::places::registry_text;

const KEY: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
const NAME: PCWSTR = w!("TruckPlay");
/// Said to a TruckPlay started so: it comes up out of the way.
pub const ARGUMENT: &str = "--with-windows";

fn line(exe: &Path) -> String {
    format!("\"{}\" {ARGUMENT}", exe.display())
}

/// Whether it's there. One for another place (TruckPlay's folder moved) is put right.
pub fn on(exe: &Path) -> bool {
    let Some(there) = registry_text(HKEY_CURRENT_USER, KEY, NAME) else { return false };
    there == line(exe) || set(exe, true).is_ok()
}

pub fn set(exe: &Path, on: bool) -> windows::core::Result<()> {
    if on {
        let value = HSTRING::from(line(exe));
        // In bytes, its closing nul with it.
        let size = (value.len() as u32 + 1) * 2;
        // SAFETY: static names, and the text, nul-terminated, alive through the call.
        unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, KEY, NAME, REG_SZ.0, Some(value.as_ptr().cast()), size) }.ok()
    } else {
        // SAFETY: static names.
        match unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, KEY, NAME) } {
            ERROR_FILE_NOT_FOUND => Ok(()),
            result => result.ok(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starts_with_windows_only_while_asked_to() {
        let exe = Path::new(r"C:\Truck Play\truckplay.exe");
        set(exe, false).unwrap();
        assert!(!on(exe));
        set(exe, true).unwrap();
        assert_eq!(
            registry_text(HKEY_CURRENT_USER, KEY, NAME).as_deref(),
            Some(r#""C:\Truck Play\truckplay.exe" --with-windows"#)
        );
        // Moved: the line follows it.
        let moved = Path::new(r"D:\truckplay.exe");
        assert!(on(moved));
        assert_eq!(registry_text(HKEY_CURRENT_USER, KEY, NAME), Some(line(moved)));
        set(exe, false).unwrap();
        set(exe, false).unwrap();
        assert!(!on(exe));
    }
}
