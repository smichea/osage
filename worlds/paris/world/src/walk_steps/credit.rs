// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Replay gateway receipts through the production FIFO on a virtual clock.
use super::{Authority, HISTORY, Walk, proto};
use bevy::prelude::{Vec2, Vec3};
use serde::Deserialize;
use std::{collections::BTreeMap, fs, path::PathBuf};

// Time units are sixtieths of a microsecond relative to the anchor.
const STEP: u64 = 1_000_000;

#[derive(Deserialize)]
struct Case {
    head: u64,
    tail: u64,
    end: u64,
    packets: Vec<[u64; 4]>,
    deadlines: Vec<u64>,
    delay_ms: u64,
    first_index: usize,
}

fn replay(case: &Case, inputs: &BTreeMap<u64, proto::Stroll>) -> usize {
    let commands = |first, last| (first..=last).map(|n| inputs[&n]).collect::<Vec<_>>();
    let mut queue = Authority::from_queue(case.head, &commands(case.head + 1, case.tail)).unwrap();
    let walk = Walk::new(1., 32, 32, Vec2::splat(-16.), vec![0.; 1024], Vec3::ZERO);
    let mut feet = Vec3::ZERO;
    let mut heading = 0.;
    let mut peak = queue.pending.len();
    let mut due = STEP;
    let mut now = 0;
    let mut deadlines = vec![];
    let mut packets = case.packets.iter().peekable();
    loop {
        let receipt = packets.peek().map_or(case.end, |packet| packet[0]);
        assert!((now..=case.end).contains(&receipt));
        // Resolve ties in favour of an already queued step. After an idle
        // interval, at most two deadlines can be payable at the same instant.
        if !queue.pending.is_empty() && due <= receipt && due < case.end {
            now = now.max(due);
            assert!(queue.advance_one(&walk, &mut feet, &mut heading));
            assert_eq!(heading, inputs[&queue.applied].heading);
            deadlines.push(now);
            due += STEP;
        } else if let Some(&[at, first, last, depth]) = packets.next() {
            assert!(at < case.end);
            assert_eq!(queue.pending.len() as u64, depth);
            now = at;
            due = due.max(now.saturating_sub(STEP));
            let tail = queue.admitted_through();
            let accepted = queue.receive(proto::WalkSteps { first, steps: commands(first, last) }, last);
            assert_eq!(accepted, last > queue.applied, "unexpected rejection at {at}");
            assert_eq!(queue.admitted_through(), tail.max(last));
            peak = peak.max(queue.pending.len());
            assert!(peak <= HISTORY);
        } else {
            break;
        }
    }
    assert_eq!(deadlines, case.deadlines);
    assert_eq!(queue.applied, case.head + deadlines.len() as u64);
    peak
}

#[test]
fn idle_credit_overlap_and_exclusive_stop() {
    let case = Case {
        head: 1,
        tail: 2,
        end: 7 * STEP,
        delay_ms: 0,
        first_index: 1,
        packets: vec![[5 * STEP, 2, 5, 0], [5 * STEP, 2, 4, 1], [6 * STEP, 5, 6, 0]],
        deadlines: vec![STEP, 5 * STEP, 5 * STEP, 6 * STEP],
    };
    let inputs = (2..=6).map(|n| (n, proto::Stroll { heading: n as f32, ..Default::default() })).collect();
    assert_eq!(replay(&case, &inputs), 3);
}

#[test]
#[ignore = "requires OSAGE_CREDIT_RUNS with the six local inbox captures"]
fn captured_credit_deadlines() {
    use sha2::{Digest, Sha256};
    use std::fmt::Write;
    let root = PathBuf::from(std::env::var_os("OSAGE_CREDIT_RUNS").unwrap());
    for (base, turn) in [("", "now"), ("", "settled"), ("guard", "settled")] {
        let dir = root.join(base);
        let report: serde_json::Value = serde_json::from_slice(&fs::read(dir.join("credit.json")).unwrap()).unwrap();
        for arm in ["frame", "wake"] {
            let trial = if base.is_empty() { &report[turn] } else { &report };
            let credit = &trial[arm]["credit_service"];
            let bytes = fs::read(dir.join(format!("frame-{turn}/frame-{arm}/network-trace.json"))).unwrap();
            let mut hash = String::new();
            for byte in Sha256::digest(&bytes) {
                write!(hash, "{byte:02x}").unwrap();
            }
            assert_eq!(credit["trace_sha256"], hash);
            let trace: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            let mut inputs = BTreeMap::new();
            for s in trace["steps"].as_array().unwrap() {
                let seq = s["seq"].as_str().unwrap().parse::<u64>().unwrap();
                let input = proto::Stroll {
                    forward: s["forward"].as_f64().unwrap() as f32,
                    right: s["right"].as_f64().unwrap() as f32,
                    heading: s["heading"].as_f64().unwrap() as f32,
                    run: s["run"].as_bool().unwrap(),
                };
                assert!(inputs.insert(seq, input).is_none());
            }
            let cases: Vec<Case> = serde_json::from_value(credit["authority"].clone()).unwrap();
            assert_eq!(cases.len(), 14);
            let mut peaks = vec![];
            for delay in [0, 1, 2, 4, 8, 12, 16] {
                for index in [1, 2] {
                    let case = cases.iter().find(|c| c.delay_ms == delay && c.first_index == index).unwrap();
                    assert!(!case.deadlines.is_empty() && !case.packets.is_empty());
                    peaks.push(replay(case, &inputs));
                }
            }
            println!("{base}/{turn}/{arm} peaks {peaks:?}");
        }
    }
}

mod transport;
