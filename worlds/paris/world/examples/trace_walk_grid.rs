// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Evaluate the walk grid for offline traces. An entry is [forward, heading] per fixed substep.
use bevy::math::Vec3;
use osage_world_paris::{
    walk::{Stride, Walk},
    walk_steps::DT,
};
use serde::Deserialize;
use std::{env, error::Error, fs, io};

#[derive(Deserialize)]
struct Session {
    feet: [f32; 3],
    steps: Vec<[f32; 2]>,
}

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = env::args_os().skip(1);
    let header = fs::read_to_string(args.next().ok_or("missing walk header")?)?;
    let heights = fs::read(args.next().ok_or("missing walk heights")?)?;
    let grid = Walk::parse(&header, &heights)?;
    let session: Session = serde_json::from_reader(io::stdin())?;
    let mut feet = Vec3::from_array(session.feet);
    let positions: Vec<_> = session
        .steps
        .into_iter()
        .map(|[forward, heading]| {
            feet = grid.step(feet, &Stride { forward, heading, ..Default::default() }, DT);
            feet.to_array()
        })
        .collect();
    serde_json::to_writer(io::stdout().lock(), &positions)?;
    Ok(())
}
