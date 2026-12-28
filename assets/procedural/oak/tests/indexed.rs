// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

#![cfg(all(feature = "geometry", feature = "history"))]

use osage_asset_oak::{
    OakLeaf,
    history::{Change, Input, Life},
    visible_leaf,
};
use osage_procedural::indexed_levels;
use osage_run::{Run, Stamp};

#[test]
fn both_views_preserve_leaf_geometry_when_a_winter_cut_changes_its_buffer_offset() {
    let paths = [[2, 3, 1], [3, 3, 1]];
    let views = |run: &Run<Life>| {
        let surfaces: Vec<_> = paths
            .iter()
            .filter_map(|path| visible_leaf(run, path, 4))
            .map(|blade| OakLeaf::from_lineage(blade.lineage))
            .collect();
        if surfaces.is_empty() {
            return None;
        }
        let selections: Vec<_> = (0..surfaces.len()).flat_map(|i| [(i, 0), (i, 3)]).collect();
        indexed_levels(&surfaces, &selections, usize::MAX, usize::MAX)
    };
    let at = |tick, change| Input { stamp: Stamp { tick, phase: 0 }, change };
    let mut run = Run::new(1, Life { seed: 1253, version: 1 });
    let spring = run.checkpoint();
    let survivor = visible_leaf(&run, &paths[1], 4).unwrap();
    let before = views(&run).unwrap();
    assert_eq!(before.draws().len(), 4);
    assert_eq!(before.draws()[2].base_vertex, before.draws()[3].base_vertex);
    assert_ne!(before.draws()[2].base_vertex, 0);

    run.advance(at(1, Change::Sleep)).unwrap();
    assert!(views(&run).is_none());
    run.advance(at(2, Change::Cut(vec![2]))).unwrap();
    run.advance(at(3, Change::Wake)).unwrap();

    // The same organ now occupies the first range in both the live and replayed batch.
    let replay = run.restore(&spring, run.cut()).unwrap();
    for history in [&run, &replay] {
        assert!(visible_leaf(history, &paths[0], 4).is_none());
        assert_eq!(visible_leaf(history, &paths[1], 4), Some(survivor));
        let after = views(history).unwrap();
        assert_eq!(after.draws().len(), 2);
        assert!(after.resident_bytes() < before.resident_bytes());
        for i in 0..2 {
            assert_eq!(after.draws()[i].base_vertex, 0);
            assert_eq!(after.draw(i).unwrap(), before.draw(i + 2).unwrap());
        }
        assert_eq!(history.cut(), 3);
    }
}
