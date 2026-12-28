// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Presentation time for the remote Paris walkers. Server stamps are in seconds.

use std::collections::{HashMap, VecDeque};

use bevy::prelude::*;

const DELAY: f64 = 0.1;
const MAX_DELAY: f64 = 0.34;
const MAX_AHEAD: f64 = 0.1;
const MAX_DISTANCE: f32 = 0.5;
const RECONCILE: f64 = 0.050;
const IMMEDIATE: f32 = 0.055;
const CAPACITY: usize = 32;

#[derive(Clone, Copy)]
struct Sample {
    tick: u64,
    time: f64,
    pose: Transform,
}

#[derive(Clone, Default)]
struct Track {
    // A reliable enter has a tick but no server wall time; date it at the first datagram.
    entry: Option<(Option<u64>, Transform)>,
    samples: VecDeque<Sample>,
    delay: PlayoutDelay,
    #[cfg(test)]
    original_delay: PlayoutDelay,
    #[cfg(test)]
    abrupt_stop: bool,
    brake_short: bool,
    // Server time of correction and the display-only translation still to unwind.
    correction: Option<(f64, Vec3)>,
}

/// Estimate an actor's normal sample interval separately from an outage. Slew towards
/// its new playout delay so that presentation time never reverses at a packet boundary.
#[derive(Clone)]
struct PlayoutDelay {
    intervals: VecDeque<f64>,
    since: f64,
    from: f64,
    target: f64,
    reserve_until: f64,
}

impl Default for PlayoutDelay {
    fn default() -> Self {
        Self { intervals: VecDeque::new(), since: 0., from: DELAY, target: DELAY, reserve_until: 0. }
    }
}

impl PlayoutDelay {
    fn at(&self, now: f64) -> f64 {
        let reserved = self.reserve_until.clamp(self.since, now.max(self.since));
        let high = (self.from + (reserved - self.since) * 0.25).min(MAX_DELAY);
        let limit = (now - reserved).max(0.) * 0.25;
        high + (self.target - high).clamp(-limit, limit)
    }

    fn reserve(&mut self, now: f64) {
        self.from = self.at(now);
        self.since = now;
        self.reserve_until = now + 1.;
    }

    fn observe(&mut self, interval: f64, now: f64, margin: f64) {
        if !(0.005..=0.750).contains(&interval) {
            return;
        }
        if self.intervals.len() == 5 {
            self.intervals.pop_front();
        }
        self.intervals.push_back(interval);
        if self.intervals.len() >= 3 {
            let mut sorted = [0.; 5];
            let window = &mut sorted[..self.intervals.len()];
            for (value, gap) in window.iter_mut().zip(&self.intervals) {
                *value = *gap;
            }
            window.sort_by(f64::total_cmp);
            let median = window[window.len() / 2];
            self.from = self.at(now);
            self.since = now;
            self.target = (median + margin).clamp(DELAY, MAX_DELAY);
        }
    }
}

impl Track {
    fn push(&mut self, sample: Sample, tick_seconds: f64, now: f64) {
        if let Some(last) = self.samples.back()
            && (sample.tick <= last.tick || sample.time <= last.time)
        {
            return;
        }
        let mut predicted = None;
        if let Some(last) = self.samples.back() {
            let time = now - self.delay.at(now);
            if sample.time - last.time > 0.750 || time > sample.time || last.pose.translation == sample.pose.translation
            {
                self.correction = None;
            } else if time > last.time && self.samples.len() >= 2 {
                predicted = self.display(now).map(|p| p.translation);
            }
            #[cfg(test)]
            self.original_delay.observe(sample.time - last.time, now, 0.015);
            // Use a quarter of the prediction horizon on a typical sparse interval.
            self.delay.observe(sample.time - last.time, now, -MAX_AHEAD / 4.);
        }
        if let Some((Some(tick), pose)) = self.entry.take()
            && tick < sample.tick
        {
            self.samples.push_back(Sample {
                tick,
                time: sample.time - (sample.tick - tick) as f64 * tick_seconds,
                pose,
            });
        }
        if self.samples.len() == CAPACITY {
            self.samples.pop_front();
        }
        self.samples.push_back(sample);
        if let Some(before) = predicted {
            let after = self.at(now - self.delay.at(now)).unwrap().translation;
            let delta = before - after;
            // Settle small corrections at once. Only spread the excess over successive frames.
            let distance = delta.length();
            self.correction =
                (distance > IMMEDIATE && distance <= MAX_DISTANCE).then(|| (now, delta * (1. - IMMEDIATE / distance)));
        }
    }

    fn display(&self, now: f64) -> Option<Transform> {
        let time = now - self.delay.at(now);
        #[cfg(test)]
        let brake = !self.abrupt_stop;
        #[cfg(not(test))]
        let brake = true;
        let mut pose = self.sample_at(time, brake)?;
        if let Some((since, offset)) = self.correction
            && now >= since
            && now - since < RECONCILE
        {
            pose.translation += offset * (1. - (now - since) / RECONCILE) as f32;
            if let Some(last) = self.samples.back()
                && time > last.time
            {
                let travel = pose.translation - last.pose.translation;
                pose.translation = last.pose.translation + travel.clamp_length_max(MAX_DISTANCE);
            }
        }
        Some(pose)
    }

    fn at(&self, time: f64) -> Option<Transform> {
        self.sample_at(time, false)
    }

    fn sample_at(&self, time: f64, brake: bool) -> Option<Transform> {
        let Some(first) = self.samples.front() else { return self.entry.map(|(_, pose)| pose) };
        if time <= first.time {
            return Some(first.pose);
        }
        let mut last = first;
        for next in self.samples.iter().skip(1) {
            if time <= next.time {
                let fraction = ((time - last.time) / (next.time - last.time)) as f32;
                return Some(Transform {
                    translation: last.pose.translation.lerp(next.pose.translation, fraction),
                    rotation: last.pose.rotation.slerp(next.pose.rotation, fraction),
                    ..next.pose
                });
            }
            last = next;
        }
        let mut pose = last.pose;
        if self.samples.len() >= 2 {
            let prev = self.samples[self.samples.len() - 2];
            let interval = last.time - prev.time;
            let elapsed = time - last.time;
            // A sparse track can outrun the maximum buffer. Brake uniformly
            // over twice the horizon without increasing the distance budget.
            let sparse = interval > MAX_DELAY || self.brake_short;
            let ahead = if brake && sparse {
                let t = elapsed.min(2. * MAX_AHEAD);
                t * (1. - t / (4. * MAX_AHEAD))
            } else {
                elapsed.min(MAX_AHEAD)
            };
            let fraction = (ahead / interval) as f32;
            let travel = (last.pose.translation - prev.pose.translation) * fraction;
            pose.translation += travel.clamp_length_max(MAX_DISTANCE);
        }
        Some(pose)
    }
}

#[derive(Default)]
pub(super) struct RemoteMotion {
    tick_seconds: f64,
    // Largest observed server-minus-local offset gives the least delayed arrival.
    offset: Option<f64>,
    latest: Option<(u64, f64)>,
    server_now_at_receive: f64,
    tracks: HashMap<u64, Track>,
    // Allocated only for actors with certified coordinates. The full track owns the clock.
    translations: HashMap<u64, (u64, Track)>,
}

impl RemoteMotion {
    pub fn new(tick_hz: u32) -> Self {
        Self { tick_seconds: 1. / f64::from(tick_hz.max(1)), ..default() }
    }

    pub fn observe(&mut self, tick: u64, stamp_us: u64, local: f64) -> f64 {
        let stamp = if stamp_us == 0 { self.time_for_tick(tick) } else { stamp_us as f64 * 1e-6 };
        let advancing = self.latest.is_none_or(|(last, _)| tick > last);
        if advancing {
            self.latest = Some((tick, stamp));
            self.offset = Some(self.offset.map_or(stamp - local, |old| old.max(stamp - local)));
        }
        self.server_now_at_receive = local + self.offset.unwrap_or(0.);
        // An old reordered packet alone must not slow every walker.
        if advancing && self.server_now_at_receive - stamp > MAX_AHEAD {
            for track in self.tracks.values_mut() {
                track.delay.reserve(self.server_now_at_receive);
            }
            for (_, track) in self.translations.values_mut() {
                track.delay.reserve(self.server_now_at_receive);
            }
        }
        stamp
    }

    fn time_for_tick(&self, tick: u64) -> f64 {
        self.latest.map_or(tick as f64 * self.tick_seconds, |(last, time)| {
            time + (tick as f64 - last as f64) * self.tick_seconds
        })
    }

    pub fn enter(&mut self, id: u64, tick: Option<u64>, pose: Transform) {
        self.translations.remove(&id);
        if let Some(tick) = tick
            && self.latest.is_some()
        {
            self.push(id, tick, self.time_for_tick(tick), pose);
        } else {
            self.tracks.insert(id, Track { entry: Some((tick, pose)), ..default() });
        }
    }

    pub fn push(&mut self, id: u64, tick: u64, stamp: f64, pose: Transform) {
        let now = self.server_now_at_receive;
        let sample = Sample { tick, time: stamp, pose };
        let full = self.tracks.entry(id).or_default();
        full.push(sample, self.tick_seconds, now);
        if let Some((_, track)) = self.translations.get_mut(&id) {
            track.push(sample, self.tick_seconds, now);
            track.delay.clone_from(&full.delay);
        }
    }

    /// Only call for a current_translation value accepted in this State, after its transforms.
    pub fn certified(&mut self, id: u64, tick: u64, stamp: f64, applied: u64, xyz: Vec3) {
        let Some(full) = self.tracks.get(&id) else { return };
        if applied == 0
            || !xyz.is_finite()
            || !stamp.is_finite()
            || full.samples.back().is_some_and(|last| tick < last.tick || stamp < last.time)
            || full.entry.is_some_and(|(floor, _)| floor.is_some_and(|t| tick <= t))
        {
            return;
        }
        let (seen, track) =
            self.translations.entry(id).or_insert_with(|| (0, Track { brake_short: true, ..full.clone() }));
        if applied <= *seen || track.samples.back().is_some_and(|last| tick < last.tick || stamp < last.time) {
            return;
        }
        *seen = applied;
        // Equal ticks already have a full transform. Track::push keeps that value.
        let sample = Sample { tick, time: stamp, pose: Transform::from_translation(xyz) };
        track.push(sample, self.tick_seconds, self.server_now_at_receive);
        track.delay.clone_from(&full.delay);
    }

    pub fn leave(&mut self, id: u64) {
        self.tracks.remove(&id);
        self.translations.remove(&id);
    }

    pub fn at(&self, id: u64, local: f64) -> Option<Transform> {
        let track = self.tracks.get(&id)?;
        let now = local + self.offset.unwrap_or(0.);
        let mut pose = track.display(now)?;
        if let Some((_, translation)) = self.translations.get(&id)
            && let Some(point) = translation.display(now)
        {
            pose.translation = point.translation;
        }
        Some(pose)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pose(x: f32, yaw: f32) -> Transform {
        Transform::from_xyz(x, 0., 0.).with_rotation(Quat::from_rotation_y(yaw))
    }

    #[test]
    fn supplemental_translation_preserves_full_pose_timing_and_lifecycle() {
        let mut motion = RemoteMotion::new(30);
        let mut reference = RemoteMotion::new(30);
        for m in [&mut motion, &mut reference] {
            m.enter(5, Some(1), pose(0., 0.));
            m.observe(2, 1_000_000, 1.);
            m.push(5, 2, 1., pose(0., 0.));
        }
        motion.certified(5, 3, 1.1, 0, Vec3::X);
        motion.certified(5, 3, 1.1, 1, Vec3::NAN);
        assert!(motion.translations.is_empty());
        assert_eq!(motion.at(5, 1.1), reference.at(5, 1.1));
        motion.observe(5, 1_100_000, 1.1);
        motion.certified(5, 5, 1.1, 2, Vec3::X);
        motion.certified(5, 6, 1.15, 2, Vec3::Y);
        motion.certified(5, 4, 1.05, 3, Vec3::Y);
        assert_eq!(motion.translations[&5].0, 2);
        for m in [&mut motion, &mut reference] {
            m.observe(8, 1_200_000, 1.2);
            m.push(5, 8, 1.2, pose(0., 1.).with_scale(Vec3::splat(1.5)));
        }
        motion.certified(5, 8, 1.2, 3, Vec3::Y);
        assert!((motion.at(5, 1.2).unwrap().translation.x - 1.).abs() < 1e-5);
        assert_eq!(motion.at(5, 1.3).unwrap().translation, Vec3::ZERO);
        for hz in [30, 60, 120] {
            for frame in 0..hz {
                let now = 1.1 + f64::from(frame) / f64::from(hz);
                let actual = motion.at(5, now).unwrap();
                let expected = reference.at(5, now).unwrap();
                assert_eq!(actual.rotation, expected.rotation);
                assert_eq!(actual.scale, expected.scale);
                assert_eq!(motion.tracks[&5].delay.at(now), motion.translations[&5].1.delay.at(now));
            }
        }
        motion.leave(5);
        motion.certified(5, 9, 1.3, 4, Vec3::X);
        assert!(motion.at(5, 1.5).is_none() && motion.translations.is_empty());
        motion.enter(5, Some(10), pose(4., 1.));
        assert_eq!(motion.at(5, 2.).unwrap().translation.x, 4.);
    }

    #[test]
    fn sparse_prediction_brakes_to_the_original_stop_at_each_display_rate() {
        let mut track = Track::default();
        for (tick, time) in [(1, 1.), (16, 1.5)] {
            track.push(Sample { tick, time, pose: pose(time as f32, 0.) }, 1. / 30., time);
        }
        for hz in [30, 60, 120] {
            let mut last = 1.5;
            let mut speed = 1.;
            for frame in 1..=hz / 5 {
                let now = 1.6 + f64::from(frame) / f64::from(hz);
                let x = track.display(now).unwrap().translation.x;
                let next = (x - last) * hz as f32;
                assert!(next > 0. && next < speed);
                assert!(x <= track.at(now - DELAY).unwrap().translation.x);
                last = x;
                speed = next;
            }
            assert_eq!(last, 1.6);
            assert_eq!(track.display(50.).unwrap().translation.x, last);
        }
    }

    #[test]
    fn irregular_deliveries_and_one_lost_packet_keep_a_constant_stride() {
        // A 30 Hz sender. Variable transit of 13..58 ms, with one lost transform.
        let delays = [13., 45., 21., 58., 18., 29., 37.];
        let mut packets: Vec<_> = (0..=90_u64)
            .filter(|tick| *tick != 37)
            .map(|tick| {
                let time = tick as f64 / 30.;
                (time + delays[tick as usize % delays.len()] / 1000., tick, time)
            })
            .collect();
        packets.sort_by(|a, b| a.0.total_cmp(&b.0));
        for hz in [30, 60, 120] {
            let mut next = 0;
            let mut motion = RemoteMotion::new(30);
            let mut latest = 0_f32;
            let mut old_position = 0.;
            let mut previous = 0.;
            let mut old_peak = 0_f32;
            let mut peak = 0_f32;
            let mut yaw_error = 0_f32;
            for frame in 0..3 * hz {
                let local = f64::from(frame) / f64::from(hz);
                while let Some(&(arrival, tick, sent)) = packets.get(next)
                    && arrival <= local
                {
                    let stamp = motion.observe(tick, (1_000_000. * sent).round() as u64, local);
                    motion.push(7, tick, stamp, pose(1.4 * sent as f32, sent as f32 * 0.5));
                    latest = latest.max(1.4 * sent as f32);
                    next += 1;
                }
                let Some(rendered) = motion.at(7, local) else { continue };
                let position = rendered.translation.x;
                let before = old_position;
                old_position += (latest - old_position) * (10. / hz as f32);
                if frame > hz / 2 {
                    peak = peak.max(((position - previous) * hz as f32 - 1.4).abs());
                    old_peak = old_peak.max(((old_position - before) * hz as f32 - 1.4).abs());
                    let expected = Quat::from_rotation_y(position / 1.4 * 0.5);
                    yaw_error = yaw_error.max(rendered.rotation.angle_between(expected).abs());
                }
                previous = position;
            }
            eprintln!(
                "{hz} Hz: peak speed error {old_peak:.6} -> {peak:.6} m/s; peak heading error {yaw_error:.6} rad"
            );
            assert!(peak < 0.001 && old_peak > 0.1);
            assert!(yaw_error < 0.002);
        }
    }

    #[test]
    fn long_loss_freezes_within_bounds_and_confirmed_stop_remains_still() {
        let mut motion = RemoteMotion::new(10);
        motion.enter(7, Some(0), pose(0., 0.));
        assert_eq!(motion.at(7, 0.).unwrap().translation.x, 0.);
        let stamp = motion.observe(1, 1_100_000, 0.1);
        motion.push(7, 1, stamp, pose(0.2, 0.2));
        let x = |m: &RemoteMotion, time| m.at(7, time).unwrap().translation.x;
        assert!((x(&motion, 0.15) - 0.1).abs() < 1e-6);
        assert!((x(&motion, 0.25) - 0.3).abs() < 1e-6);
        assert!((x(&motion, 0.3) - 0.4).abs() < 1e-6);
        assert_eq!(x(&motion, 2.), x(&motion, 20.));
        // New and repeated authoritative location at rest following the outage.
        for tick in [21, 22] {
            let local = tick as f64 / 10.;
            let stamp = motion.observe(tick, 1_000_000 + tick * 100_000, local);
            motion.push(7, tick, stamp, pose(0.2, 0.2));
        }
        assert_eq!(x(&motion, 2.4), 0.2);
        assert_eq!(x(&motion, 20.), 0.2);
        // A fast update still obeys the independent spatial bound.
        motion.push(7, 23, 3.3, pose(10., 0.));
        assert!((x(&motion, 20.) - 10.5).abs() < 1e-6);
    }

    #[test]
    fn only_a_late_advancing_clock_reserves_delay_and_release_needs_no_packets() {
        let mut motion = RemoteMotion::new(30);
        motion.observe(10, 1_000_000, 0.);
        motion.enter(7, Some(10), pose(0., 0.));
        motion.observe(9, 800_000, 0.1);
        assert_eq!(motion.tracks[&7].delay.at(2.), DELAY);
        motion.observe(11, 1_033_333, 0.15);
        let delay = &motion.tracks[&7].delay;
        for (now, expected) in [(1.15, DELAY), (1.55, 0.2), (2.15, MAX_DELAY), (2.55, 0.24), (3.15, DELAY)] {
            assert!((delay.at(now) - expected).abs() < 1e-6);
        }
    }

    #[test]
    fn reversal_reconciles_translation_only_and_discards_stale_corrections() {
        let sample = |tick, time, x| Sample { tick, time, pose: pose(x, x) };
        let mut track = Track::default();
        track.push(sample(1, 1., 0.), 0.1, 1.);
        track.push(sample(2, 1.1, 0.2), 0.1, 1.1);
        let before = track.display(1.3).unwrap();
        track.push(sample(4, 1.3, -0.2), 0.1, 1.3);
        let after = track.display(1.3).unwrap();
        assert!((before.translation.distance(after.translation) - IMMEDIATE).abs() < 1e-5);
        assert!(after.rotation.angle_between(track.at(1.2).unwrap().rotation).abs() < 0.001);
        let residual = |t| track.display(t).unwrap().translation.distance(track.at(t - DELAY).unwrap().translation);
        assert!((residual(1.325) - residual(1.3) * 0.5).abs() < 1e-5);
        assert_eq!(residual(1.351), 0.);
        // A late packet cannot change the active correction. A confirmed stop cancels it.
        track.push(sample(3, 1.2, 40.), 0.1, 1.31);
        assert_eq!(track.display(1.3).unwrap().translation, after.translation);
        track.push(sample(5, 1.32, -0.2), 0.1, 1.32);
        assert!(track.correction.is_none());
        assert_eq!(track.display(2.).unwrap().translation.x, -0.2);
    }

    #[test]
    fn sparse_updates_adapt_playout_without_reversing_time_or_extending_prediction() {
        let mut motion = RemoteMotion::new(30);
        let mut last_view = -1.;
        for frame in 0_u32..=240 {
            let local = f64::from(frame) / 60.;
            if frame % 18 == 0 {
                let tick = frame / 2;
                let stamp = motion.observe(tick.into(), 10_000_000 + 50_000 * u64::from(frame) / 3, local);
                motion.push(7, tick.into(), stamp, pose(local as f32, 0.));
            }
            let track = &motion.tracks[&7];
            let now = local + motion.offset.unwrap();
            let view = now - track.delay.at(now);
            assert!(view > last_view);
            last_view = view;
        }
        let track = &motion.tracks[&7];
        assert!((track.delay.at(14.) - 0.275).abs() < 1e-5);
        let latest = track.samples.back().unwrap().pose.translation.x;
        assert!((motion.at(7, 6.).unwrap().translation.x - latest - 0.1).abs() < 1e-5);
        for (tick, time_us) in [(180, 6_000_000), (189, 6_300_000)] {
            let stamp = motion.observe(tick, 10_000_000 + time_us, time_us as f64 * 1e-6);
            motion.push(7, tick, stamp, pose(latest, 0.));
        }
        assert_eq!(motion.at(7, 7.).unwrap().translation.x, latest);
        motion.leave(7);
        motion.enter(7, None, pose(40., 0.));
        assert_eq!(motion.tracks[&7].delay.at(14.), DELAY);
        assert_eq!(motion.at(7, 15.).unwrap().translation.x, 40.);
    }

    #[test]
    fn leave_reentry_does_not_cross_the_gap_or_replay_a_late_pose() {
        let mut motion = RemoteMotion::new(30);
        motion.observe(60, 2_000_000, 2.);
        motion.enter(7, Some(60), pose(1., 0.));
        motion.push(7, 61, 2.033, pose(2., 0.));
        motion.leave(7);
        assert!(motion.at(7, 2.1).is_none());
        motion.enter(7, Some(64), pose(40., 1.));
        motion.push(7, 62, 2.067, pose(3., 0.));
        motion.push(7, 64, 2.133, pose(4., 0.));
        for t in [2.1, 2.133, 2.2] {
            assert_eq!(motion.at(7, t).unwrap().translation.x, 40.);
        }
        motion.enter(9, None, pose(10., 0.));
        assert_eq!(motion.at(9, 3.).unwrap().translation.x, 10.);
        assert_eq!(motion.at(7, 3.).unwrap().translation.x, 40.);
    }
}

#[cfg(test)]
mod replay;
