//! Putting TruckPlay on the PC, and taking it off: its files in the player's own programs folder (no administrator
//! needed), its shortcuts, and its line in Windows' list of apps. Only files it put there are ever removed.

use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile,
};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, REG_DWORD, REG_SZ, RRF_RT_REG_SZ, RegDeleteTreeW, RegGetValueW,
    RegSetKeyValueW,
};
use windows::Win32::System::Threading::{OpenMutexW, SYNCHRONIZATION_SYNCHRONIZE};
use windows::Win32::UI::Shell::{
    FOLDERID_Desktop, FOLDERID_LocalAppData, FOLDERID_Programs, IShellLinkW, KF_FLAG_DEFAULT, SHGetKnownFolderPath, ShellLink,
};
use windows::core::{GUID, HSTRING, Interface, PCWSTR, w};

pub const APP: &str = "truckplay.exe";
const UNINSTALL: &str = "uninstall.exe";
/// The files put there, one a line: what an uninstall removes, and an update what's no longer in it.
const LIST: &str = "installed.txt";
const KEY: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TruckPlay");
const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");

/// One of the player's folders.
fn folder(id: &GUID) -> Option<PathBuf> {
    // SAFETY: Windows hands back a CoTaskMem string, read before it's freed here.
    unsafe {
        let path = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
        let found = path.to_string().ok().map(PathBuf::from);
        CoTaskMemFree(Some(path.0 as *const _));
        found
    }
}

/// Where TruckPlay goes.
pub fn place() -> Option<PathBuf> {
    Some(folder(&FOLDERID_LocalAppData)?.join("Programs").join("TruckPlay"))
}

/// Whether a TruckPlay (or one from when it was called WestPlay) is running: its files can't be replaced then.
pub fn is_running() -> bool {
    [w!("Local\\TruckPlay.Instance"), w!("Local\\WestPlay.Instance")].into_iter().any(|name| {
        // SAFETY: a static name; the handle, if there's one, is closed once.
        unsafe { OpenMutexW(SYNCHRONIZATION_SYNCHRONIZE, false, name).is_ok_and(|mutex| CloseHandle(mutex).is_ok()) }
    })
}

/// Whether Microsoft's WebView2, which draws TruckPlay's screens, is on the PC.
pub fn has_webview() -> bool {
    let ids = [
        (HKEY_LOCAL_MACHINE, w!("SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}")),
        (HKEY_CURRENT_USER, w!("Software\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}")),
    ];
    ids.into_iter().any(|(hive, key)| {
        let mut text = [0u16; 64];
        let mut size = size_of_val(&text) as u32;
        // SAFETY: static names, and a buffer of the size said.
        let found = unsafe { RegGetValueW(hive, key, w!("pv"), RRF_RT_REG_SZ, None, Some(text.as_mut_ptr().cast()), Some(&mut size)) };
        found == ERROR_SUCCESS && text[0] != 0 && !String::from_utf16_lossy(&text).starts_with("0.0.0.0")
    })
}

/// A name from the packed files or the list as a path under `root`; `None`: one that would lead out of it.
fn under(root: &Path, name: &str) -> Option<PathBuf> {
    let path = Path::new(name);
    let inside = !name.is_empty() && !name.contains(':') && path.components().all(|part| matches!(part, Component::Normal(_)));
    inside.then(|| root.join(path))
}

fn bad(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what.to_owned())
}

/// Puts the packed files into `root`, telling how far it is (0 to 1): each written beside the one there, then moved over it.
/// What an earlier version had and this one hasn't goes.
pub fn unpack(packed: &[u8], root: &Path, mut tell: impl FnMut(f32)) -> io::Result<()> {
    if packed.is_empty() {
        return Err(bad("this setup has no files in it"));
    }
    let mut from = flate2::read::ZlibDecoder::new(packed);
    let (mut four, mut eight) = ([0u8; 4], [0u8; 8]);
    from.read_exact(&mut eight)?;
    let all = u64::from_le_bytes(eight).max(1);
    from.read_exact(&mut four)?;
    let count = u32::from_le_bytes(four);
    std::fs::create_dir_all(root)?;
    let before = std::fs::read_to_string(root.join(LIST)).unwrap_or_default();
    let (mut names, mut done) = (Vec::new(), 0u64);
    let mut buffer = vec![0u8; 1 << 18];
    for _ in 0..count {
        from.read_exact(&mut four)?;
        let mut name = vec![0u8; (u32::from_le_bytes(four) as usize).min(4096)];
        from.read_exact(&mut name)?;
        let name = String::from_utf8(name).map_err(|_| bad("a file's name"))?;
        let path = under(root, &name).ok_or_else(|| bad("a file's name"))?;
        from.read_exact(&mut eight)?;
        let mut left = u64::from_le_bytes(eight);
        std::fs::create_dir_all(path.parent().unwrap_or(root))?;
        let mut partial = path.clone().into_os_string();
        partial.push(".partial");
        let mut to = std::fs::File::create(&partial)?;
        while left > 0 {
            let most = left.min(buffer.len() as u64) as usize;
            from.read_exact(&mut buffer[..most])?;
            to.write_all(&buffer[..most])?;
            left -= most as u64;
            done += most as u64;
            tell(done as f32 / all as f32);
        }
        drop(to);
        if let Err(error) = std::fs::rename(&partial, &path) {
            let _ = std::fs::remove_file(&partial);
            return Err(io::Error::new(error.kind(), format!("{name}: {error}")));
        }
        names.push(name);
    }
    // The stream's end, its checksum with it.
    if from.read(&mut four)? != 0 {
        return Err(bad("more than it said"));
    }
    std::fs::write(root.join(LIST), names.join("\n"))?;
    for old in before.lines().filter(|old| !names.iter().any(|name| name == old)) {
        if let Some(path) = under(root, old) {
            let _ = std::fs::remove_file(path);
        }
    }
    Ok(())
}

/// Removes the files the list in `root` names, and the folders left empty; anything else there stays.
pub fn remove(root: &Path) {
    let Ok(list) = std::fs::read_to_string(root.join(LIST)) else { return };
    let mut folders = Vec::new();
    for path in list.lines().filter_map(|name| under(root, name)) {
        let _ = std::fs::remove_file(&path);
        let within = path.ancestors().skip(1).take_while(|folder| folder.starts_with(root) && *folder != root);
        folders.extend(within.map(Path::to_path_buf));
    }
    let _ = std::fs::remove_file(root.join(LIST));
    // The deepest first; one with something else in it isn't removed.
    folders.sort_by_key(|folder| std::cmp::Reverse(folder.components().count()));
    folders.dedup();
    folders.iter().for_each(|folder| drop(std::fs::remove_dir(folder)));
    let _ = std::fs::remove_dir(root);
}

fn shortcuts() -> [Option<PathBuf>; 2] {
    [&FOLDERID_Programs, &FOLDERID_Desktop].map(|id| Some(folder(id)?.join("TruckPlay.lnk")))
}

fn shortcut(at: &Path, app: &Path) -> windows::core::Result<()> {
    // SAFETY: COM is ready on this thread for as long as it lives; the strings outlive the calls.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(app))?;
        if let Some(folder) = app.parent() {
            link.SetWorkingDirectory(&HSTRING::from(folder))?;
        }
        link.cast::<IPersistFile>()?.Save(&HSTRING::from(at), true)
    }
}

fn set_text(name: PCWSTR, value: &str) {
    let value = HSTRING::from(value);
    // SAFETY: static names, and the text, nul-terminated, of the size said (its nul with it).
    let _ = unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, KEY, name, REG_SZ.0, Some(value.as_ptr().cast()), (value.len() as u32 + 1) * 2) };
}

/// The shortcuts and Windows' own list, once the files are there.
pub fn register(root: &Path, desktop: bool) {
    let app = root.join(APP);
    let [menu, on_desktop] = shortcuts();
    for at in [menu, on_desktop.filter(|_| desktop)].into_iter().flatten() {
        let _ = shortcut(&at, &app);
    }
    let uninstall = root.join(UNINSTALL);
    set_text(w!("DisplayName"), "TruckPlay");
    set_text(w!("DisplayVersion"), env!("CARGO_PKG_VERSION"));
    set_text(w!("Publisher"), "TruckPlay (private build)");
    set_text(w!("DisplayIcon"), &app.display().to_string());
    set_text(w!("InstallLocation"), &root.display().to_string());
    set_text(w!("UninstallString"), &format!("\"{}\"", uninstall.display()));
    set_text(w!("QuietUninstallString"), &format!("\"{}\" /S", uninstall.display()));
    for name in [w!("NoModify"), w!("NoRepair")] {
        let one = 1u32;
        // SAFETY: a static name and a number of the size said.
        let _ = unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, KEY, name, REG_DWORD.0, Some((&raw const one).cast()), 4) };
    }
}

/// The shortcuts, Windows' list and its starting with Windows, gone.
pub fn unregister() {
    for at in shortcuts().into_iter().flatten() {
        let _ = std::fs::remove_file(at);
    }
    // SAFETY: static names.
    unsafe {
        let _ = RegDeleteTreeW(HKEY_CURRENT_USER, KEY);
        let _ = windows::Win32::System::Registry::RegDeleteKeyValueW(HKEY::clone(&HKEY_CURRENT_USER), RUN, w!("TruckPlay"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pack(files: &[(&str, &str)]) -> Vec<u8> {
        let mut to = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
        to.write_all(&files.iter().map(|(_, text)| text.len() as u64).sum::<u64>().to_le_bytes()).unwrap();
        to.write_all(&(files.len() as u32).to_le_bytes()).unwrap();
        for (name, text) in files {
            to.write_all(&(name.len() as u32).to_le_bytes()).unwrap();
            to.write_all(name.as_bytes()).unwrap();
            to.write_all(&(text.len() as u64).to_le_bytes()).unwrap();
            to.write_all(text.as_bytes()).unwrap();
        }
        to.finish().unwrap()
    }

    #[test]
    fn installs_updates_and_removes_only_its_own() {
        let root = std::env::temp_dir().join(format!("truckplay-setup-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let mut last = 0.0;
        unpack(&pack(&[("a.exe", "one"), ("ui/x/old.js", "old")]), &root, |far| last = far).unwrap();
        assert_eq!(last, 1.0);
        std::fs::write(root.join("ui/mine.txt"), "mine").unwrap();
        unpack(&pack(&[("a.exe", "two"), ("ui/new.js", "new")]), &root, |_| {}).unwrap();
        assert_eq!(std::fs::read_to_string(root.join("a.exe")).unwrap(), "two");
        assert!(!root.join("ui/x/old.js").exists() && root.join("ui/new.js").exists());
        remove(&root);
        assert!(!root.join("a.exe").exists() && !root.join("ui/new.js").exists());
        assert!(root.join("ui/mine.txt").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn never_writes_outside_its_folder() {
        let root = std::env::temp_dir().join(format!("truckplay-setup-out-{}", std::process::id()));
        for name in ["../x", "C:/x", "/x", "", "a/../../x"] {
            assert!(unpack(&pack(&[(name, "x")]), &root, |_| {}).is_err(), "{name}");
        }
        // Cut short, or changed on the way: said so.
        let mut cut = pack(&[("a", "some text")]);
        cut.truncate(cut.len() - 5);
        assert!(unpack(&cut, &root, |_| {}).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
