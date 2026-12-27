//! What the PC has to spare, and so what's kept to save its processor: with plenty of memory, the pages not on the screen
//! keep theirs (given back, all of it is worked out again as they show); on a graphics card with room, the map is drawn
//! in full in light mode too.

use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const GB: u64 = 1 << 30;
/// Memory in all from which it's plenty beside the game and Windows: a 16 GB PC's, a little of it Windows doesn't count.
const PLENTY: u64 = 15 * GB;
/// A graphics card's own memory from which it has room beside the game.
const STRONG: u64 = 6 * GB - GB / 4;

static STRONG_GRAPHICS: AtomicBool = AtomicBool::new(false);

/// Whether the PC has memory to spare.
pub fn has_memory() -> bool {
    static PC: OnceLock<bool> = OnceLock::new();
    *PC.get_or_init(|| {
        let total = crate::maps::total_memory();
        crate::log!("the PC has {} GB of memory{}", total.unwrap_or(0) / GB, if is_plenty(total) { ": pages keep theirs" } else { "" });
        is_plenty(total)
    })
}

fn is_plenty(total: Option<u64>) -> bool {
    total.is_some_and(|total| total >= PLENTY)
}

/// The graphics card the cab is drawn on has `memory` of its own, bytes.
pub fn draws_on(memory: u64) {
    STRONG_GRAPHICS.store(memory >= STRONG, Ordering::Release);
}

pub fn has_strong_graphics() -> bool {
    STRONG_GRAPHICS.load(Ordering::Acquire)
}

/// The radio stopped for this long: its browser is closed, for the memory it holds. Starting it again is work.
pub fn radio_kept() -> Duration {
    Duration::from_secs(if has_memory() { 45 * 60 } else { 180 })
}

/// The thread it's called on waits for the game's wherever both want the processor.
pub fn yield_to_the_game() {
    use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL};
    // SAFETY: the calling thread's own handle, a plain value.
    let _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_a_pc_with_memory_to_spare() {
        assert!(is_plenty(Some(24 * GB)) && is_plenty(Some(16 * GB - GB / 8)));
        assert!(!is_plenty(Some(12 * GB)) && !is_plenty(None));
        // An 8 GB card as Windows counts it, and a 4 GB one.
        draws_on(8 * GB - GB / 5);
        assert!(has_strong_graphics());
        draws_on(4 * GB);
        assert!(!has_strong_graphics());
    }
}
