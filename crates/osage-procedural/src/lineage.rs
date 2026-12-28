// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Reproducible visual variation along a path of persistent slots (D-1253).

/// A seed for one part of a procedural object. Keep the path separately
/// for edits, since different paths can produce the same seed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Lineage(u64);

impl Lineage {
    /// Start with the object's original seed.
    pub const fn root(seed: u64) -> Self {
        Self(seed)
    }

    /// Derive a child without consuming any of its siblings' randomness.
    /// Give each kind of part a stable domain and each child a stable slot
    /// within that domain on its parent. Keep gaps when pruning children.
    #[must_use]
    pub fn child(self, domain: u32, slot: u32) -> Self {
        // Mix the parent first so a change of slot cannot simply cancel
        // the same bit change in a sequentially assigned parent seed.
        let parent = mix(self.0.wrapping_add(0x9e37_79b9_7f4a_7c15));
        let address = (u64::from(domain) << 32) | u64::from(slot);
        Self(mix(parent ^ address))
    }

    /// Seed a local stream of visual choices, for example with Dice.
    pub fn seed(self) -> u64 {
        self.0
    }
}

// SplitMix64 finalizer. Wrapping arithmetic fixes the result on every target.
fn mix(value: u64) -> u64 {
    let a = (value ^ (value >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    let b = (a ^ (a >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    b ^ (b >> 31)
}

#[cfg(test)]
mod tests {
    use super::*;

    const BRANCH: u32 = 1;
    const LEAF: u32 = 2;
    const TREE: Lineage = Lineage::root(0x0123_4567_89ab_cdef);

    #[test]
    fn version_one_seeds_are_stable_across_builds() {
        let branch = TREE.child(BRANCH, 7);
        let leaf = branch.child(LEAF, 127);
        assert_eq!(TREE.seed(), 0x0123_4567_89ab_cdef);
        assert_eq!(branch.seed(), 0x55f1_47f9_8f47_dd30);
        assert_eq!(leaf.seed(), 0x3715_a55e_80a6_5f50);
        assert_eq!(leaf.child(3, 0).seed(), 0x67ed_5c61_efb7_5b99);
        assert_eq!(Lineage::root(0).child(0, 0).seed(), 0x4821_8226_ff3c_d4bf);
        assert_eq!(Lineage::root(u64::MAX).child(u32::MAX, u32::MAX).seed(), 0x4650_bc0e_b331_2e23);
    }

    #[test]
    fn domains_slots_and_ancestors_affect_the_leaf() {
        assert_ne!(TREE.child(BRANCH, 7), TREE.child(LEAF, 7));
        assert_ne!(TREE.child(1, 2), TREE.child(2, 1));
        assert_ne!(TREE.child(0, u32::MAX), TREE.child(u32::MAX, 0));
        assert_ne!(TREE.child(BRANCH, 7).child(LEAF, 4), TREE.child(BRANCH, 8).child(LEAF, 4));
        assert_ne!(TREE.child(BRANCH, 7).child(LEAF, 4), TREE.child(LEAF, 4).child(BRANCH, 7));
    }

    #[test]
    fn pruning_or_visiting_in_reverse_preserves_the_surviving_leaves() {
        let leaves = |branch| [0, 1, 2, 3].map(|slot| TREE.child(BRANCH, branch).child(LEAF, slot));
        let full = [0, 1, 2, 3].map(leaves);
        for branch in [3, 1] {
            for slot in [2, 0] {
                let part = TREE.child(BRANCH, branch).child(LEAF, slot);
                assert_eq!(part, full[branch as usize][slot as usize]);
            }
        }
    }
}
