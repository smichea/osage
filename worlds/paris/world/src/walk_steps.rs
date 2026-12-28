// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Sequenced steps on the Paris walk grid, shared by the authority and its native client.
use std::collections::VecDeque;

use bevy::prelude::Vec3;

use crate::{
    TICK_HZ, proto,
    walk::{Stride, Walk},
};

pub const DT: f32 = 1. / (2 * TICK_HZ) as f32;
// A full packet fits the datagram path, even with all four Stroll fields present.
const PACKET: usize = 24;
const HISTORY: usize = 48;

fn stride(value: &proto::Stroll) -> Option<Stride> {
    (value.forward.is_finite() && value.right.is_finite() && value.heading.is_finite()).then(|| Stride {
        forward: value.forward.clamp(-1., 1.),
        right: value.right.clamp(-1., 1.),
        heading: value.heading,
        run: value.run,
    })
}

pub fn pose(applied: u64, feet: Vec3) -> proto::WalkPose {
    proto::WalkPose {
        current_translation: false,
        applied,
        x: feet.x,
        y: feet.y,
        z: feet.z,
        admitted_through: None,
        unimpeded_steps: None,
    }
}

#[derive(Default)]
pub(crate) struct Authority {
    pending: VecDeque<Stride>,
    pub(crate) applied: u64,
    credit: f32,
    free: u32,
    last_end: Option<Vec3>,
}

impl Authority {
    pub(super) fn target(&self, from: Vec3) -> Option<Vec3> {
        let delta = Walk::movement(self.pending.front()?, DT);
        Some(from + Vec3::new(delta.x, 0., delta.y))
    }

    pub(super) fn record_motion(&mut self, from: Vec3, target: Option<Vec3>, end: Vec3) {
        if self.last_end != Some(from) {
            self.free = 0;
        }
        if let Some(goal) = target {
            self.free = if end.x == goal.x && end.z == goal.z { (self.free + 1).min(6) } else { 0 };
        } else if end != from {
            self.free = 0;
        }
        self.last_end = Some(end);
    }

    pub(super) fn unimpeded(&self) -> u32 {
        self.free
    }

    pub(crate) fn queued(&self) -> Vec<proto::Stroll> {
        self.pending
            .iter()
            .map(|s| proto::Stroll { forward: s.forward, right: s.right, heading: s.heading, run: s.run })
            .collect()
    }

    pub(crate) fn from_queue(applied: u64, inputs: &[proto::Stroll]) -> Option<Self> {
        if inputs.len() > HISTORY || applied.checked_add(inputs.len() as u64).is_none() {
            return None;
        }
        let pending = inputs
            .iter()
            .map(|input| {
                // The authority has already normalized every value in a saved queue.
                let command = stride(input)?;
                (command.forward == input.forward && command.right == input.right).then_some(command)
            })
            .collect::<Option<_>>()?;
        Some(Self { applied, pending, ..Default::default() })
    }

    pub(crate) fn pending_count(&self) -> usize {
        self.pending.len()
    }

    pub(crate) fn admitted_through(&self) -> u64 {
        // Both receive and from_queue require a representable final sequence.
        self.applied + self.pending.len() as u64
    }

    // Consecutive packets may overlap. Keep the first accepted value for each step.
    pub(crate) fn receive(&mut self, packet: proto::WalkSteps, last: u64) -> bool {
        if packet.first == 0
            || packet.steps.is_empty()
            || packet.steps.len() > PACKET
            || packet.first.checked_add(packet.steps.len() as u64 - 1) != Some(last)
        {
            return false;
        }
        let tail = self.admitted_through();
        if packet.first > tail.saturating_add(1) || last <= self.applied || last - self.applied > HISTORY as u64 {
            return false;
        }
        if last <= tail {
            return true;
        }
        let overlap = (tail + 1 - packet.first) as usize;
        let Some(input): Option<Vec<_>> = packet.steps.iter().skip(overlap).map(stride).collect() else {
            return false;
        };
        self.pending.extend(input);
        true
    }

    pub(crate) fn advance_one(&mut self, walk: &Walk, feet: &mut Vec3, heading: &mut f32) -> bool {
        let Some(input) = self.pending.pop_front() else { return false };
        *feet = walk.step(*feet, &input, DT);
        *heading = input.heading;
        self.applied += 1;
        true
    }

    pub(crate) fn advance(&mut self, walk: &Walk, feet: &mut Vec3, heading: &mut f32, seconds: f32) {
        // Tick jitter can delay a packet. Only elapsed simulation time pays for catch-up.
        if seconds <= 0. {
            return;
        }
        self.credit = (self.credit + seconds / DT).min(HISTORY as f32);
        // Recover an interrupted input stream over several world ticks. Taking all
        // saved credit in one tick could move a capsule over a metre between snapshots.
        for _ in 0..(self.credit as usize).min(4) {
            if !self.advance_one(walk, feet, heading) {
                break;
            }
            self.credit -= 1.;
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Prediction {
    pending: VecDeque<Stride>,
    applied: u64,
    draining: bool,
    accumulator: f32,
    pub visual_offset: Vec3,
    last_pose: Option<proto::WalkPose>,
}

impl Prediction {
    /// Resume input numbering when an existing walker is granted back to this session.
    pub fn at(applied: u64) -> Self {
        Self { applied, ..Self::default() }
    }

    pub fn advance(&mut self, walk: &Walk, feet: &mut Vec3, input: Stride, seconds: f32) -> bool {
        self.accumulator += seconds.clamp(0., 0.1);
        let mut send = false;
        while self.accumulator >= DT {
            self.accumulator -= DT;
            if !self.draining {
                *feet = walk.step(*feet, &input, DT);
                self.pending.push_back(input);
                // A fixed-step server consumes inputs at the same rate as this clock.
                // After saturation, let it acknowledge this bounded history before
                // allocating another sequence. packet() continues to offer the oldest.
                self.draining = self.pending.len() == HISTORY;
            }
            send = true;
        }
        self.visual_offset *= (-12. * seconds).exp();
        send
    }

    /// Most recent input integrated into the local capsule.
    pub fn last_predicted(&self) -> u64 {
        self.applied + self.pending.len() as u64
    }

    pub fn packet(&self) -> Option<(u64, proto::WalkSteps)> {
        if self.pending.is_empty() {
            return None;
        }
        let steps: Vec<_> = self
            .pending
            .iter()
            .take(PACKET)
            .map(|s| proto::Stroll { forward: s.forward, right: s.right, heading: s.heading, run: s.run })
            .collect();
        Some((self.applied + steps.len() as u64, proto::WalkSteps { first: self.applied + 1, steps }))
    }

    pub fn reconcile(&mut self, walk: &Walk, feet: &mut Vec3, snapshot: &proto::WalkPose) {
        if self.last_pose.as_ref() == Some(snapshot)
            || snapshot.applied < self.applied
            || snapshot.applied - self.applied > self.pending.len() as u64
        {
            return;
        }
        let previous = *feet;
        self.pending.drain(..(snapshot.applied - self.applied) as usize);
        if self.pending.is_empty() {
            self.draining = false;
        }
        self.applied = snapshot.applied;
        self.last_pose = Some(*snapshot);
        *feet = Vec3::new(snapshot.x, snapshot.y, snapshot.z);
        for input in &self.pending {
            *feet = walk.step(*feet, input, DT);
        }
        self.visual_offset += previous - *feet;
        if self.visual_offset.length_squared() > 1. {
            self.visual_offset = Vec3::ZERO;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::prelude::{Vec2, Vec3Swizzles};

    // The same support grid with and without the delayed wall's blocked cells.
    fn course(wall: bool) -> Walk {
        let mut heights = vec![0.; 160 * 16];
        if wall {
            for row in 0..16 {
                heights[row * 160 + 48] = f32::NAN;
            }
        }
        Walk::new(0.25, 160, 16, Vec2::ZERO, heights, Vec3::new(1., 0., 2.))
    }

    #[test]
    fn fixed_suffix_breaks_at_wall_and_recovers_on_reversal() {
        use crate::{NumberedMode, Volatile, move_numbered};
        use bevy::prelude::Transform;
        use prost::Message;
        let walk = course(true);
        let mut transform = Transform::from_xyz(11.65, 0., 2.);
        let mut data = Volatile::default();
        let mut steps = Authority::default();
        let east = proto::Stroll { right: 1., run: true, ..Default::default() };
        let west = proto::Stroll { right: -1., ..east };
        let mut inputs = vec![east; 8];
        inputs.extend([west; 8]);
        inputs.extend([east; 3]);
        assert!(steps.receive(proto::WalkSteps { first: 1, steps: inputs }, 19));
        let mut observed = Vec::new();
        for n in 1..=19 {
            let from = transform.translation;
            let mode = NumberedMode::Fixed { hint: false, evidence: true, crossing: None };
            move_numbered(&mut steps, &walk, &mut transform, &mut data, 1, DT, mode);
            let mut pose = data.get::<proto::WalkPose>(1).unwrap();
            assert_eq!(pose.applied, n);
            let bytes = pose.encoded_len();
            let free = pose.unimpeded_steps.take().unwrap();
            assert_eq!(bytes - pose.encoded_len(), 2);
            if transform.translation == from {
                assert_eq!(free, 0);
            }
            observed.push(free);
        }
        assert_eq!(observed[7], 0);
        assert_eq!(&observed[8..], &[1, 2, 3, 4, 5, 6, 6, 6, 6, 6, 6]);
        let at = transform.translation;
        steps.record_motion(at, None, at);
        assert_eq!(steps.unimpeded(), 6);
        steps.record_motion(at, None, at + Vec3::X);
        assert_eq!(steps.unimpeded(), 0);
        assert_eq!(Authority::from_queue(19, &[]).unwrap().unimpeded(), 0);
        assert_eq!(pose(19, at).unimpeded_steps, None);
    }

    #[derive(serde::Deserialize)]
    struct HintCase {
        limit: u64,
        offers: Vec<(Option<usize>, u64, u64, u64)>,
        arrivals: Vec<(usize, usize)>,
        ticks: Vec<(u64, u64)>,
        samples: Vec<(usize, u64)>,
        acknowledged: u64,
    }

    fn check_hint_case(case: &HintCase, walk: &Walk) {
        assert!(matches!(case.limit, 8 | 16));
        assert!((1..=40).contains(&case.offers.len()));
        let mut authority = Authority::default();
        let mut feet = walk.start;
        let mut heading = 0.;
        let mut packets = case.arrivals.iter().peekable();
        let mut seen = [false; 40];
        for (tick, expected) in case.ticks.iter().enumerate() {
            while let Some(&&(at, index)) = packets.peek() {
                if at != tick {
                    break;
                }
                packets.next();
                assert!(!std::mem::replace(&mut seen[index], true));
                let (sample, _, base, end) = case.offers[index];
                assert!(sample.is_none_or(|s| s < tick));
                assert!(base < end && end <= 192 && end - base <= PACKET as u64);
                let steps =
                    (base + 1..=end).map(|n| proto::Stroll { heading: n as f32, ..Default::default() }).collect();
                let useful = end > authority.applied;
                assert_eq!(authority.receive(proto::WalkSteps { first: base + 1, steps }, end), useful);
            }
            for _ in 0..2 {
                if authority.advance_one(walk, &mut feet, &mut heading) {
                    assert_eq!(heading, authority.applied as f32);
                }
            }
            assert_eq!((authority.applied, authority.admitted_through()), *expected, "tick {tick}");
        }
        assert!(packets.next().is_none());
        for &(sample, ack, base, end) in &case.offers {
            let (head, tail) = sample.map_or((0, 0), |i| case.ticks[i]);
            assert_eq!(ack, head);
            let skip = case.limit.min(tail - head).min(168_u64.saturating_sub(head));
            assert_eq!(base, head + skip);
            assert_eq!(end, (base + PACKET as u64).min(192));
            assert!(end - head <= HISTORY as u64);
        }
        for &(tick, ack) in &case.samples {
            assert_eq!(case.ticks[tick].0, ack);
        }
        assert_eq!(case.samples.iter().map(|&(_, ack)| ack).max(), Some(case.acknowledged));
    }

    #[test]
    fn hint_replay_distinguishes_queued_and_applied_steps() {
        let case = HintCase {
            limit: 8,
            offers: vec![(None, 0, 0, 24), (Some(0), 2, 10, 34)],
            arrivals: vec![(0, 0), (1, 1)],
            ticks: vec![(2, 24), (4, 34)],
            samples: vec![(1, 4), (0, 2)],
            acknowledged: 4,
        };
        check_hint_case(&case, &course(false));
    }

    #[test]
    #[ignore = "requires OSAGE_HINT_CASES from the offline mirror replay"]
    fn captured_hint_queues_match_authority() {
        use std::io::BufRead;
        let file = std::fs::File::open(std::env::var_os("OSAGE_HINT_CASES").unwrap()).unwrap();
        let walk = course(false);
        let mut counts = [0_usize; 2];
        let mut ticks = 0;
        let mut packets = 0;
        for line in std::io::BufReader::new(file).lines() {
            let case: HintCase = serde_json::from_str(&line.unwrap()).unwrap();
            check_hint_case(&case, &walk);
            counts[usize::from(case.limit == 16)] += 1;
            ticks += case.ticks.len();
            packets += case.arrivals.len();
        }
        assert!(counts[0] > 0 && counts[0] == counts[1]);
        println!("hint cases {counts:?}, {ticks} ticks, {packets} arrivals");
    }

    // One seeded impairment schedule per direction. Application messages arrive at
    // the next simulation sample after their 40 ± 10 ms one-way delay.
    fn delivery(seed: &mut u32, ms: u32) -> Option<u32> {
        *seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        if *seed % 100 < 2 {
            return None;
        }
        Some(ms + 30 + (*seed >> 9) % 21)
    }

    #[test]
    fn replaying_the_final_sequence_preserves_the_contiguous_tail() {
        let start = u64::MAX - 3;
        let mut authority = Authority::from_queue(start, &[]).unwrap();
        let packet = |first, count| proto::WalkSteps { first, steps: vec![proto::Stroll::default(); count] };
        assert!(!authority.receive(packet(u64::MAX, 1), u64::MAX));
        assert_eq!(authority.admitted_through(), start);
        assert!(authority.receive(packet(start + 1, 2), start + 2));
        assert!(authority.receive(packet(start + 2, 2), u64::MAX));
        assert!(authority.receive(packet(u64::MAX, 1), u64::MAX));
        assert_eq!(authority.admitted_through(), u64::MAX);
        assert_eq!(authority.pending_count(), 3);
    }

    #[test]
    fn an_idle_input_burst_remains_ahead_of_a_continuous_fixed_rate_walk() {
        let street = course(false);
        let idle = proto::Stroll::default();
        let moving = proto::Stroll { right: 1., ..idle };
        for fixed in [false, true] {
            let mut authority = Authority::default();
            let mut feet = street.start;
            let mut heading = 0.;
            let mut advance = |authority: &mut Authority, feet: &mut Vec3| {
                if fixed {
                    for _ in 0..2 {
                        authority.advance_one(&street, feet, &mut heading);
                    }
                } else {
                    authority.advance(&street, feet, &mut heading, 2. * DT);
                }
            };
            // The numbered controller already exists. Simulate late network delivery:
            // three ticks without packets, then six idle samples arrive together.
            for _ in 0..3 {
                advance(&mut authority, &mut feet);
            }
            assert!(authority.receive(proto::WalkSteps { first: 1, steps: vec![idle; 6] }, 6));
            advance(&mut authority, &mut feet);
            let mut first_motion_tick = None;
            for tick in 1..=30 {
                let last = 6 + 2 * tick;
                assert!(authority.receive(proto::WalkSteps { first: last - 1, steps: vec![moving; 2] }, last));
                advance(&mut authority, &mut feet);
                if feet.x > street.start.x {
                    first_motion_tick.get_or_insert(tick);
                }
                assert_eq!(last - authority.applied, if fixed { 4 } else { 0 });
            }
            assert_eq!(first_motion_tick, Some(if fixed { 3 } else { 1 }));
            // No fresh samples: both clocks apply the same entire numbered stream.
            for _ in 0..2 {
                advance(&mut authority, &mut feet);
            }
            assert_eq!(authority.applied, 66);
            assert!((feet.x - street.start.x - super::super::walk::WALK).abs() < 0.0001);
        }
    }

    #[test]
    fn the_server_spends_elapsed_time_once_for_each_contiguous_input() {
        let walk = course(false);
        let mut feet = walk.start;
        let mut heading = 0.;
        let mut authority = Authority::default();
        let right = proto::Stroll { right: 1., ..Default::default() };
        let batch = |first, steps| proto::WalkSteps { first, steps };
        assert!(!authority.receive(batch(2, vec![right]), 2));
        assert!(!authority.receive(batch(1, vec![right]), 2));
        assert!(!authority.receive(batch(1, vec![right; PACKET + 1]), PACKET as u64 + 1));
        assert!(!authority.receive(batch(1, vec![proto::Stroll { heading: f32::NAN, ..right }]), 1));
        assert!(authority.receive(batch(1, vec![right; PACKET]), PACKET as u64));
        assert!(authority.receive(batch(1, vec![proto::Stroll::default(); PACKET]), PACKET as u64));
        authority.advance(&walk, &mut feet, &mut heading, DT);
        assert_eq!(authority.applied, 1);
        assert!((feet.x - walk.start.x - DT * crate::walk::WALK).abs() < 1e-6);
        authority.advance(&walk, &mut feet, &mut heading, 0.);
        assert_eq!(authority.applied, 1);
        authority.advance(&walk, &mut feet, &mut heading, 10.);
        assert_eq!(authority.applied, 5);
    }

    #[test]
    fn a_retransmitted_second_packet_fills_the_window_without_replacing_accepted_steps() {
        let mut authority = Authority::default();
        let walk = course(false);
        let right = proto::Stroll { right: 1., ..Default::default() };
        let forward = proto::Stroll { forward: 1., ..Default::default() };
        let packet = |first, step| proto::WalkSteps { first, steps: vec![step; PACKET] };

        // A later datagram can arrive first. Retrying it after the gap is filled
        // is legal even if the client has yet to receive a single acknowledgement.
        assert!(!authority.receive(packet(25, forward), 48));
        assert!(authority.receive(packet(1, right), 24));
        assert!(authority.receive(packet(25, forward), 48));
        assert!(authority.receive(packet(1, forward), 24));
        assert!(!authority.receive(proto::WalkSteps { first: 49, steps: vec![right] }, 49));
        assert_eq!((authority.applied, authority.pending_count()), (0, HISTORY));

        let mut feet = walk.start;
        let mut expected = feet;
        let mut heading = 0.;
        for seq in 1..=48 {
            let command = if seq <= 24 { right } else { forward };
            expected = walk.step(expected, &stride(&command).unwrap(), DT);
            assert!(authority.advance_one(&walk, &mut feet, &mut heading));
            assert_eq!((authority.applied, feet), (seq, expected));
        }
        assert!(!authority.advance_one(&walk, &mut feet, &mut heading));
    }

    #[test]
    fn delayed_walk_and_collision_on_the_authoritative_grid() {
        let world = course(true);
        let incomplete = course(false);
        let mut feet = world.start;
        let mut server = world.start;
        let mut prediction = Prediction::default();
        let mut authority = Authority::default();
        let mut inputs = Vec::new();
        let mut snapshots = Vec::new();
        let (mut up, mut down) = (42, 43);
        let (mut errors, mut applied_errors) = (Vec::new(), Vec::new());
        let mut local_steps = vec![feet];
        let mut collision = None;
        let mut largest: f32 = 0.;
        let mut last_visible_error = None;
        let mut lost = [0, 0];
        let mut heading = 0.;
        for frame in 0..900 {
            let ms = frame * 1000 / 60;
            let grid = if collision.is_some_and(|hit| ms >= hit + 500) { &world } else { &incomplete };
            inputs.retain(|(when, seq, packet): &(u32, u64, proto::WalkSteps)| {
                if *when > ms {
                    return true;
                }
                authority.receive(packet.clone(), *seq);
                false
            });
            snapshots.retain(|(when, snap): &(u32, proto::WalkPose)| {
                if *when > ms {
                    return true;
                }
                let before = feet;
                prediction.reconcile(grid, &mut feet, snap);
                if collision.is_some() {
                    largest = largest.max(before.distance(feet));
                }
                false
            });
            let input = Stride { right: if ms < 10000 { 1. } else { 0. }, ..Default::default() };
            if prediction.advance(grid, &mut feet, input, 1. / 60.) {
                let (last, packet) = prediction.packet().unwrap();
                local_steps.push(feet);
                if let Some(when) = delivery(&mut up, ms) {
                    inputs.push((when, last, packet));
                } else {
                    lost[0] += 1;
                }
            }
            if frame % 2 == 1 {
                let before = server;
                authority.advance(&world, &mut server, &mut heading, 2. * DT);
                if collision.is_none()
                    && server.x > 11.5
                    && before == server
                    && !world.clear_segment(server.xz(), server.xz() + Vec2::X * 0.1)
                {
                    collision = Some(ms);
                }
                if let Some(when) = delivery(&mut down, ms) {
                    snapshots.push((when, pose(authority.applied, server)));
                } else {
                    lost[1] += 1;
                }
                if (500..7000).contains(&ms) {
                    errors.push(server.distance(feet));
                    applied_errors.push(server.distance(local_steps[authority.applied as usize]));
                }
                if collision.is_some() && server.distance(feet + prediction.visual_offset) > 0.01 {
                    last_visible_error = Some(ms);
                }
            }
        }
        errors.sort_by(f32::total_cmp);
        applied_errors.sort_by(f32::total_cmp);
        let p95 = |samples: &[f32]| samples[(samples.len() * 95).div_ceil(100) - 1];
        let hit = collision.expect("world grid blocked the capsule");
        let settle_ms = last_visible_error.unwrap() + 34 - hit;
        println!(
            "S5 seeded walking: {} samples, simultaneous p95 {:.4} m, same input p95 {:.4} m, lost {lost:?}; collision at {hit} ms, largest capsule correction {largest:.4} m, visual within 1 cm after {settle_ms} ms",
            errors.len(),
            p95(&errors),
            p95(&applied_errors)
        );
        assert!(p95(&errors) < 0.1 && p95(&applied_errors) < 0.001);
        assert!(lost.iter().all(|&n| n > 0));
        assert!(largest > 0.01 && settle_ms < 1500);
        assert!(feet.distance(server) < 0.001 && prediction.visual_offset.length() < 0.001);
    }
}

#[cfg(test)]
pub(crate) mod shadow;

#[cfg(test)]
mod credit;
