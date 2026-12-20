//! Deterministic SplitMix64 PRNG with named per-event streams.
//!
//! Each random draw is keyed by `(root_seed, stream_name, logical_occurrence)` so that
//! evaluating sibling branches in any order (`[A, B, C]` vs `[C, B, A]`) or taking a
//! different number of internal draws in one branch never shifts unrelated streams
//! (e.g. exogenous outages or deadline arrivals).

use serde::{Deserialize, Serialize};

/// Stable 64-bit FNV-1a hash (platform- and Rust-version-independent).
pub fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// Canonical SplitMix64 generator.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitMix64 {
    state: u64,
}

impl SplitMix64 {
    pub fn new(seed: u64) -> Self {
        Self { state: seed }
    }

    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }

    /// Uniform float in `[0.0, 1.0)`.
    pub fn next_f64(&mut self) -> f64 {
        ((self.next_u64() >> 11) as f64) * (1.0 / ((1u64 << 53) as f64))
    }

    pub fn bernoulli(&mut self, p: f64) -> bool {
        self.next_f64() < p.clamp(0.0, 1.0)
    }
}

/// Derive an independent SplitMix64 stream from `(root_seed, stream_name, logical_occurrence)`.
pub fn named_stream(root_seed: u64, stream_name: &str, logical_occurrence: u64) -> SplitMix64 {
    let mut mixed = root_seed ^ fnv1a_64(stream_name.as_bytes());
    mixed = mixed.wrapping_add(logical_occurrence.wrapping_mul(0x9e3779b97f4a7c15));
    let mut rng = SplitMix64::new(mixed);
    // Warm up one step so adjacent occurrences decorrelate cleanly.
    let _ = rng.next_u64();
    rng
}
