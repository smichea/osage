// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Paired CPU measurements of the wall check alone on a solved rise.
use super::*;
use crate::{human_profile::human, road_vehicle::RoadSurface};
use osage_dynamics::{AnimatedBody, AnimationHandoff, RigStart};
use sha2::{Digest, Sha256};
use std::hint::black_box;

fn cpu_ns() -> u64 {
    let mut t = libc::timespec { tv_sec: 0, tv_nsec: 0 };
    // SAFETY: the kernel writes one timespec to a valid exclusive reference.
    assert_eq!(unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut t) }, 0);
    t.tv_sec as u64 * 1_000_000_000 + t.tv_nsec as u64
}

fn scene() -> RoadImpact {
    let mut car = RoadVehicle::new(
        vec![[-10., 0., -15.], [-10., 0., 40.], [10., 0., 40.], [10., 0., -15.]],
        vec![[0, 1, 2], [0, 2, 3]],
        [0., 0.],
        [0., 1.],
        RoadSurface::DryAsphalt,
    )
    .unwrap();
    for _ in 0..30 {
        car.step(DriverInput::default());
    }
    car.set_forward_speed(0.).unwrap();
    let rig = human();
    let turn = Quat::from_rotation_y(0.7) * Quat::from_rotation_x(-std::f32::consts::FRAC_PI_2);
    let animation = AnimationHandoff {
        sample_interval_s: 1. / 60.,
        parts: rig
            .iter()
            .map(|p| {
                let pose = BodyTransform {
                    center_m: (turn * (p.center - rig[0].center)).to_array(),
                    rotation_xyzw: (turn * p.rotation).to_array(),
                };
                AnimatedBody { name: p.name.clone(), previous: pose, current: pose }
            })
            .collect(),
    };
    let start = RigStart { origin_m: [4., 0.4, 1.], velocity_m_s: [0.; 3], animation: Some(&animation) };
    RoadImpact::from_rig(car, &rig, start, 0.6).unwrap()
}

fn frames() -> Vec<Vec<BodyTransform>> {
    let mut actor = scene();
    for _ in 0..700 {
        actor.step(DriverInput::default(), |_, _, _| {});
        if actor.rested() {
            break;
        }
    }
    let walk = Walk::new(0.25, 80, 200, Vec2::new(-10., -10.), vec![0.; 16000], Vec3::ZERO);
    actor.try_recover(&walk, |_| true).ok().unwrap().frames
}

fn measure(label: &str, scene: &RoadImpact, frames: &[Vec<BodyTransform>], expected: bool) {
    let run = |mode| {
        let start = cpu_ns();
        for _ in 0..16 {
            let input = black_box(frames);
            let scene = black_box(scene);
            let clear = match mode {
                0 => scene.check_intervals(input, None, false),
                1 => scene.check_intervals(
                    input,
                    (scene.car.walls.len() > 1).then(|| rise_bounds(input, &scene.rig)),
                    false,
                ),
                _ => scene.clear_of_walls(input),
            };
            assert_eq!(black_box(clear), expected);
        }
        (cpu_ns() - start) / 16
    };
    let mut samples = [Vec::new(), Vec::new(), Vec::new()];
    for mode in 0..3 {
        run(mode);
    }
    for _ in 0..7 {
        for order in [[0, 1, 2], [2, 1, 0], [1, 2, 0], [0, 2, 1], [2, 0, 1], [1, 0, 2]] {
            for mode in order {
                samples[mode].push(run(mode));
            }
        }
    }
    for (mode, mut times) in ["interval", "envelope", "mesh"].into_iter().zip(samples) {
        times.sort_unstable();
        println!("{label} {mode} ns median={} p95={}", (times[20] + times[21]) / 2, times[39]);
    }
}

#[derive(serde::Deserialize)]
struct Contact {
    shapes: Vec<Shape>,
}
#[derive(serde::Deserialize)]
struct Shape {
    name: String,
    positions: Vec<f32>,
    indices: Vec<u32>,
}

#[test]
#[ignore = "paired CPU trial requires the pinned Grenelle contact object"]
fn recovery_wall_cpu() {
    let bytes = std::fs::read(std::env::var_os("OSAGE_BUILDING_CONTACT").unwrap()).unwrap();
    let digest = Sha256::digest(&bytes);
    assert_eq!(
        digest.as_slice(),
        &[
            0x70, 0xe0, 0xbd, 0xf7, 0x2e, 0xf1, 0xfa, 0xc7, 0xfb, 0x2a, 0x3a, 0x28, 0x37, 0xa2, 0x51, 0x07, 0xb6, 0x37,
            0x55, 0x8c, 0x28, 0x40, 0xbc, 0x02, 0xd8, 0x8b, 0x01, 0x54, 0x11, 0x5f, 0xfe, 0xf2
        ]
    );
    let frames = frames();
    let mut mapped = scene();
    let contact: Contact = serde_json::from_slice(&bytes).unwrap();
    for shape in contact.shapes.into_iter().filter(|s| s.name.starts_with("collider/BATIMENT")) {
        mapped.car = mapped
            .car
            .with_building(shape.positions.as_chunks::<3>().0.to_vec(), shape.indices.as_chunks::<3>().0.to_vec())
            .unwrap();
    }
    assert_eq!(mapped.car.walls.len(), 34);
    measure("Grenelle", &mapped, &frames, true);
    let [x, y, z] = frames.iter().map(|f| f[2].center_m).find(|p| p[1] > 0.65).unwrap();
    for blocked in [false, true] {
        let mut local = scene();
        for i in 0..2 {
            let z = z + i as f32 * 0.1;
            let mut faces = vec![[0, 1, 2], [1, 3, 2], [4, 5, 6], [5, 7, 6]];
            if blocked && i == 0 {
                faces.extend([[2, 3, 4], [3, 5, 4]]);
            }
            let vertices = [x - 2.25, x - 2., x + 2., x + 2.25]
                .into_iter()
                .flat_map(|u| [[u, y - 0.05, z], [u, y + 0.05, z]])
                .collect();
            local.car = local.car.with_building(vertices, faces).unwrap();
        }
        measure(if blocked { "blocked" } else { "open" }, &local, &frames, !blocked);
    }
}
