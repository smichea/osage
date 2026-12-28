// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
//! Replay the public SDK's acknowledged batches without the gateway or discretionary idle ticks.
#[allow(dead_code)]
#[path = "../src/visit.rs"]
mod visit;
use anyhow::{Context, Result, ensure};
use osage_world_paris::walk::Stride;
use serde::Deserialize;
use serde_json::json;
use std::collections::BTreeSet;
use std::{fs, path::Path};

#[derive(Deserialize)]
struct Sample {
    applied: u64,
    x: f32,
    y: f32,
    z: f32,
}
#[derive(Deserialize)]
struct Trace {
    stage: u8,
    offset_m: f32,
    manifest: String,
    start: Sample,
    acks: Vec<Sample>,
}

fn main() -> Result<()> {
    let mut args = std::env::args().skip(1);
    let scene = args.next().context("expected vehicle manifest")?;
    let input = args.next().context("expected public SDK trace")?;
    let (v, _) = visit::load_features(Path::new(&scene), false, true)?;
    let shape = &v.bollard.as_ref().unwrap().collision;
    let grid = visit::load(Path::new(&scene))?.walk;
    let command = Stride { forward: -1., ..Default::default() };
    let mut out = vec![];
    let mut seen = BTreeSet::new();
    for line in fs::read_to_string(input)?.lines().filter_map(|l| l.strip_prefix("bollard_trace ")) {
        let trace: Trace = serde_json::from_str(line)?;
        ensure!(trace.manifest == visit::hex(&v.digest), "trace from another visit");
        ensure!(
            trace.stage < 3
                && (trace.offset_m == 0. || trace.offset_m == 0.7)
                && seen.insert((trace.stage, trace.offset_m.to_bits())),
            "invalid or duplicate crossing"
        );
        ensure!(trace.acks.len() == 4, "incomplete crossing");
        shape.set_detached(trace.stage != 0);
        let mut start = trace.start;
        let mut checkpoints = vec![];
        for (end, n) in trace.acks.into_iter().zip([24, 24, 24, 14]) {
            ensure!(
                end.applied.checked_sub(start.applied) == Some(n)
                    && [start.x, start.y, start.z, end.x, end.y, end.z].into_iter().all(f32::is_finite),
                "invalid acknowledged path"
            );
            let mut p = [start.x, start.y, start.z].into();
            let mut path = vec![];
            for _ in start.applied..end.applied {
                let candidate = grid.step(p, &command, 1. / 60.).to_array();
                let from = p.to_array();
                let near = shape.nearby(from, candidate, 0.30);
                let swept = shape.movement(from, candidate, 0.30);
                p = v.walk.step(p, &command, 1. / 60.);
                path.push(json!({"from":from,"grid_to":candidate,"near":near,"swept":swept,"result":p.to_array()}));
            }
            let d = p.distance([end.x, end.y, end.z].into());
            // A fixed region may run an idle half-tick between two public packets.
            // Compare independently, without using these counterfactual poses as the next start.
            let mut idle = [start.x, start.y, start.z].into();
            let mut idle_errors = vec![];
            for _ in 1..=4 {
                idle = v.walk.step(idle, &Stride::default(), 1. / 60.);
                let q = (0..n).fold(idle, |q, _| v.walk.step(q, &command, 1. / 60.));
                idle_errors.push(q.distance([end.x, end.y, end.z].into()));
            }
            checkpoints.push(
                json!({"applied":end.applied,"distance_m":d,"idle_before_batch_distance_m":idle_errors,"path":path}),
            );
            start = end;
        }
        out.push(json!({"stage":trace.stage,"offset_m":trace.offset_m,"checkpoints":checkpoints}));
    }
    ensure!(out.len() == 6, "incomplete trace");
    println!("{}", serde_json::to_string(&out)?);
    Ok(())
}
