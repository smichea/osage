// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! CPU control. Build the same Bevy Mesh in one process, alternating the
//! original Rust generator and the Blood shared library. No GPU or renderer.

use super::{cases, mesh, pack};
use bevy::{
    asset::RenderAssetUsages,
    mesh::{Indices, Mesh},
    render::render_resource::PrimitiveTopology,
};
use std::{hint::black_box, time::Instant};

#[link(name = "oak")]
unsafe extern "C" {
    fn blood_thread_enter() -> i32;
    fn blood_thread_leave();
    fn blood_last_trap_code() -> i32;
    fn osage_cost(seed: u64, level: u32) -> u64;
    fn osage_bevy(
        seed: u64,
        level: u32,
        p: *mut f32,
        np: usize,
        n: *mut f32,
        nn: usize,
        uv: *mut f32,
        nuv: usize,
        t: *mut f32,
        nt: usize,
        indices: *mut u32,
        ni: usize,
    ) -> u32;
    fn osage_leaf(seed: u64, level: u32, v: *mut f32, nv: usize, i: *mut u32, ni: usize) -> u32;
}

#[derive(Default)]
struct Scratch(Vec<f32>);

impl Scratch {
    fn build<const PLANAR: bool>(&mut self, seed: u32, level: u8) -> Mesh {
        // SAFETY: private, synchronous calls after thread registration. These
        // declarations match the compiler-generated oak.h for the trusted pilot.
        let (seed, level) = (u64::from(seed), u32::from(level));
        let quote = unsafe { osage_cost(seed, level) };
        assert_eq!(unsafe { blood_last_trap_code() }, 0);
        let nv = (quote >> 32) as usize;
        let ni = quote as u32 as usize;
        // The largest profile has 14 intervals and an upper limit of 32 edges.
        assert!((1..=7361).contains(&nv) && (1..=42816).contains(&ni));
        let mut ids = vec![0u32; ni];
        let mut p: Vec<[f32; 3]> = Vec::with_capacity(nv);
        let mut n: Vec<[f32; 3]> = Vec::with_capacity(nv);
        let mut uv: Vec<[f32; 2]> = Vec::with_capacity(nv);
        let mut t: Vec<[f32; 4]> = Vec::with_capacity(nv);
        // SAFETY: separate aligned, initialised buffers with lengths in elements.
        // Fixed-size Rust arrays of f32 are contiguous. No pointer survives the call.
        if PLANAR {
            p.resize(nv, [0.0; 3]);
            n.resize(nv, [0.0; 3]);
            uv.resize(nv, [0.0; 2]);
            t.resize(nv, [0.0; 4]);
            let ok = unsafe {
                osage_bevy(
                    seed,
                    level,
                    p.as_mut_ptr().cast(),
                    3 * nv,
                    n.as_mut_ptr().cast(),
                    3 * nv,
                    uv.as_mut_ptr().cast(),
                    2 * nv,
                    t.as_mut_ptr().cast(),
                    4 * nv,
                    ids.as_mut_ptr(),
                    ni,
                )
            };
            assert_eq!(unsafe { blood_last_trap_code() }, 0);
            assert_eq!(ok, 1);
        } else {
            self.0.resize(12 * nv, 0.0);
            let ok = unsafe { osage_leaf(seed, level, self.0.as_mut_ptr(), self.0.len(), ids.as_mut_ptr(), ni) };
            assert_eq!(unsafe { blood_last_trap_code() }, 0);
            assert_eq!(ok, 1);
            for v in self.0.chunks_exact(12) {
                p.push([v[0], v[1], v[2]]);
                n.push([v[3], v[4], v[5]]);
                uv.push([v[6], v[7]]);
                t.push([v[8], v[9], v[10], v[11]]);
            }
        }
        let mut result = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default());
        result.insert_attribute(Mesh::ATTRIBUTE_POSITION, p);
        result.insert_attribute(Mesh::ATTRIBUTE_NORMAL, n);
        result.insert_attribute(Mesh::ATTRIBUTE_UV_0, uv);
        result.insert_attribute(Mesh::ATTRIBUTE_TANGENT, t);
        result.insert_indices(Indices::U32(ids));
        result
    }
}

fn time_pass(mut build: impl FnMut(u32, u8) -> Mesh) -> u128 {
    let start = Instant::now();
    for (seed, level) in cases() {
        drop(black_box(build(black_box(seed), black_box(level))));
    }
    start.elapsed().as_nanos()
}

pub fn compare(runs: usize) {
    // SAFETY: one entry and exit on the same thread of this standalone process.
    assert_eq!(unsafe { blood_thread_enter() }, 0);
    let mut scratch = Scratch::default();
    for (seed, level) in cases() {
        let control = pack(&mesh(seed, level));
        let flat = pack(&scratch.build::<false>(seed, level));
        let direct = pack(&scratch.build::<true>(seed, level));
        assert!(control == flat && control == direct, "Bevy mesh divergence at seed {seed}, level {level}");
    }
    eprintln!("{} triples of identical Bevy meshes", cases().count());
    // Each path runs first, second and third equally often per block of six.
    let permutations = [[0, 1, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0], [1, 0, 2], [0, 2, 1]];
    println!("run\torder\trust_ns\tflat_ns\tdirect_ns");
    for i in 0..runs + 2 {
        let order = permutations[(i + 4) % 6];
        let mut times = [0; 3];
        for index in order {
            times[index] = match index {
                0 => time_pass(mesh),
                1 => time_pass(|s, l| scratch.build::<false>(s, l)),
                2 => time_pass(|s, l| scratch.build::<true>(s, l)),
                _ => unreachable!(),
            };
        }
        if i >= 2 {
            println!("{}\t{order:?}\t{}\t{}\t{}", i - 1, times[0], times[1], times[2]);
        }
    }
    unsafe { blood_thread_leave() };
}
