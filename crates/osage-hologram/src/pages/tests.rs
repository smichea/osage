// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::source::Library;
use super::*;
use crate::Framing;
use osage_hologram_stream::Tiling;

pub(super) fn fixture() -> Framing {
    Framing {
        centre: [0.; 3],
        radius: 12.,
        aspect: 0.5,
        grid: [-12., 27., 3., -9., 0., 3.],
        at: [15., 3., -2., 0., 0., 0., 1.],
    }
}

#[test]
fn rejects_invalid_metadata_before_allocating_axes() {
    for (index, value) in [(2, 0.), (2, f32::NAN), (1, 182.), (5, -3.), (4, 90.), (2, 1e-10)] {
        let mut bad = fixture();
        bad.grid[index] = value;
        assert!(Index::new(bad, None).is_err());
    }
    let mut bad = fixture();
    bad.at[6] = 0.;
    assert!(Index::new(bad, None).is_err());
}

#[test]
fn block_is_local_to_the_rotated_plot_and_clips_at_both_edges() {
    for turn in [0., 1.2, -1.9] {
        let mut frame = fixture();
        frame.at[3..].copy_from_slice(&Quat::from_rotation_y(turn).to_array());
        let t = frame.transform();
        let index = Index::new(frame, None).unwrap();
        assert_eq!(index.select(t.translation), None);
        assert_eq!(index.select(t.transform_point(Vec3::new(-23., -18., 100.))), Some(Block { row: 0, column: 0 }));
        let block = index.select(t.transform_point(Vec3::new(52., 2., 100.))).unwrap();
        assert_eq!(block, Block { row: 1, column: 3 });
        let clipped = index.page(block).unwrap();
        assert_eq!(clipped.grid.azimuths, [24., 27.]);
        assert_eq!(clipped.grid.elevations, [-3., 0.]);
        assert_eq!(clipped.order, [(2, 12), (2, 13), (3, 13), (3, 12)]);
        assert!(index.page(Block { row: 2, column: 3 }).is_err());
    }
}

#[test]
fn local_decode_and_residency_have_independent_limits() {
    let idx = Index::new(fixture(), None).unwrap();
    let page = idx.page(Block { row: 0, column: 0 }).unwrap();
    assert_eq!(page.order.len(), 8);
    let costs = 8 * 2048 * 1160 * 12;
    assert_eq!(page.factor([2048, 1160], costs).unwrap(), 1);
    assert_eq!(page.factor([2048, 1160], costs - 1).unwrap(), 2);
    assert_eq!(page.factor([2048, 1160], costs / 4 - 1).unwrap(), 4);
    assert!(page.factor([2048, 1160], costs / 16 - 1).is_err());
    for invalid in [[0, 0], [u32::MAX, 4], [4096, 4096]] {
        assert!(page.factor(invalid, usize::MAX).is_err());
    }
}

#[test]
fn unsupported_views_cannot_request_or_keep_an_edge_page() {
    let mut frame = fixture();
    frame.at[3..].copy_from_slice(&Quat::from_rotation_y(1.9).to_array());
    let t = frame.transform();
    let eye = |az: f32, el: f32| {
        let (s, c) = az.to_radians().sin_cos();
        t.transform_point(100. * Vec3::new(s, el.to_radians().tan(), c))
    };
    let index = Arc::new(Index::new(frame.clone(), None).unwrap());
    let camera = Entity::PLACEHOLDER;
    let mut plot = Collection::disk(PathBuf::new()).plot("cell".into(), t.translation, 12., 300.);
    let allowance = 64 << 20;
    let block = index.select(eye(0., 1.49)).unwrap();
    plot.index = Some(index);
    plot.live = Some(Live { camera, child: camera, block, allowance });
    assert!(plot.current(camera, eye(0., 1.49), allowance));
    for (az, el) in [(-13.51, 0.), (28.51, 0.), (0., -10.51), (0., 1.51), (0., 16.), (170., 0.)] {
        let here = eye(az, el);
        assert!(!plot.useful(here, allowance, true));
        assert!(!plot.current(camera, here, allowance));
        assert!(!plot.wanted(here, allowance));
    }

    // An arbitrary step in a one-sample direction cannot admit every view.
    frame.grid = [0., 0., 90., 0., 0., 90.];
    let single = Index::new(frame, None).unwrap();
    assert!(single.select(eye(2.99, -2.99)).is_some());
    assert!(single.select(eye(3.01, 0.)).is_none());
    assert!(single.select(eye(0., -3.01)).is_none());
}

#[test]
fn interest_changes_without_retaining_the_entire_source() {
    let mut world = World::new();
    let library = Collection::disk(PathBuf::new());
    let mut plot = library.plot("cell".into(), Vec3::ZERO, 12., 100.);
    let first = Vec3::new(0., 3., 90.);
    let second = Vec3::new(45., 3., 80.);
    let idx = Arc::new(Index::new(fixture(), None).unwrap());
    let block = idx.select(first).unwrap();
    let budget = 64 << 20;
    assert!(plot.wanted(first, budget));
    plot.index = Some(idx);
    plot.live =
        Some(Live { child: world.spawn_empty().id(), camera: world.spawn_empty().id(), block, allowance: budget });
    assert!(!plot.wanted(first, budget));
    assert!(plot.wanted(second, budget));
    assert!(plot.wanted(first, budget / 2));
    plot.withdraw(&mut world.commands());
    world.flush();
    assert!(plot.wanted(first, budget));
    assert!(plot.child().is_none());
}

#[test]
fn server_directory_never_queues_missing_or_unsafe_names() {
    let set = Arc::new(source::Directory::default());
    let library = Library::Server { address: "".into(), folder: "woods".into(), names: set.clone() };
    assert!(library.listed("a"));
    set.load(|| Ok(b"a\n../bad\n".to_vec())).unwrap();
    assert!(!library.listed("../bad"));
    assert!(library.listed("a"));
    assert!(!library.listed("b"));
    assert!(library.read("b", Vec3::Z, None, 1, &mut Work::default()).unwrap().is_none());
    assert!(library.read("../a", Vec3::Z, None, 1, &mut Work::default()).is_err());
}

#[test]
fn packed_tiling_must_be_affordable_and_nonzero() {
    let frame = fixture();
    let mut packed = osage_hologram_stream::Packed {
        centre: frame.centre,
        grid: frame.grid,
        at: frame.at,
        radius: frame.radius,
        aspect: frame.aspect,
        tiling: Tiling::default(),
        size: [2048, 1160],
        series: vec![],
        bytes: default(),
    };
    assert!(Index::new(frame.clone(), Some(packed.clone())).is_ok());
    for (rows, columns) in [(0, 1), (1, 0), (4, 4), (u16::MAX, 1)] {
        packed.tiling = Tiling { rows, columns };
        assert!(Index::new(frame.clone(), Some(packed.clone())).is_err());
    }
}

#[test]
fn never_retire_the_base_after_a_cut_or_removal() {
    let mut world = World::new();
    let mut plot = Collection::disk(PathBuf::new()).plot("cell".into(), Vec3::ZERO, 12., 150.);
    let first = Vec3::new(0., 3., 90.);
    let camera = world.spawn_empty().id();
    let owner = world.spawn_empty().id();
    let child = world.spawn(ChildOf(owner)).id();
    let idx = Arc::new(Index::new(fixture(), None).unwrap());
    let block = idx.select(first).unwrap();
    plot.index = Some(idx);
    plot.live = Some(Live { camera, child, block, allowance: 1000 });
    assert!(plot.current(camera, first, 1000));
    assert!(!plot.current(owner, first, 1000));
    assert!(!plot.current(camera, first, 999));
    assert!(!plot.current(camera, Vec3::new(100., 3., 80.), 1000));
    assert!(!plot.current(camera, Vec3::new(15., 3., -2.), 1000));
    world.entity_mut(owner).insert((plot, osage_props::WoodReady(child)));
    world.entity_mut(owner).remove::<Paged>();
    world.flush();
    assert!(world.get::<osage_props::WoodReady>(owner).is_none());
    assert!(world.get_entity(child).is_err());
}

#[test]
fn inside_or_oversized_plot_keeps_metadata_until_demand_changes() {
    let frame = fixture();
    let t = frame.transform();
    let packed = osage_hologram_stream::Packed {
        centre: frame.centre,
        grid: frame.grid,
        at: frame.at,
        radius: frame.radius,
        aspect: frame.aspect,
        tiling: Tiling::default(),
        size: [2048, 1160],
        series: vec![],
        bytes: default(),
    };
    let idx = Arc::new(Index::new(frame, Some(packed)).unwrap());
    let outside = t.transform_point(Vec3::new(-19., -14., 100.));
    let min = 12 * 2048 * 1160 * 12 / 16;
    assert!(idx.admit(outside, min).is_some());
    assert!(idx.admit(outside, min - 1).is_none());
    assert!(idx.admit(t.translation, usize::MAX).is_none());
    let mut plot = Collection::disk(PathBuf::new()).plot("cell".into(), t.translation, 12., 1000.);
    plot.index = Some(idx);
    assert!(!plot.wanted(t.translation, min));
    assert!(!plot.wanted(outside, min - 1));
    assert!(plot.wanted(outside, min));
    assert!(!plot.useful(outside, min, false));
    assert!(plot.useful(outside, min, true));
    assert!(plot.useful(outside, min * 16, false));
    let block = plot.index.as_ref().unwrap().select(outside).unwrap();
    plot.live = Some(Live { camera: Entity::PLACEHOLDER, child: Entity::PLACEHOLDER, block, allowance: min });
    assert!(plot.useful(outside, min, false));
    assert!(!plot.useful(t.transform_point(Vec3::new(52., 2., 100.)), min, false));
    assert_eq!(plot.failures, 0);
}

#[test]
fn only_lit_masked_directional_pages_test_the_recovered_depth() {
    let mut h = fixture().hologram("cell");
    let ordinary = material_of(&h, default());
    let page = page_material(&h, default());
    let at_hit = |m: &HologramMaterial| crate::ViewKey::from(&m.extension).page_depth;
    assert!(!at_hit(&ordinary));
    assert!(at_hit(&page));
    assert_eq!(page.base.diffuse_transmission, 0.);
    h.flat = true;
    assert!(!at_hit(&page_material(&h, default())));
    h.flat = false;
    h.masked = false;
    assert!(!at_hit(&page_material(&h, default())));
    h.masked = true;
    h.lit = false;
    assert!(!at_hit(&page_material(&h, default())));
}

#[test]
fn motion_defers_large_images_until_the_same_view_has_settled() {
    let mut world = World::new();
    let a = world.spawn_empty().id();
    let b = world.spawn_empty().id();
    let mut travel = Travel::default();
    assert!(!travel.settled(a, Vec3::ZERO, Vec3::Z, 1.));
    assert!(!travel.settled(a, Vec3::X * 0.1, Vec3::Z, 1.2));
    assert!(!travel.settled(a, Vec3::X * 0.21, Vec3::Z, 1.5));
    assert!(travel.settled(a, Vec3::X * 0.22, Vec3::Z, 2.));
    assert!(!travel.settled(a, Vec3::X * 0.22, Vec3::X, 2.1));
    assert!(!travel.settled(b, Vec3::X * 0.22, Vec3::X, 2.9));
    assert!(travel.settled(b, Vec3::X * 0.22, Vec3::X, 3.4));
    assert!(!travel.settled(b, Vec3::X * 0.22, Vec3::X, 0.));
}
