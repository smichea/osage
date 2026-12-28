// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A short replay window for interacting autonomous walkers on a coordinated clock.
use super::{Live, ResidentClock};
use crate::{
    TICK_HZ, WalkTick,
    passers::{Patrol, Refuge, Walkers, schedule, steer},
    walk::{WALK, Walk},
};
use bevy::prelude::*;
use osage_world_module_api::Tick;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, io};

const WINDOW: u64 = TICK_HZ as u64;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Group(BTreeMap<u64, State>);

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    at: [f32; 3],
    rotation: [f32; 4],
    route: [u8; 32],
    next: usize,
    forward: bool,
    velocity: [f32; 2],
    dwell_steps: f64,
    still_seconds: f32,
    yield_remaining: f32,
    passages_yielded: u64,
    refuge: Option<Bay>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Bay {
    peer: u64,
    path: Vec<[f32; 3]>,
    next: usize,
    returning: bool,
    outward: [f32; 2],
    heading: [f32; 2],
}

fn route(patrol: &Patrol) -> [u8; 32] {
    let mut hash = Sha256::new();
    for p in &patrol.points {
        for v in p.to_array() {
            hash.update(v.to_le_bytes());
        }
    }
    hash.finalize().into()
}

impl State {
    fn capture(transform: &Transform, patrol: &Patrol) -> Self {
        Self {
            at: transform.translation.to_array(),
            rotation: transform.rotation.to_array(),
            route: route(patrol),
            next: patrol.next,
            forward: patrol.forward,
            velocity: patrol.velocity.to_array(),
            dwell_steps: patrol.dwell_steps,
            still_seconds: patrol.still_seconds,
            yield_remaining: patrol.yield_remaining,
            passages_yielded: patrol.passages_yielded,
            refuge: patrol.refuge.as_ref().map(|bay| Bay {
                peer: bay.peer,
                path: bay.path.iter().map(|p| p.to_array()).collect(),
                next: bay.next,
                returning: bay.returning,
                outward: bay.outward.to_array(),
                heading: bay.heading.to_array(),
            }),
        }
    }

    fn restore(&self, transform: &mut Transform, patrol: &mut Patrol, walk: &Walk, group: &Group) {
        let at = Vec3::from(self.at);
        let rotation = Quat::from_array(self.rotation);
        let velocity = Vec2::from(self.velocity);
        assert!(
            self.route == route(patrol)
                && self.next < patrol.points.len()
                && (self.forward || self.next + 1 < patrol.points.len())
                && (!self.forward || self.next > 0)
                && walk.holds(at.xz())
                && walk.ground(at.xz()).is_some_and(|y| (y - at.y).abs() < 0.001)
                && rotation.is_normalized()
                && velocity.length() <= WALK + 0.05
                && self.still_seconds >= 0.
                && self.yield_remaining >= 0.
                && (0.0..=2. * f64::from(patrol.dwell_ticks[usize::from(!self.forward)])).contains(&self.dwell_steps),
            "invalid resident steering checkpoint"
        );
        transform.translation = at;
        transform.rotation = rotation;
        patrol.next = self.next;
        patrol.forward = self.forward;
        patrol.velocity = velocity;
        patrol.dwell_steps = self.dwell_steps;
        patrol.still_seconds = self.still_seconds;
        patrol.yield_remaining = self.yield_remaining;
        patrol.passages_yielded = self.passages_yielded;
        patrol.refuge = self.refuge.as_ref().map(|bay| {
            assert!(
                group.0.contains_key(&bay.peer) && bay.path.len() >= 2 && bay.next < bay.path.len(),
                "invalid resident refuge"
            );
            Refuge {
                peer: bay.peer,
                path: bay.path.iter().copied().map(Vec3::from).collect(),
                next: bay.next,
                returning: bay.returning,
                outward: bay.outward.into(),
                heading: bay.heading.into(),
            }
        });
    }
}

impl Live {
    pub(crate) fn checkpointed(&self) -> bool {
        self.record
            .roster
            .epoch
            .as_ref()
            .is_some_and(|e| matches!(e.clock, ResidentClock::Checkpointed(_) | ResidentClock::Buffered(_)))
    }

    pub(crate) fn finish_release(&mut self, people: &Query<Walkers>, tick: Option<u64>) -> io::Result<()> {
        let trace = tracing::enabled!(target: "osage_residents", tracing::Level::DEBUG);
        let started = trace.then(std::time::Instant::now);
        let correction = self.dirty;
        if let Some(writer) = &mut self.writer {
            let release = tick.expect("coordinated resident release");
            writer.confirm(release.saturating_sub(WINDOW))?;
            if let Some(begin) = started {
                tracing::debug!(target: "osage_residents", tick = release, durable = writer.durable,
                    fence_ns = begin.elapsed().as_nanos() as u64, "resident fence");
            }
        }
        if self.checkpointed() {
            let now = tick.expect("coordinated resident release");
            let roster = &mut self.record.roster;
            let epoch = roster.epoch.as_mut().unwrap();
            if self.dirty || now - epoch.latest >= WINDOW {
                roster.group = Some(Group(
                    people
                        .iter()
                        .map(|(_, id, transform, patrol, _)| (id.0, State::capture(transform, patrol)))
                        .collect(),
                ));
                epoch.latest = now;
                self.dirty = true;
            }
        }
        let writing = self.dirty;
        if let Some(writer) = &self.writer {
            if writing {
                writer.submit(tick.unwrap(), self.record.roster.clone())?;
                self.dirty = false;
            }
        } else {
            self.flush()?;
        }
        if writing && let Some(started) = started {
            let duration_ns = started.elapsed().as_nanos() as u64;
            let roster = &self.record.roster;
            tracing::debug!(target: "osage_residents", tick = tick.unwrap_or_default(), duration_ns,
                residents = roster.residents.len(), active = people.iter().count(),
                saved = roster.group.as_ref().map_or(0, |g| g.0.len()),
                corrected = u8::from(correction), anchors = roster.arrivals.len(), "resident commit");
        }
        Ok(())
    }
}

pub(crate) fn recover(
    live: Option<ResMut<Live>>,
    tick: Option<Res<Tick>>,
    fixed: Option<Res<WalkTick>>,
    mut people: Query<Walkers>,
) {
    let Some(mut live) = live.filter(|live| live.checkpointed()) else { return };
    assert!(fixed.is_some(), "resident replay needs fixed walking");
    let now = tick.expect("coordinated resident release").0;
    let roster = &live.record.roster;
    let saved = roster.epoch.as_ref().unwrap().latest;
    if let Some(group) = &roster.group
        && now - saved <= WINDOW
    {
        let mut occupied = schedule::Reservations::new(group.0.len());
        for (_, id, mut transform, mut patrol, body) in &mut people {
            let state = group.0.get(&id.0).expect("resident missing from group checkpoint");
            state.restore(&mut transform, &mut patrol, &body.0, group);
            assert!(occupied.reserve(transform.translation, body.0.radius), "overlapping resident checkpoint");
        }
        assert_eq!(occupied.len(), group.0.len(), "resident population changed");
        // No player admission, network publication or intermediate writes during replay.
        for offset in 1..=now - saved {
            let mut work = WalkTick::default();
            for half in 0..2 {
                work.substeps = half;
                steer(
                    &mut people,
                    Vec::new(),
                    crate::walk_steps::DT,
                    Some(&mut work),
                    None,
                    Some(&mut live),
                    Some(saved + offset),
                );
            }
        }
    }
    if now != saved || live.record.roster.group.is_none() {
        live.dirty = true;
        live.finish_release(&people, Some(now)).expect("cannot commit recovered resident checkpoint");
    }
    // Startup always commits synchronously before admission, including catch-up.
    if matches!(live.record.roster.epoch.as_ref().unwrap().clock, ResidentClock::Buffered(_)) {
        let file = live.file.clone();
        live.writer = Some(
            super::writer::Writer::start(now, move |roster: super::Roster| {
                file.save(&super::Record { sha256: roster.digest()?, roster })
            })
            .expect("cannot start resident checkpoint writer"),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn walker() -> Patrol {
        Patrol::new(vec![Vec3::ZERO, Vec3::X], [Vec2::ZERO, Vec2::X])
    }

    fn flat() -> Walk {
        Walk::new(1., 8, 8, Vec2::splat(-4.), vec![0.; 64], Vec3::ZERO)
    }

    #[test]
    fn retreat_and_steering_survive_a_json_round_trip() {
        let mut patrol = walker();
        patrol.velocity = Vec2::new(-0.75, 0.125);
        patrol.still_seconds = 0.35;
        patrol.passages_yielded = 3;
        patrol.refuge = Some(Refuge {
            peer: 11,
            path: vec![Vec3::ZERO, Vec3::Z],
            next: 1,
            returning: false,
            outward: Vec2::X,
            heading: Vec2::Y,
        });
        let pose = Transform::from_xyz(0., 0., 0.25).with_rotation(Quat::from_rotation_y(0.7));
        let snapshot = State::capture(&pose, &patrol);
        let bytes = serde_json::to_vec(&snapshot).unwrap();
        let recovered: State = serde_json::from_slice(&bytes).unwrap();
        let group = Group(BTreeMap::from([(11, State::capture(&Transform::from_xyz(2., 0., 0.), &walker()))]));
        let mut next = walker();
        let mut transform = Transform::default();
        recovered.restore(&mut transform, &mut next, &flat(), &group);
        assert_eq!(serde_json::to_vec(&State::capture(&transform, &next)).unwrap(), bytes);
    }

    #[test]
    #[should_panic(expected = "invalid resident steering checkpoint")]
    fn a_changed_route_cannot_reuse_the_previous_corner_index() {
        let mut patrol = walker();
        let mut pose = Transform::default();
        let snapshot = State::capture(&pose, &patrol);
        patrol.points[1] = Vec3::Z;
        snapshot.restore(&mut pose, &mut patrol, &flat(), &Group(BTreeMap::new()));
    }
}
