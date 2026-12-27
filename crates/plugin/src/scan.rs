//! Looking for the game's own code in its executable, quickly: the plugin looks for some ten places as the game
//! starts, each in all of its code (tens of megabytes), and the game waits meanwhile.
//!
//! A pattern is looked for by its longest run of known bytes (with the processor's vector instructions: `memchr`),
//! the rest of it compared only there; and a place found is remembered with the executable it was found in
//! ([`Places`]), so the next start only looks whether it's still there.

use std::cell::RefCell;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::path::PathBuf;

use memchr::memmem;

/// Where `run` starts in `code`, each place, those overlapping too.
pub fn places<'a>(code: &'a [u8], run: &'a [u8]) -> impl Iterator<Item = usize> + 'a {
    let finder = memmem::Finder::new(run).into_owned();
    let mut from = 0;
    std::iter::from_fn(move || {
        let at = from + finder.find(code.get(from..)?)?;
        from = at + 1;
        Some(at)
    })
}

/// Whether `pattern` (`None` in it: any byte) is at the start of `code`.
pub fn fits(code: &[u8], pattern: &[Option<u8>]) -> bool {
    code.len() >= pattern.len() && code.iter().zip(pattern).all(|(byte, wanted)| wanted.is_none_or(|w| *byte == w))
}

/// Where `pattern` starts in `code`, if exactly once.
pub fn unique_masked(code: &[u8], pattern: &[Option<u8>]) -> Option<usize> {
    // Its longest run of known bytes: rarest in the code, as a rule.
    let (mut start, mut long, mut from) = (0, 0, 0);
    for (i, byte) in pattern.iter().enumerate() {
        if byte.is_none() {
            from = i + 1;
        } else if i + 1 - from > long {
            (start, long) = (from, i + 1 - from);
        }
    }
    let run: Vec<u8> = pattern[start..start + long].iter().copied().flatten().collect();
    if run.is_empty() {
        return None;
    }
    let mut found = places(code, &run).filter_map(|at| at.checked_sub(start)).filter(|&at| fits(&code[at..], pattern));
    let at = found.next()?;
    found.next().is_none().then_some(at)
}

/// Where `text` first is in `bytes`.
pub fn first(bytes: &[u8], text: &[u8]) -> Option<usize> {
    memmem::find(bytes, text)
}

/// Where a RIP-relative lea at `at` in `code` points (`code` itself at the address `base`).
pub fn lea_target(code: &[u8], base: usize, at: usize) -> Option<usize> {
    let b = code.get(at..at + 7)?;
    let rip_relative = (b[0] == 0x48 || b[0] == 0x4c) && b[1] == 0x8d && b[2] & 0xc7 == 0x05;
    rip_relative.then(|| (base + at + 7).wrapping_add_signed(i32::from_le_bytes([b[3], b[4], b[5], b[6]]) as isize))
}

/// Where in `code` (at the address `base`) the address `target` is loaded by a RIP-relative lea, each place in order.
pub fn loads(code: &[u8], base: usize, target: usize) -> impl Iterator<Item = usize> + '_ {
    // A lea's second byte: every other byte passed over a vector at a time.
    memchr::memchr_iter(0x8d, code)
        .filter_map(|at| at.checked_sub(1))
        .filter(move |&at| lea_target(code, base, at) == Some(target))
}

/// What tells one build of the game's executable from another: its PE header's stamp, checksum and size, and how much
/// code it has.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Build {
    pub stamp: u32,
    pub checksum: u32,
    pub size: u32,
    pub code: u32,
}

/// The places found in the game's executable, kept from one start to the next: what was looked for (its
/// [`key`]) and how far into the executable it was. Only ever a hint: whoever asks looks that it's still there.
pub struct Places {
    build: Build,
    file: Option<PathBuf>,
    kept: RefCell<HashMap<u64, u32>>,
    changed: std::cell::Cell<bool>,
}

/// What was looked for, as a number: a `kind` of search and what it was given.
pub fn key(kind: &str, what: impl Hash) -> u64 {
    // Fowler-Noll-Vo (64 bits), the same in every build of the plugin.
    struct Fnv(u64);
    impl Hasher for Fnv {
        fn finish(&self) -> u64 {
            self.0
        }
        fn write(&mut self, bytes: &[u8]) {
            for &byte in bytes {
                self.0 = (self.0 ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3);
            }
        }
    }
    let mut hasher = Fnv(0xcbf2_9ce4_8422_2325);
    (kind, what).hash(&mut hasher);
    hasher.finish()
}

impl Places {
    /// The places kept in `file` for `build` (none yet, or for another build: none).
    pub fn open(file: Option<PathBuf>, build: Build) -> Self {
        let text = file.as_ref().and_then(|file| std::fs::read_to_string(file).ok()).unwrap_or_default();
        let kept = RefCell::new(read(&text, build).unwrap_or_default());
        Self { build, file, kept, changed: std::cell::Cell::new(false) }
    }

    /// The place of what `key` stands for: the one kept if `still` there, else as `find` finds it now, kept.
    pub fn at(&self, key: u64, still: impl Fn(u32) -> bool, find: impl FnOnce() -> Option<u32>) -> Option<u32> {
        let kept = self.kept.borrow().get(&key).copied();
        if let Some(kept) = kept.filter(|&kept| still(kept)) {
            return Some(kept);
        }
        let found = find()?;
        self.kept.borrow_mut().insert(key, found);
        self.changed.set(true);
        Some(found)
    }

    /// Written for the next start, if anything was found anew.
    pub fn save(&self) {
        let (true, Some(file)) = (self.changed.replace(false), &self.file) else { return };
        let text = write(self.build, &self.kept.borrow());
        truckplay_shared::probe::keep_text(file, &text);
    }
}

impl Drop for Places {
    fn drop(&mut self) {
        self.save();
    }
}

fn write(build: Build, kept: &HashMap<u64, u32>) -> String {
    let Build { stamp, checksum, size, code } = build;
    let mut lines: Vec<String> = kept.iter().map(|(key, at)| format!("{key:016x} {at:x}")).collect();
    lines.sort_unstable();
    format!("game {stamp:x} {checksum:x} {size:x} {code:x}\n{}\n", lines.join("\n"))
}

fn read(text: &str, build: Build) -> Option<HashMap<u64, u32>> {
    let mut lines = text.lines();
    let hex = |field: &str| u32::from_str_radix(field, 16).ok();
    let head: Vec<u32> = lines.next()?.strip_prefix("game ")?.split(' ').map(hex).collect::<Option<_>>()?;
    let [stamp, checksum, size, code] = head[..] else { return None };
    if (Build { stamp, checksum, size, code }) != build {
        return None;
    }
    lines
        .filter(|line| !line.is_empty())
        .map(|line| {
            let (key, at) = line.split_once(' ')?;
            Some((u64::from_str_radix(key, 16).ok()?, hex(at)?))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Bytes that repeat little, always the same, with plenty of leas among them.
    fn code(len: usize) -> Vec<u8> {
        let mut state = 0x1234_5678_u32;
        let mut code: Vec<u8> = (0..len)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                (state >> 24) as u8
            })
            .collect();
        for at in (0..len.saturating_sub(16)).step_by(37) {
            code[at..at + 3].copy_from_slice(&[0x48, 0x8d, 0x05 | ((at as u8 & 7) << 3)]);
        }
        code
    }

    /// As the plugin looked before: every place compared.
    fn plainly(code: &[u8], pattern: &[Option<u8>]) -> Option<usize> {
        let mut found = code.windows(pattern.len()).enumerate().filter(|(_, w)| fits(w, pattern));
        let (at, _) = found.next()?;
        found.next().is_none().then_some(at)
    }

    #[test]
    fn a_pattern_is_found_as_by_comparing_every_place() {
        let mut code = code(200_000);
        let pattern: Vec<Option<u8>> =
            [Some(0xf3), Some(0x0f), None, None, Some(0x59), Some(0xc6), Some(0x11), None, Some(0x22)].to_vec();
        assert_eq!(unique_masked(&code, &pattern), plainly(&code, &pattern));
        for at in [0, 777, code.len() - pattern.len()] {
            let mut code = code.clone();
            for (byte, wanted) in code[at..].iter_mut().zip(&pattern) {
                *byte = wanted.unwrap_or(*byte);
            }
            assert_eq!(unique_masked(&code, &pattern), Some(at));
            assert_eq!(plainly(&code, &pattern), Some(at));
        }
        // Twice: not known which.
        for at in [1000, 5000] {
            for (byte, wanted) in code[at..].iter_mut().zip(&pattern) {
                *byte = wanted.unwrap_or(*byte);
            }
        }
        assert_eq!(unique_masked(&code, &pattern), None);
        // Overlapping itself counts as twice too.
        assert_eq!(unique_masked(&[1, 9, 1, 9, 1, 0], &[Some(1), Some(9), Some(1)]), None);
        assert_eq!(unique_masked(&[1, 2, 3], &[None, None]), None);
        assert_eq!(unique_masked(&[1, 2], &[None, Some(2), Some(3)]), None);
    }

    #[test]
    fn a_load_is_found_as_by_looking_at_every_place() {
        let mut code = code(100_000);
        let (base, target) = (0x1_4000_1000_usize, 0x1_4005_0000_usize);
        for at in [50_001_usize, 70_003] {
            code[at..at + 3].copy_from_slice(&[0x4c, 0x8d, 0x0d]);
            let to = (target as i64 - (base + at + 7) as i64) as i32;
            code[at + 3..at + 7].copy_from_slice(&to.to_le_bytes());
        }
        let every: Vec<usize> = (0..code.len()).filter(|&at| lea_target(&code, base, at) == Some(target)).collect();
        assert_eq!(every, [50_001, 70_003]);
        assert_eq!(loads(&code, base, target).collect::<Vec<_>>(), every);
        // Cut short at the end of the code: not read past.
        assert_eq!(loads(&[0x48, 0x8d, 0x05], base, target).count(), 0);
    }

    #[test]
    fn a_place_is_remembered_for_its_build_of_the_game_and_looked_for_again_once_its_gone() {
        let file = std::env::temp_dir().join(format!("truckplay-places-{}.txt", std::process::id()));
        let _ = std::fs::remove_file(&file);
        let build = Build { stamp: 0x6543_2100, checksum: 0, size: 0x1000, code: 0x800 };
        let wanted = key("masked", [Some(1u8), None]);
        let places = Places::open(Some(file.clone()), build);
        assert_eq!(places.at(wanted, |_| true, || Some(0x42)), Some(0x42), "looked for the first time");
        assert_eq!(places.at(key("masked", [Some(2u8), None]), |_| true, || None), None, "not found, not kept");
        drop(places);
        // The next start: not looked for.
        let places = Places::open(Some(file.clone()), build);
        assert_eq!(places.at(wanted, |at| at == 0x42, || panic!("looked for again")), Some(0x42));
        // Not there any more: looked for, and kept anew.
        assert_eq!(places.at(wanted, |_| false, || Some(0x43)), Some(0x43));
        drop(places);
        let places = Places::open(Some(file.clone()), build);
        assert_eq!(places.at(wanted, |_| true, || None), Some(0x43));
        // Another build of the game, or a file cut short: nothing kept.
        let other = Places::open(Some(file.clone()), Build { stamp: 1, ..build });
        assert_eq!(other.at(wanted, |_| true, || None), None);
        assert_eq!(read("game 1 2", build), None);
        assert_eq!(read("", build), None);
        let _ = std::fs::remove_file(&file);
    }

    /// Printed: how long a search through a game's code takes, before and now.
    #[test]
    #[ignore = "a measurement"]
    fn how_long_a_search_takes() {
        let code = code(30 << 20);
        let pattern: Vec<Option<u8>> =
            [Some(0xf3), Some(0x0f), Some(0x11), None, None, Some(0x59), Some(0xc6), Some(0x11), Some(0x33)].to_vec();
        let started = std::time::Instant::now();
        assert_eq!(plainly(&code, &pattern), None);
        let before = started.elapsed();
        let started = std::time::Instant::now();
        assert_eq!(unique_masked(&code, &pattern), None);
        println!("a pattern: {before:?} before, {:?} now", started.elapsed());
        let started = std::time::Instant::now();
        assert_eq!((0..code.len()).filter(|&at| lea_target(&code, 1 << 32, at) == Some(5)).count(), 0);
        let before = started.elapsed();
        let started = std::time::Instant::now();
        assert_eq!(loads(&code, 1 << 32, 5).count(), 0);
        println!("a load: {before:?} before, {:?} now", started.elapsed());
    }
}
