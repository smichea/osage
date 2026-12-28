// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Evaluate the walk grid for offline traces. An entry is [forward, heading] per fixed substep.
use bevy::math::{Vec2, Vec3};
use osage_world_paris::{
    walk::{Stride, Walk},
    walk_steps::DT,
};
use serde::Deserialize;
use std::{env, error::Error, fs, io};

#[derive(Deserialize)]
#[serde(untagged)]
enum Request {
    Support { points: Vec<[f32; 2]> },
    Single(Session),
    Batch(Vec<Session>),
}

#[derive(Deserialize)]
struct Session {
    #[serde(default)]
    run: bool,
    feet: [f32; 3],
    steps: Vec<[f32; 2]>,
}

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = env::args_os().skip(1);
    let header = fs::read_to_string(args.next().ok_or("missing walk header")?)?;
    let heights = fs::read(args.next().ok_or("missing walk heights")?)?;
    let grid = Walk::parse(&header, &heights)?;
    let request: Request = serde_json::from_reader(io::stdin())?;
    let out = io::stdout().lock();
    match request {
        Request::Support { points } => {
            let samples: Vec<_> = points.into_iter().map(Vec2::from).map(|p| (grid.holds(p), grid.ground(p))).collect();
            serde_json::to_writer(out, &samples)?;
        }
        Request::Single(session) => serde_json::to_writer(out, &trace(&grid, session))?,
        Request::Batch(sessions) => {
            let paths: Vec<_> = sessions.into_iter().map(|session| trace(&grid, session)).collect();
            serde_json::to_writer(out, &paths)?;
        }
    }
    Ok(())
}

fn trace(grid: &Walk, session: Session) -> Vec<[f32; 3]> {
    let mut feet = Vec3::from_array(session.feet);
    session
        .steps
        .into_iter()
        .map(|[forward, heading]| {
            feet = grid.step(feet, &Stride { forward, heading, run: session.run, ..Default::default() }, DT);
            feet.to_array()
        })
        .collect()
}
