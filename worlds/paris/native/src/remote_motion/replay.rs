// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Feed recorded packets to the native presentation code and compare with region ground truth.
use super::*;
use serde_json::{Value, json};
use std::collections::BTreeMap;

type History = Vec<(f64, Vec3)>;
type Packet = (u64, String, Option<u64>, Option<u64>, Vec<Value>);
type RegionFrame = (u64, u64, Vec<(u64, [f32; 3])>);

fn reference(history: &History, t: f64) -> Option<(Vec3, f32)> {
    let i = history.partition_point(|(stamp, _)| *stamp <= t);
    let (a, pa) = *history.get(i.checked_sub(1)?)?;
    let (b, pb) = *history.get(i)?;
    Some((pa.lerp(pb, ((t - a) / (b - a)) as f32), pa.distance(pb) / (b - a) as f32))
}

#[derive(Default)]
struct Stats {
    moving: usize,
    frozen: usize,
    delay: Vec<f64>,
    motion_error: Vec<f64>,
    current_error: Vec<f64>,
}

fn p95(x: &mut [f64]) -> f64 {
    x.sort_by(f64::total_cmp);
    x[(x.len() * 95).div_ceil(100) - 1]
}

#[test]
#[ignore = "requires a 32-session corridor pose trace (OSAGE_PASSER_REPLAY)"]
fn corridor_pose_replay() {
    let path = std::env::var("OSAGE_PASSER_REPLAY").expect("set OSAGE_PASSER_REPLAY to the trace");
    let mut data: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let packets: Vec<Packet> = serde_json::from_value(data["packets"].take()).unwrap();
    let frames: Vec<RegionFrame> = serde_json::from_value(data["region_ticks"].take()).unwrap();
    let mut authority = HashMap::<u64, History>::new();
    for (us, _, actors) in frames {
        for (id, position) in actors {
            authority.entry(id).or_default().push((us as f64 * 1e-6, Vec3::from_array(position)));
        }
    }
    let hz: u64 = std::env::var("OSAGE_PASSER_HZ").map_or(60, |v| v.parse().expect("integer Hz"));
    assert!((1..=240).contains(&hz));
    let first = packets.first().unwrap().0;
    let end = packets.last().unwrap().0;
    let mut motion = RemoteMotion::new(30);
    let mut previous = HashMap::<(u64, usize), Vec3>::new();
    let mut stats = BTreeMap::<(String, usize), Stats>::new();
    let mut n = 0;
    let mut phase = "warmup";
    for frame in 0..=((end - first) * hz / 1_000_000) {
        let us = first + frame * 1_000_000 / hz;
        let local = (us - first) as f64 * 1e-6;
        while let Some((arrival, name, tick, stamp, events)) = packets.get(n)
            && *arrival <= us
        {
            phase = name;
            let server = stamp.map(|stamp| motion.observe(tick.unwrap(), stamp, local));
            for event in events {
                let id = event[0].as_u64().unwrap();
                if event[1] == "leave" {
                    motion.leave(id);
                    for k in 0..3 {
                        previous.remove(&(id, k));
                    }
                    continue;
                }
                let translation: [f32; 3] = serde_json::from_value(event[2].clone()).unwrap();
                let rotation: [f32; 4] = serde_json::from_value(event[3].clone()).unwrap();
                let pose = Transform::from_translation(translation.into()).with_rotation(Quat::from_array(rotation));
                if let Some(server) = server {
                    motion.push(id, tick.unwrap(), server, pose);
                } else {
                    motion.enter(id, *tick, pose);
                }
            }
            n += 1;
        }
        if phase == "warmup" {
            continue;
        }
        let now = local + motion.offset.unwrap();
        for (&id, track) in &motion.tracks {
            let poses = &authority[&id];
            for (strategy, delay) in [DELAY, track.original_delay.at(now), track.delay.at(now)].into_iter().enumerate()
            {
                let location =
                    if strategy == 2 { motion.at(id, local) } else { track.at(now - delay) }.unwrap().translation;
                let prior = previous.insert((id, strategy), location);
                let (Some((intended, speed)), Some((current, _)), Some(prior)) =
                    (reference(poses, now - delay), reference(poses, us as f64 * 1e-6), prior)
                else {
                    continue;
                };
                let row = stats.entry((phase.to_owned(), strategy)).or_default();
                if speed > 0.2 {
                    row.moving += 1;
                    row.frozen += usize::from(location.distance(prior) < 0.00001);
                }
                row.delay.push(delay);
                row.motion_error.push(f64::from(location.distance(intended)));
                row.current_error.push(f64::from(location.distance(current)));
            }
        }
    }
    assert_eq!(stats.len(), 6, "both phases must contain authority and visible passers");
    let mut before = BTreeMap::new();
    let mut failures = vec![];
    for ((phase, strategy), mut row) in stats {
        let adaptive = strategy != 0;
        assert!(row.moving > 0);
        let frozen_fraction = row.frozen as f64 / row.moving as f64;
        let presentation_error = p95(&mut row.motion_error);
        if strategy == 0 {
            before.insert(phase.clone(), (frozen_fraction, presentation_error));
        } else if strategy == 2 {
            let (old_frozen, old_error) = before[&phase];
            if old_frozen > 0.10 && !(frozen_fraction < old_frozen / 2. && presentation_error <= old_error) {
                failures.push(phase.clone());
            }
        }
        let label = if strategy == 1 { "PASSER_CONTROL" } else { "PASSER_REPLAY" };
        eprintln!(
            "{label} {}",
            json!({"phase":phase,"adaptive":adaptive,"actor_frames":row.delay.len(),
            "display_hz":hz,"moving":row.moving,"frozen":row.frozen,"frozen_fraction":frozen_fraction,
                "frozen_actor_seconds":row.frozen as f64/hz as f64,
            "p95_delay_s":p95(&mut row.delay),"p95_presentation_error_m":presentation_error,
            "p95_current_error_m":p95(&mut row.current_error)})
        );
    }
    assert!(failures.is_empty(), "sparse phases did not improve freezing and presentation accuracy: {failures:?}");
}

mod district;
