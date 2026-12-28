// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Compare the same resident buffers, projected error and recorded poses.
//! Read back before timing. Each timed draw waits for device completion.

use super::{Draws, Gpu, GpuIndexedBatch, Layout, Mat4, N, Path, Target, Tier, Tree, indexed_levels, words};
use bevy::math::{UVec2, Vec3};
use osage_procedural::detail::{Choice, Request, ResidentLevels, ViewBudget, ViewPlanner};
use osage_render::detail::{DetailBox, Projection, VertexOrigin};
use std::time::Instant;

const HIGH: usize = 20143;
const LOW: usize = 6500;

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Original,
    Visible,
    Shared,
    Independent,
}

#[derive(Clone, Copy)]
struct Case(&'static str, Mode, usize);

const fn cap(replacements: usize) -> usize {
    N * LOW + replacements * (HIGH - LOW)
}

const CASES: [Case; 7] = [
    Case("original", Mode::Original, cap(N)),
    Case("visible", Mode::Visible, cap(N)),
    Case("shared2", Mode::Shared, cap(2)),
    Case("view2", Mode::Independent, cap(2)),
    Case("shared7", Mode::Shared, cap(7)),
    Case("view7", Mode::Independent, cap(7)),
    Case("pixels", Mode::Independent, cap(N)),
];

struct Scene {
    bounds: DetailBox,
    levels: ResidentLevels,
    geometry: GpuIndexedBatch,
    origin: VertexOrigin,
}

impl Scene {
    fn new(gpu: &Gpu, dir: &Path, mut tree: Tree) -> Self {
        let level = words::<1>(&dir.join("level.bin"), 1 + LOW * 3);
        let error = f32::from_bits(level[0][0]);
        tree.reduced = level[1..].as_flattened().as_chunks::<3>().0.to_vec();
        let mut source = tree.triangles.iter();
        assert!(tree.reduced.iter().all(|face| source.any(|t| t == face)));
        let mut min = Vec3::splat(f32::INFINITY);
        let mut max = -min;
        for vertex in &tree.vertices {
            let p = Vec3::from_slice(vertex);
            min = min.min(p);
            max = max.max(p);
        }
        let bounds = DetailBox::new(min, max).unwrap();
        let batch = indexed_levels(&[tree], &[(0, 1), (0, 0)], usize::MAX, HIGH + LOW).unwrap();
        let geometry = GpuIndexedBatch::upload(&gpu.device, &batch).unwrap();
        let levels = ResidentLevels::indexed(geometry.draws(), [(0, 0.), (1, f64::from(error))]).unwrap();
        assert_eq!(geometry.buffer_bytes(), 904656 + 12 * LOW as u64);
        let origin = if gpu.base_vertex { VertexOrigin::Batch } else { VertexOrigin::Source };
        eprintln!("detail bytes={} deviation={error} caps={},{}", geometry.buffer_bytes(), cap(2), cap(7));
        Self { bounds, levels, geometry, origin }
    }
}

#[derive(Default)]
struct Frame {
    planner: ViewPlanner,
    transforms: Vec<[f32; 16]>,
    choices: Vec<Choice>,
}

impl Frame {
    fn prepare(&mut self, scene: &Scene, view: &[[f32; 16]; N], size: UVec2, case: Case) {
        self.transforms.clear();
        self.choices.clear();
        let mut requests = [Request { levels: &scene.levels, pixels_per_unit: 0., previous: None }; N];
        for m in view {
            let density = if case.1 == Mode::Original {
                0.
            } else {
                match scene.bounds.project(Mat4::from_cols_array(m), size).unwrap() {
                    Projection::Outside => continue,
                    Projection::Visible { pixels_per_unit } => pixels_per_unit,
                }
            };
            requests[self.transforms.len()].pixels_per_unit = density;
            self.transforms.push(*m);
        }
        let requests = &requests[..self.transforms.len()];
        match case.1 {
            Mode::Original | Mode::Visible => {
                self.choices.resize(requests.len(), Choice { key: 0, triangles: HIGH, error_px: 0. });
            }
            Mode::Shared => {
                let [low, high] = scene.levels.levels() else { unreachable!() };
                let fits = high.triangles * requests.len() <= case.2;
                let needed = requests.iter().any(|r| r.pixels_per_unit * low.error > 1.);
                let level = if fits && needed { high } else { low };
                self.choices.extend(requests.iter().map(|r| Choice {
                    key: level.key,
                    triangles: level.triangles,
                    error_px: if level.error == 0. { 0. } else { r.pixels_per_unit * level.error },
                }));
            }
            Mode::Independent => {
                let budget = ViewBudget { triangles: case.2, target_px: 1., retention: 1. };
                self.choices.extend_from_slice(self.planner.select(requests, budget).unwrap().choices);
            }
        }
    }

    fn draw(&self, scene: &Scene, target: &Target) {
        target.draw(&self.transforms, Draws::Selected(&scene.geometry, &self.choices, scene.origin));
    }
}

fn compare(reference: &[u8], pixels: &[u8]) -> [u64; 5] {
    assert_eq!(reference.len(), pixels.len());
    let (mut changed, mut union, mut xor, mut sum, mut peak) = (0, 0, 0, 0, 0);
    for (a, b) in reference.as_chunks::<4>().0.iter().zip(pixels.as_chunks::<4>().0) {
        let (covered_a, covered_b) = (a[..3] != [0; 3], b[..3] != [0; 3]);
        changed += u64::from(a != b);
        union += u64::from(covered_a || covered_b);
        xor += u64::from(covered_a != covered_b);
        if a != b {
            for k in 0..3 {
                let delta = u64::from(a[k].abs_diff(b[k]));
                sum += delta;
                peak = peak.max(delta);
            }
        }
    }
    [changed, union, xor, sum, peak]
}

pub(super) fn run(gpu: &Gpu, dir: &Path, tree: Tree, views: &[[[f32; 16]; N]]) {
    let scene = Scene::new(gpu, dir, tree);
    let mut frame = Frame::default();
    println!(
        "height,station,case,placements,triangles,draws,worst_px,changed,union,xor,sum_rgb,peak,round,plan_ns,total_ns"
    );
    for tier in [Tier::T1, Tier::T2, Tier::T3] {
        let (width, height) = tier.bench_resolution();
        let size = UVec2::new(width, height);
        let target = Target::new(gpu, Layout::Tree, width, height, N);
        let mut rows = Vec::new();
        let mut visible = 0;
        for (station, view) in views.iter().enumerate() {
            target.draw(view, Draws::Instanced(&scene.geometry));
            let reference = target.pixels();
            let mut cases = Vec::new();
            for case in CASES {
                frame.prepare(&scene, view, size, case);
                frame.draw(&scene, &target);
                let pixels = target.pixels();
                let choices = &frame.choices;
                let [changed, union, xor, sum, peak] = compare(&reference, &pixels);
                if matches!(case.1, Mode::Original | Mode::Visible) {
                    assert!(pixels == reference, "full geometry changed at {height} station {station}");
                    visible += usize::from(case.1 == Mode::Visible && union != 0);
                } else {
                    target.draw(&frame.transforms, Draws::Individual(&scene.geometry, choices));
                    assert!(pixels == target.pixels(), "grouping changed station {station}");
                    target.draw(&frame.transforms, Draws::Selected(&scene.geometry, choices, VertexOrigin::Source));
                    assert!(pixels == target.pixels(), "local indices changed station {station}");
                }
                let triangles: usize = choices.iter().map(|c| c.triangles).sum();
                let draws = choices.chunk_by(|a, b| a.key == b.key).count();
                let worst = choices.iter().map(|c| c.error_px).fold(0., f64::max);
                assert!(triangles <= case.2);
                cases.push(format!(
                    "{height},{station},{},{},{triangles},{draws},{worst},{changed},{union},{xor},{sum},{peak}",
                    case.0,
                    choices.len()
                ));
            }
            rows.push(cases);
        }
        assert!(visible > 0);
        eprintln!("{width}x{height} checked={} nonempty={visible}", views.len());
        // Rotate the seven arms through all positions in each station's order.
        for round in 0..CASES.len() {
            for (i, view) in views.iter().enumerate() {
                for step in 0..CASES.len() {
                    let k = (step + round + i) % CASES.len();
                    let start = Instant::now();
                    frame.prepare(&scene, view, size, CASES[k]);
                    let plan_ns = start.elapsed().as_nanos();
                    frame.draw(&scene, &target);
                    let total_ns = start.elapsed().as_nanos();
                    println!("{},{round},{plan_ns},{total_ns}", rows[i][k]);
                }
            }
        }
    }
}
