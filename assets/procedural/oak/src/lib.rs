// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A versioned source asset. The rendering engine has no dependency on this crate.
//! A regional host can choose history alone, and a viewer geometry alone.

/// Shape and development share a versioned set of attachment slots.
#[cfg(any(feature = "history", feature = "geometry"))]
const BUDS: [u32; 4] = [8, 6, 5, 9];

#[cfg(feature = "history")]
pub mod history;

#[cfg(feature = "geometry")]
mod oak;
#[cfg(feature = "geometry")]
mod oak_leaf;

#[cfg(feature = "geometry")]
pub use oak::{Oak, OakBlade, OakBranch};
#[cfg(feature = "geometry")]
pub use oak_leaf::OakLeaf;

#[cfg(feature = "geometry")]
impl osage_procedural::Generator for OakBranch {
    type Output = osage_procedural::Shape;

    fn cost(&self, detail: u8) -> Option<usize> {
        self.triangles(detail)
    }

    fn generate(&self, detail: u8) -> Option<Self::Output> {
        self.sweep(detail)
    }
}

#[cfg(feature = "geometry")]
impl osage_procedural::Generator for OakLeaf {
    type Output = bevy::prelude::Mesh;

    fn cost(&self, detail: u8) -> Option<usize> {
        self.triangles(detail)
    }

    fn generate(&self, detail: u8) -> Option<Self::Output> {
        self.mesh(detail)
    }
}

#[cfg(all(test, feature = "geometry"))]
mod tests {
    use super::*;
    use osage_procedural::generate_within;

    #[test]
    fn one_budget_can_build_an_axis_and_refine_a_stable_leaf() {
        let asset = Oak::from_seed(1253);
        let path = [2, 3, 1];
        let axis = asset.branch(&path).unwrap();
        let blade = axis.leaf(4).unwrap();
        let profile = OakLeaf::from_lineage(blade.lineage);
        let mut budget = axis.triangles(0).unwrap() + profile.triangles(2).unwrap();
        let wood = generate_within(&axis, 0, &mut budget).unwrap();
        let leaf = generate_within(&profile, OakLeaf::MAX_DETAIL, &mut budget).unwrap();
        assert_eq!(leaf.detail, 2);
        assert_eq!(budget, 0);
        assert_eq!(wood.triangles * 3, wood.geometry.indices().len());
        assert_eq!(leaf.triangles * 3, leaf.geometry.indices().unwrap().len());
        assert_eq!(asset.leaf(&path, 4), Some(blade));
    }
}

/// Resolve the part visible at a journal cut. The caller can send just
/// this product to a viewer. The private journal stays on the authority.
#[cfg(all(feature = "history", feature = "geometry"))]
pub fn visible_branch(run: &osage_run::Run<history::Life>, path: &[u32]) -> Option<OakBranch> {
    let model = run.model();
    if model.version != 1 || !run.state().supports(path) {
        return None;
    }
    Oak::from_seed(model.seed).branch(path)
}

/// The illustrative deciduous asset sheds its canopy during dormancy.
/// A cut or dead axis cannot generate new leaves.
#[cfg(all(feature = "history", feature = "geometry"))]
pub fn visible_leaf(run: &osage_run::Run<history::Life>, path: &[u32], slot: u32) -> Option<OakBlade> {
    if run.state().stage() != history::Stage::Growing {
        return None;
    }
    visible_branch(run, path)?.leaf(slot)
}

#[cfg(all(test, feature = "history", feature = "geometry"))]
mod development {
    use super::{history::*, *};
    use osage_run::{Run, Stamp};
    #[test]
    fn one_cut_changes_the_model_only_on_its_own_timeline() {
        let path = [2, 3, 1];
        let event = |tick, change| Input { stamp: Stamp { tick, phase: 0 }, change };
        let mut original = Run::new(1, Life { seed: 1253, version: 1 });
        let blade = visible_leaf(&original, &path, 4).unwrap();
        let initial = original.checkpoint();
        original.advance(event(1, Change::Sleep)).unwrap();
        assert!(visible_leaf(&original, &path, 4).is_none());
        let wood = visible_branch(&original, &path).unwrap();
        let cut = original.fork(2, "lost limb", event(2, Change::Cut(vec![2]))).unwrap();
        assert!(visible_branch(&cut, &path).is_none());
        assert_eq!(visible_branch(&cut, &[3]), visible_branch(&original, &[3]));
        original.advance(event(2, Change::Wake)).unwrap();
        assert_eq!(visible_leaf(&original, &path, 4), Some(blade));
        let before = original.cut();
        original.advance(event(3, Change::Die)).unwrap();
        assert_eq!(visible_branch(&original, &path), Some(wood));
        assert!(visible_leaf(&original, &path, 4).is_none());
        let replay = original.restore(&initial, before).unwrap();
        assert_eq!(visible_leaf(&replay, &path, 4), Some(blade));
        assert_eq!(original.cut(), before + 1);
        let other = Run::new(4, Life { seed: 1253, version: 99 });
        assert!(visible_branch(&other, &[]).is_none());
    }
}
