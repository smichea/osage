// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Reproducible visual variation for individual particle emissions.
//!
//! Use the same addresses for the particles that survive a change of
//! detail. For example, emit ordinal 0 on both tiers and add 1 and 2
//! when there is room. Each draw is independent of traversal, pool
//! reuse and the number of draws made for another effect.

use bevy::prelude::{Component, Vec3};
use osage_procedural::Lineage;

/// A stable source seed supplied by the world. Use distinct values for
/// sources that should vary independently. Keep the same seed across
/// changes of model, material or local render entity.
#[derive(Component, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Emitter(pub u64);

/// The emissions from one source at one logical step.
#[derive(Clone, Copy, Debug)]
pub struct Emission(Lineage);

/// Stateless samples for a single particle.
#[derive(Clone, Copy, Debug)]
pub struct ParticleSamples {
    outlet: Lineage,
    ordinal: u32,
}

impl Emitter {
    /// Use a step from the effect's timeline. For cross-tier replay
    /// the caller must supply the same step even if a draw is skipped.
    pub fn at(self, step: u64) -> Emission {
        Emission(Lineage::root(self.0).child((step >> 32) as u32, step as u32))
    }
}

impl Emission {
    /// Identify an effect, its outlet and a particle within the burst.
    /// Use stable slots, e.g. left and right wheel, even when only
    /// one of them emits. Samples do not encode unique identities.
    pub fn particle(self, family: u32, outlet: u32, ordinal: u32) -> ParticleSamples {
        ParticleSamples { outlet: self.0.child(family, outlet), ordinal }
    }
}

impl ParticleSamples {
    /// A repeatable value in [0, 1). Reserve a channel for each
    /// independent choice. Only 24 bits are needed for an exact f32.
    pub fn unit(self, channel: u32) -> f32 {
        let bits = self.outlet.child(self.ordinal, channel).seed();
        (bits >> 40) as f32 * (1.0 / 16_777_216.0)
    }

    /// Independent offsets in a cube with the given half-width.
    /// Uses channels 0 through 2. Use 3 and above for other choices.
    pub fn spread(self, half_width: f32) -> Vec3 {
        (Vec3::new(self.unit(0), self.unit(1), self.unit(2)) * 2.0 - Vec3::ONE) * half_width
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sample_addresses_are_stable_across_builds() {
        let burst = Emitter(0x1_0000_0007).at(0x2_0000_012c).particle(2, 1, 3);
        let codes = [0, 1, 2, 3, 4].map(|i| (burst.unit(i) * 16_777_216.0) as u32);
        assert_eq!(codes, [13_619_643, 12_718_860, 4_787_391, 9_311_637, 7_153_685]);
    }

    #[test]
    fn dropping_siblings_and_reordering_sources_leave_each_sample_intact() {
        let draw = |source: u64, step: u64, family: u32, outlet: u32, ordinal: u32| {
            let p = Emitter(source).at(step).particle(family, outlet, ordinal);
            (p.spread(0.5), p.unit(3))
        };
        let mut full = Vec::new();
        for src in [7, 0x1_0000_0007] {
            for step in [300, 0x1_0000_012c] {
                for family in 0..3 {
                    for outlet in 0..2 {
                        for i in 0..4 {
                            let (v, t) = draw(src, step, family, outlet, i);
                            assert!(v.abs().max_element() <= 0.5 && (0.0..1.0).contains(&t));
                            full.push(((src, step, family, outlet, i), (v, t)));
                        }
                    }
                }
            }
        }
        for (index, &((src, step, family, outlet, i), expected)) in full.iter().enumerate().rev() {
            assert!(full[..index].iter().all(|other| other.1 != expected));
            if family != 1 && i < 2 {
                let p = Emitter(src).at(step).particle(family, outlet, i);
                let t = p.unit(3);
                assert_eq!((p.spread(0.5), t), expected);
            }
        }
    }
}
