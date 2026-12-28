// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Replay the native camera over the registered S6 anchors without opening a window.
use bevy::math::Vec3;
use osage_world_paris::walk::camera::{Rig, Surface};
use serde::Deserialize;
use std::{error::Error, io};

#[derive(Deserialize)]
struct Trace {
    triangles: Vec<[[f32; 3]; 3]>,
    anchors: Vec<[f32; 4]>,
    follow: bool,
}

fn main() -> Result<(), Box<dyn Error>> {
    let trace: Trace = serde_json::from_reader(io::stdin().lock())?;
    let count = u32::try_from(trace.triangles.len() * 3)?;
    let positions = trace.triangles.into_iter().flatten().map(Vec3::from_array).collect();
    let indices = (0..count).step_by(3).map(|i| [i, i + 1, i + 2]).collect();
    let scene = Surface::new(positions, indices)?;
    let mut rig = Rig::default();
    let eyes: Vec<_> = trace
        .anchors
        .into_iter()
        .map(|[x, y, z, heading]| {
            rig.sample(Vec3::new(x, y, z), heading, 0., trace.follow, 1. / 60., |p, q| scene.cast(p, q)).to_array()
        })
        .collect();
    serde_json::to_writer(io::stdout().lock(), &eyes)?;
    Ok(())
}
