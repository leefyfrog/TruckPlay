//! Whether the game is in front (owner 2026-12-26: out of focus, nothing at all is drawn): the player in another window has
//! the truck's screen stop, the cluster with it, at the last picture they had. The music plays on, and what the game says
//! (a delivery, a turn) is still followed, once a second.

use std::time::{Duration, Instant};

/// Another window in front for this long before the screen stops: a flick past the game's isn't leaving it.
const LEFT_FOR: Duration = Duration::from_millis(400);
/// Programs that come in front of a game they show themselves, by their file's name.
const SHOWS_THE_GAME: [&str; 1] = ["losslessscaling.exe"];

#[derive(Default)]
pub struct Focus {
    /// Since when another window has been in front.
    since: Option<Instant>,
    away: bool,
    /// The process last asked the name of, and whether it's one of [`SHOWS_THE_GAME`].
    known: Option<(u32, bool)>,
}

impl Focus {
    /// Looks at what's in front, the game's process being `game` (0: none runs): whether the player is away from it.
    pub fn look(&mut self, game: u32, on: bool) -> bool {
        let front = if on && game != 0 { front() } else { game };
        let away = away_from(front, game, std::process::id()).map(|away| away && !self.shows_the_game(front));
        self.step(away, Instant::now())
    }

    /// `away`: as it is now; `None`: nothing's in front (one window going, the next not there yet), and it stays as it was.
    fn step(&mut self, away: Option<bool>, now: Instant) -> bool {
        match away {
            Some(true) => {
                let since = *self.since.get_or_insert(now);
                self.away = self.away || now.saturating_duration_since(since) >= LEFT_FOR;
            }
            Some(false) => (self.since, self.away) = (None, false),
            None => {}
        }
        self.away
    }

    fn shows_the_game(&mut self, process: u32) -> bool {
        match self.known {
            Some((known, shows)) if known == process => shows,
            _ => {
                let shows = name_of(process).is_some_and(|name| SHOWS_THE_GAME.contains(&name.as_str()));
                self.known = Some((process, shows));
                shows
            }
        }
    }
}

/// Whether the process in front (`front`; 0: none) is neither the game's nor TruckPlay's own (`own`: its settings are seen
/// on the truck's screen as they're changed).
fn away_from(front: u32, game: u32, own: u32) -> Option<bool> {
    if game == 0 {
        return Some(false);
    }
    (front != 0).then_some(front != game && front != own)
}

/// The process whose window is in front; 0: none.
fn front() -> u32 {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    let mut process = 0;
    // SAFETY: plain questions; a window gone meanwhile leaves `process` as it was.
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut process)) };
    process
}

/// The name of a process's file, in lower case.
fn name_of(process: u32) -> Option<String> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
    };
    use windows::core::PWSTR;
    // SAFETY: a process opened only to ask its name, and closed again; the buffer and its length are this call's.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process).ok()?;
        let mut path = [0u16; 1024];
        let mut length = path.len() as u32;
        let asked = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut length);
        let _ = CloseHandle(handle);
        asked.ok()?;
        let path = String::from_utf16_lossy(&path[..length as usize]);
        Some(path.rsplit('\\').next()?.to_lowercase())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn away_with_another_programs_window_in_front() {
        assert_eq!(away_from(7, 7, 1), Some(false));
        assert_eq!(away_from(8, 7, 1), Some(true));
        // TruckPlay's own window, no window, no game.
        assert_eq!(away_from(1, 7, 1), Some(false));
        assert_eq!(away_from(0, 7, 1), None);
        assert_eq!(away_from(8, 0, 1), Some(false));
    }

    #[test]
    fn leaves_after_a_moment_and_is_back_at_once() {
        let mut focus = Focus::default();
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        assert!(!focus.step(Some(true), at(0)));
        assert!(!focus.step(Some(true), at(300)));
        assert!(focus.step(Some(true), at(400)));
        // One window going, the next not there yet.
        assert!(focus.step(None, at(500)));
        assert!(!focus.step(Some(false), at(501)));
        // A flick past isn't leaving; it's counted anew.
        assert!(!focus.step(Some(true), at(600)));
        assert!(!focus.step(Some(false), at(700)));
        assert!(!focus.step(Some(true), at(1050)));
    }

    #[test]
    fn never_away_switched_off_or_with_no_game() {
        let mut focus = Focus { away: true, ..Focus::default() };
        assert!(!focus.look(5, false));
        focus.away = true;
        assert!(!focus.look(0, true));
        // Its own name can be had.
        assert!(name_of(std::process::id()).is_some_and(|name| name.ends_with(".exe")));
    }
}
