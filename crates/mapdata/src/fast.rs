//! The maps and sets the map's builder looks things up in: the standard library's, with a quick hash of their keys
//! (ids, grid cells, indices). Its own hash guards against keys chosen to collide, at several times the time, in loops
//! run many millions of times a build; the game's files choose nothing.

use std::hash::{BuildHasherDefault, Hasher};

pub type HashMap<K, V> = std::collections::HashMap<K, V, BuildHasherDefault<Quick>>;
pub type HashSet<K> = std::collections::HashSet<K, BuildHasherDefault<Quick>>;

/// A hash made by multiplying (as rustc's own).
#[derive(Clone, Copy, Default)]
pub struct Quick(u64);

const BY: u64 = 0xf135_7aea_2e62_a9c5;

impl Quick {
    #[inline]
    fn add(&mut self, word: u64) {
        self.0 = (self.0.wrapping_add(word)).wrapping_mul(BY);
    }
}

impl Hasher for Quick {
    #[inline]
    fn finish(&self) -> u64 {
        // Folded: the high half of a product is mixed by every bit under it, the low half by none over it, and the
        // table takes a key's place from the low bits.
        let whole = u128::from(self.0) * u128::from(0x9e37_79b9_7f4a_7c15_u64);
        (whole >> 64) as u64 ^ whole as u64
    }

    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        for chunk in bytes.chunks(8) {
            let mut word = [0u8; 8];
            word[..chunk.len()].copy_from_slice(chunk);
            self.0 = self.0.rotate_left(5);
            self.add(u64::from_le_bytes(word));
        }
        self.add(bytes.len() as u64);
    }

    #[inline]
    fn write_u8(&mut self, n: u8) {
        self.add(u64::from(n));
    }

    #[inline]
    fn write_u16(&mut self, n: u16) {
        self.add(u64::from(n));
    }

    #[inline]
    fn write_u32(&mut self, n: u32) {
        self.add(u64::from(n));
    }

    #[inline]
    fn write_u64(&mut self, n: u64) {
        self.add(n);
    }

    #[inline]
    fn write_usize(&mut self, n: usize) {
        self.add(n as u64);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::hash::Hash;

    fn hash(key: impl Hash) -> u64 {
        let mut hasher = Quick::default();
        key.hash(&mut hasher);
        hasher.finish()
    }

    /// Neighbouring cells, ids that differ in a bit and names spread over a table's places.
    #[test]
    fn keys_like_the_maps_spread_out() {
        let places = |hashes: Vec<u64>| {
            let count = hashes.len();
            let mut taken = std::collections::HashMap::<u64, usize>::new();
            for hash in hashes {
                *taken.entry(hash & 0xffff).or_default() += 1;
            }
            assert!(taken.len() * 2 > count, "{} places for {count}", taken.len());
            assert!(taken.values().all(|&n| n <= 12), "{:?} at one place", taken.values().max());
        };
        places((-90..90).flat_map(|x| (-90..90).map(move |z| hash((x, z)))).collect());
        places((0..30_000u64).map(|i| hash(i << 32)).collect());
        places((0..30_000u64).map(|i| hash(i << 48 | i)).collect());
        places((0..30_000u32).map(|i| hash(format!("/model/{i}.pmd"))).collect());
        assert_ne!(hash("ab"), hash("ab\0"));
    }
}
