// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Tick the ordinary Paris patrol plugin over the grid and endpoints supplied by check-junction.py.
use anyhow::{Context, Result, ensure};
use osage_server::world::{
    Discrete, Harness, Replicated, Schema,
    bevy::{math::Vec2, prelude::Transform},
};
use osage_world_paris::{ParisWorld, TICK_HZ, Walkers, types, walk::Walk};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, io, path::PathBuf, sync::Arc, time::Instant};

#[derive(Deserialize)]
struct Input {
    header: Value,
    heights: PathBuf,
    gate: [f32; 2],
    forward: [f32; 2],
    ticks: usize,
}

struct Track {
    last: Vec2,
    paused: usize,
    longest_pause: usize,
    crossed: bool,
}

fn main() -> Result<()> {
    let input: Input = serde_json::from_reader(io::stdin())?;
    let requested = input.header["patrols"].as_array().context("missing patrols")?.len();
    let grid = Walk::parse(&input.header.to_string(), &fs::read(input.heights)?).map_err(anyhow::Error::msg)?;
    let gate = Vec2::from_array(input.gate);
    let direction = Vec2::from_array(input.forward).try_normalize().context("missing gate direction")?;
    let module = ParisWorld {
        walk: Arc::new(grid),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 0.,
        manifest_sha256: None,
        door: None,
    };
    let mut sim = Harness::new(module, TICK_HZ);
    let start = Instant::now();
    sim.run(1); // Build routes and admit their starting discs using the world plugin.
    let startup_ms = start.elapsed().as_secs_f64() * 1000.;
    let walker = sim.app.world().resource::<Schema>().id(types::WALKER).context("walker schema")?;
    let mut query = sim.app.world_mut().query::<(&Replicated, &Discrete, &Transform)>();
    let mut tracks = BTreeMap::new();
    for (id, _, transform) in query.iter(sim.app.world()).filter(|(_, d, _)| d.0.contains_key(&walker)) {
        let pos = Vec2::new(transform.translation.x, transform.translation.z);
        tracks.insert(id.0, Track { last: pos, paused: 0, longest_pause: 0, crossed: false });
    }
    let mut trace = Sha256::new();
    let start = Instant::now();
    for _ in 0..input.ticks {
        sim.run(1);
        for (id, _, transform) in query.iter(sim.app.world()) {
            let Some(track) = tracks.get_mut(&id.0) else { continue };
            let pos = Vec2::new(transform.translation.x, transform.translation.z);
            ensure!(pos.is_finite(), "nonfinite pedestrian position");
            if pos.distance_squared(track.last) < 0.001_f32.powi(2) {
                track.paused += 1;
                track.longest_pause = track.longest_pause.max(track.paused);
            } else {
                track.paused = 0;
            }
            let before = (track.last - gate).dot(direction);
            let after = (pos - gate).dot(direction);
            if (before < 0. && after >= 0.) || (before > 0. && after <= 0.) {
                let intersection = track.last.lerp(pos, before / (before - after));
                if (intersection - gate).perp_dot(direction).abs() <= 2.4 {
                    track.crossed = true;
                }
            }
            track.last = pos;
        }
        for (&id, t) in &tracks {
            trace.update(id.to_le_bytes());
            trace.update(t.last.x.to_le_bytes());
            trace.update(t.last.y.to_le_bytes());
        }
    }
    let loop_ms = start.elapsed().as_secs_f64() * 1000.;
    let sha: String = trace.finalize().iter().map(|b| format!("{b:02x}")).collect();
    let passed = tracks.values().filter(|t| t.crossed).count();
    println!(
        "{}",
        json!({
            "requested": requested, "admitted": tracks.len(), "not_admitted": requested-tracks.len(),
            "crossed": passed, "admitted_without_crossing": tracks.len()-passed,
            "actors_paused_at_least_5s": tracks.values().filter(|t| t.longest_pause >= 5*TICK_HZ as usize).count(),
            "longest_pause_seconds": tracks.values().map(|t|t.longest_pause).max().map(|v| v as f64/f64::from(TICK_HZ)),
            "ticks": input.ticks, "tick_rate_hz": TICK_HZ, "simulated_seconds":input.ticks as f64/f64::from(TICK_HZ),
            "gate_xz":input.gate,"gate_half_width_m":2.4,"trace_sha256":sha,
            "startup_wall_ms":startup_ms,"loop_wall_ms":loop_ms,
        })
    );
    Ok(())
}
