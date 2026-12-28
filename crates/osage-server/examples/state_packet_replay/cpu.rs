// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Offline, single-thread sender timings on identical decoded States.
use super::{Packing, Prepared, Slots, StateDatagram, codec, hex, remember, split};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::hint::black_box;

const MODES: [&str; 6] = ["--after", "--cap=3", "--suffix=3", "--stable=3", "--cached=3", "--reuse=3"];

#[cfg(target_os = "linux")]
fn thread_ns() -> u64 {
    let mut ts = libc::timespec { tv_sec: 0, tv_nsec: 0 };
    // SAFETY: ts is writable for the duration of this POSIX call.
    assert_eq!(unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut ts) }, 0);
    ts.tv_sec as u64 * 1_000_000_000 + ts.tv_nsec as u64
}
#[cfg(not(target_os = "linux"))]
fn thread_ns() -> u64 {
    panic!("the benchmark requires a Linux thread CPU clock")
}

fn timed(f: impl FnOnce()) -> u64 {
    let start = thread_ns();
    f();
    let elapsed = thread_ns() - start;
    assert!(elapsed > 0, "thread CPU clock did not advance");
    elapsed
}

enum Plan {
    Full(Vec<Vec<u8>>),
    Ready(Prepared),
}

fn plan(state: &StateDatagram, ty: u32, mode: usize, prev: &mut Slots) -> Plan {
    if mode == 5 {
        let plan = Prepared::new(state, ty, 128, 3, prev);
        assert!(plan.large.is_empty(), "CPU comparison requires datagram-only States");
        prev.clear();
        for (slot, range) in plan.ranges.iter().enumerate() {
            Prepared::record(prev, &state.values[range.clone()], ty, slot);
        }
        return Plan::Ready(plan);
    }
    let packing = (mode != 0).then_some(Packing { cap: 3, suffix: mode == 2, cached: mode == 4 });
    let (parts, large) = split(state, ty, 128, packing, (mode >= 3).then_some(&*prev));
    assert!(large.is_empty(), "CPU comparison requires datagram-only States");
    if mode >= 3 {
        prev.clear();
        for (i, part) in parts.iter().enumerate() {
            remember(prev, part, ty, i);
        }
    }
    Plan::Full(parts)
}

fn encode(plan: &Plan, ty: u32) -> Vec<Vec<u8>> {
    match plan {
        Plan::Full(parts) => parts.iter().map(|p| codec::encode(p, ty)).collect(),
        Plan::Ready(prepared) => prepared.packets(),
    }
}

pub(super) fn measure(states: &[StateDatagram], ty: u32) -> Value {
    assert!(!states.is_empty());
    let mut inputs: Vec<Vec<Plan>> = vec![];
    let mut checks = vec![];
    for (mode, name) in MODES.iter().enumerate() {
        let mut prev = Slots::new();
        let mut digest = Sha256::new();
        let mut bytes = 0;
        let mut count = 0;
        let mut groups = Vec::new();
        let mut reference_slots = Slots::new();
        for (i, state) in states.iter().enumerate() {
            let group = plan(state, ty, mode, &mut prev);
            let wire = encode(&group, ty);
            let parts = match &group {
                Plan::Full(parts) if mode < 4 => parts,
                _ => {
                    let Plan::Full(reference) = &inputs[3][i] else { unreachable!() };
                    reference_slots.clear();
                    for (slot, raw) in reference.iter().enumerate() {
                        remember(&mut reference_slots, raw, ty, slot);
                    }
                    assert_eq!(prev, reference_slots);
                    assert_eq!(wire, encode(&inputs[3][i], ty), "optimized sender changed bytes");
                    reference
                }
            };
            assert_eq!(wire.len(), parts.len());
            digest.update((parts.len() as u32).to_be_bytes());
            for (p, w) in parts.iter().zip(wire) {
                assert!(w.len() <= 128);
                assert_eq!(codec::decode(&w, ty).as_ref(), Some(p));
                digest.update((w.len() as u32).to_be_bytes());
                digest.update(&w);
                bytes += w.len();
                count += 1;
            }
            groups.push(group);
        }
        inputs.push(groups);
        checks.push(json!({"mode":name,"sha256":hex(&digest.finalize()),"bytes":bytes,"packets":count}));
    }
    let mut samples = vec![];
    // Each policy occupies each position twice. Reverse stage order on the second pass.
    let n = MODES.len();
    for round in 0..2 * n {
        for slot in 0..n {
            let mode = (round % n + if round < n { slot } else { n - 1 - slot }) % n;
            let mut ns = [0; 3];
            for index in 0..3 {
                let stage = if round < n { index } else { 2 - index };
                ns[stage] = timed(|| {
                    let mut prev = Slots::new();
                    match stage {
                        0 => {
                            for state in states {
                                black_box(plan(black_box(state), ty, mode, &mut prev));
                            }
                        }
                        1 => {
                            for parts in &inputs[mode] {
                                black_box(encode(black_box(parts), ty));
                            }
                        }
                        _ => {
                            for state in states {
                                let parts = plan(black_box(state), ty, mode, &mut prev);
                                black_box(encode(&parts, ty));
                            }
                        }
                    }
                });
            }
            samples.push(json!({"round":round,"slot":slot,"mode":MODES[mode],"plan_ns":ns[0],"encode_ns":ns[1],"total_ns":ns[2]}));
        }
    }
    json!({"clock":"CLOCK_THREAD_CPUTIME_ID","states":states.len(),"limit":128,"checks":checks,"samples":samples})
}
