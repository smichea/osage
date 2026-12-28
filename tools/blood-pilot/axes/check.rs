// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Compare the independent path lookup with a traversal of the real Rust oak.

use osage_asset_oak::Oak;

#[link(name = "axes")]
unsafe extern "C" {
    fn blood_thread_enter() -> i32;
    fn blood_thread_leave();
    fn blood_last_trap_code() -> i32;
    fn osage_axis(
        seed: u64,
        path: *const u32,
        depth: usize,
        detail: u32,
        parameters: *const f32,
        count: usize,
        info: *mut u64,
        words: usize,
        samples: *mut f32,
        floats: usize,
        trace: *mut f32,
        trace_len: usize,
        replay: u32,
    ) -> u32;
}

struct Output {
    info: [u64; 5],
    samples: Vec<f32>,
    trace: [f32; 18],
}

impl Output {
    fn new(count: usize) -> Self {
        Self { info: [u64::MAX; 5], samples: vec![-1.0; count * 4], trace: [-1.0; 18] }
    }

    fn call(&mut self, seed: u64, path: &[u32], detail: u32, t: &[f32], replay: bool) -> u32 {
        // SAFETY: matches axes.h. The calling thread is registered, all output
        // slices are disjoint, and the trusted library retains no pointers.
        let ok = unsafe {
            osage_axis(
                seed,
                path.as_ptr(),
                path.len(),
                detail,
                t.as_ptr(),
                t.len(),
                self.info.as_mut_ptr(),
                self.info.len(),
                self.samples.as_mut_ptr(),
                self.samples.len(),
                self.trace.as_mut_ptr(),
                self.trace.len(),
                u32::from(replay),
            )
        };
        assert_eq!(unsafe { blood_last_trap_code() }, 0, "seed {seed} path {path:?} level {detail}");
        ok
    }
}

fn refusals() {
    let oak = Oak::from_seed(0);
    let mut out = Output::new(1);
    for path in [&[8][..], &[0, 6], &[0, 0, 5], &[0; 4], &[7, u32::MAX]] {
        assert!(oak.branch(path).is_none());
        assert_eq!(out.call(0, path, 0, &[0.0], false), 0);
    }
    for level in [4, u8::MAX] {
        assert!(oak.branch(&[]).unwrap().triangles(level).is_none());
        assert_eq!(out.call(0, &[], level.into(), &[0.0], false), 0);
    }
    assert_eq!(out.call(0, &[1], 0, &[0.0, 1.0], false), 0);
    assert_eq!(out.info, [u64::MAX; 5]);
    assert_eq!(out.samples, [-1.0; 4]);
    assert_eq!(out.trace, [-1.0; 18]);

    // Reject a one-bit change to any angle, even at the last fork.
    let path = [7, 5, 4];
    let mut source = Output::new(1);
    assert_eq!(source.call(0, &path, 0, &[1.0], false), 1);
    for i in (0..18).step_by(3) {
        out.trace = source.trace;
        out.trace[i] = f32::from_bits(out.trace[i].to_bits() ^ 1);
        assert_eq!(out.call(0, &path, 0, &[1.0], true), 0);
        assert_eq!(out.info, [u64::MAX; 5]);
        assert_eq!(out.samples, [-1.0; 4]);
    }
}

fn check(seed: u64) -> (usize, usize) {
    let oak = Oak::from_seed(seed);
    let (mut axes, mut leaves, mut count, mut changed, mut affected) = (0, 0, 0, 0, 0);
    let (mut trig_changed, mut max_trig, mut max_distance) = (0, 0.0_f32, 0.0_f64);
    let mut parents: [Vec<f32>; 3] = Default::default();
    let mut shared_changed = 0;
    oak.visit(|path, axis| {
        assert_eq!(oak.branch(path), Some(*axis));
        axes += 1;
        leaves += axis.leaf_count();
        let previous = changed;
        for detail in 0..=3 {
            let triangles = axis.triangles(detail).unwrap();
            let steps = triangles / (8 << detail);
            let mut t: Vec<_> = (0..=steps).map(|i| i as f32 / steps as f32).collect();
            t.extend([f32::NAN, f32::NEG_INFINITY, -0.5, 1.5, f32::INFINITY]);
            let mut native = Output::new(t.len());
            assert_eq!(native.call(seed, path, detail.into(), &t, false), 1);
            assert_eq!(native.info, [
                axis.seed(), axis.child_count().into(), axis.leaf_count().into(),
                triangles as u64, axis.attachment().to_bits().into(),
            ]);
            // Each coarse parent ring bearing a branch must meet the base
            // even where native and Rust coordinates differ from one another.
            if detail == 0 {
                if !path.is_empty() {
                    let parent = &parents[path.len() - 1];
                    let steps = parent.len() / 4 - 1;
                    let offset = 4 * (axis.attachment() * steps as f32).round() as usize;
                    assert_eq!(&native.samples[..3], &parent[offset..offset + 3]);
                }
                if path.len() < parents.len() {
                    parents[path.len()] = native.samples[..4 * (steps + 1)].to_vec();
                }
            }

            // Replay only the circular functions at the exact Blood angles.
            // Count each of the two new angles per fork just once.
            let mut control = Output::new(t.len());
            for i in (0..6 * path.len()).step_by(3) {
                let (s, c) = native.trace[i].sin_cos();
                control.trace[i] = native.trace[i];
                control.trace[i + 1] = s;
                control.trace[i + 2] = c;
                if detail == 0 && i + 6 >= 6 * path.len() {
                    for j in [i + 1, i + 2] {
                        assert!(native.trace[j].is_finite());
                        trig_changed += usize::from(native.trace[j].to_bits() != control.trace[j].to_bits());
                        max_trig = max_trig.max((native.trace[j] - control.trace[j]).abs());
                    }
                }
            }
            assert_eq!(control.call(seed, path, detail.into(), &t, true), 1);
            assert_eq!(control.info, native.info);
            for (i, &parameter) in t.iter().enumerate() {
                let (centre, radius) = axis.sample(parameter);
                let expected = [centre.x, centre.y, centre.z, radius];
                let pos = 4 * i;
                let mut squared = 0.0;
                let mut exact = [true, true];
                for (j, value) in expected.into_iter().enumerate() {
                    for (mode, output) in [&native, &control].into_iter().enumerate() {
                        let got = output.samples[pos + j];
                        assert!(got.is_finite());
                        if j == 3 {
                            assert_eq!(got.to_bits(), value.to_bits(), "radius");
                        } else if got.to_bits() != value.to_bits() {
                            if [changed, shared_changed][mode] == 0 && exact[mode] {
                                let variant = ["native", "shared"][mode];
                                println!(
                                    "first {variant} seed {seed} path {path:?} level {detail} t {parameter} field {j} Rust {:08x} Blood {:08x}",
                                    value.to_bits(), got.to_bits()
                                );
                            }
                            exact[mode] = false;
                            if mode == 0 {
                                squared += (f64::from(got) - f64::from(value)).powi(2);
                            }
                        }
                    }
                }
                count += 1;
                changed += usize::from(!exact[0]);
                shared_changed += usize::from(!exact[1]);
                max_distance = max_distance.max(squared.sqrt());
            }
        }
        affected += usize::from(changed != previous);
        true
    });
    assert_eq!((axes, leaves), (297, 2160));
    println!(
        "seed {seed} axes {axes} leaves {leaves} centres {count} changed {changed} affected_axes {affected} max_metres {max_distance:.9e} trig_changed {trig_changed} max_trig {max_trig:.9e} shared_changed {shared_changed}"
    );
    (changed, shared_changed)
}

fn main() {
    let shared = match std::env::args().skip(1).collect::<Vec<_>>().as_slice() {
        [] => false,
        [arg] if arg == "--shared-trig" => true,
        _ => panic!("usage: axes [--shared-trig]"),
    };
    // SAFETY: bracket every synchronous call on this thread.
    assert_eq!(unsafe { blood_thread_enter() }, 0);
    refusals();
    let results = [1253, 0, 123, u64::MAX].map(check);
    unsafe { blood_thread_leave() };
    let changed: usize = results.iter().map(|r| r.0).sum();
    let shared_changed: usize = results.iter().map(|r| r.1).sum();
    println!("native centre mismatches {changed}, shared-trig mismatches {shared_changed}");
    let (variant, errors) = if shared { ("shared", shared_changed) } else { ("native", changed) };
    if errors != 0 {
        eprintln!("FAIL: {variant} Blood centres differ from Rust");
        std::process::exit(1);
    }
    println!("PASS: {variant} centres and radii match Rust bit for bit");
}
