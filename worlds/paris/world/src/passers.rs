// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Server-owned walkers following street patrols. Each accepted velocity is visible
//! to the next decision in the same fixed tick.
mod neighbours;
mod refuge;
pub(crate) mod roster;
mod schedule;

use super::{
    Grid, Ids, Striding, core, proto,
    walk::{RADIUS, StreetPatrol, WALK, Walk},
};
use bevy::prelude::*;
use neighbours::Neighbours;
use osage_world_module_api::{Discrete, EntityIds, Replicated, builtin};
use refuge::Refuge;
use std::{collections::HashMap, sync::Arc};

#[derive(Component)]
pub(super) struct BodyGrid(pub Arc<Walk>);

#[derive(Component)]
pub(super) struct Patrol {
    #[cfg(feature = "road-animation")]
    pub(super) gait: Gait,
    points: Vec<Vec3>,
    ends: [Vec2; 2],
    next: usize,
    forward: bool,
    velocity: Vec2,
    dwell_ticks: [u32; 2],
    dwell_steps: f64,
    still_seconds: f32,
    yield_remaining: f32,
    refuge: Option<Refuge>,
    passages_yielded: u64,
}

#[cfg(feature = "road-animation")]
#[derive(Default)]
pub(super) struct Gait {
    pub previous: Option<Transform>,
    pub distance_m: f64,
    pub suspended: bool,
    pub restarting: bool,
    // Temporary corners in reverse order. The original patrol stays intact.
    pub return_path: Vec<Vec3>,
}

fn facing(direction: Vec2) -> Quat {
    Quat::from_rotation_y((-direction.x).atan2(-direction.y))
}

#[cfg(feature = "road-animation")]
const RESTART_TURN: f32 = 240_f32.to_radians();

#[cfg(feature = "road-animation")]
fn restart_goal(transform: &mut Transform, goal: Vec3, speed: f32, dt: f32) -> Vec3 {
    let at = transform.translation;
    let delta = goal.xz() - at.xz();
    if delta == Vec2::ZERO {
        return at;
    }
    let heading = facing(delta);
    if speed == 0. && transform.rotation.angle_between(heading) > std::f32::consts::FRAC_PI_4 {
        transform.rotation = transform.rotation.rotate_towards(heading, RESTART_TURN * dt);
        return at;
    }
    // Limit all candidate steps before sliding and neighbour checks.
    let step = delta.clamp_length_max((speed + 9. * dt) * dt);
    at + Vec3::new(step.x, 0., step.y)
}

impl Patrol {
    #[cfg(feature = "road-animation")]
    pub(super) fn suspend(&mut self) {
        self.velocity = Vec2::ZERO;
        self.gait.suspended = true;
        self.refuge = None;
        self.still_seconds = 0.;
        self.yield_remaining = 0.;
    }

    #[cfg(feature = "road-animation")]
    pub(super) fn return_path(&self, walk: &Walk, feet: Vec3) -> Option<Vec<Vec3>> {
        if !self.gait.suspended {
            return None;
        }
        let goal = self.points[self.next].xz();
        if walk.clear_segment(feet.xz(), goal) {
            return Some(Vec::new());
        }
        let mut path = walk.route(feet.xz(), goal)?;
        path.pop();
        path.reverse();
        path.pop();
        Some(path)
    }

    fn current_goal(&self) -> Vec3 {
        #[cfg(feature = "road-animation")]
        if let Some(&corner) = self.gait.return_path.last() {
            return corner;
        }
        self.points[self.next]
    }

    fn new(points: Vec<Vec3>, ends: [Vec2; 2]) -> Self {
        Self {
            #[cfg(feature = "road-animation")]
            gait: Gait::default(),
            points,
            ends,
            next: 1,
            forward: true,
            velocity: Vec2::ZERO,
            dwell_ticks: [0; 2],
            dwell_steps: 0.,
            still_seconds: 0.,
            yield_remaining: 0.,
            refuge: None,
            passages_yielded: 0,
        }
    }

    fn record_step(&mut self, velocity: Vec2, dt: f32) {
        self.velocity = velocity;
        if self.yield_remaining > 0. {
            self.yield_remaining = (self.yield_remaining - dt).max(0.);
        } else if velocity.length_squared() < 0.01 {
            self.still_seconds += dt;
            if self.still_seconds >= 0.75 {
                self.yield_remaining = YIELD_SECONDS;
                self.still_seconds = 0.;
            }
        } else {
            self.still_seconds = 0.;
        }
    }

    fn destination(&mut self, walk: &Walk, at: Vec3) -> Vec3 {
        #[cfg(feature = "road-animation")]
        while let Some(&corner) = self.gait.return_path.last() {
            let path = &self.gait.return_path;
            let following = path.iter().rev().nth(1).copied().unwrap_or(self.points[self.next]);
            if !walk.clear_segment(at.xz(), following.xz()) {
                return corner;
            }
            self.gait.return_path.pop();
        }
        let last = self.points.len() - 1;
        let distance = at.xz().distance_squared(self.points[self.next].xz());
        if self.next == 0 || self.next == last {
            let end = usize::from(self.next == last);
            // Timed stops use the actual standing point. The ordinary arrival
            // tolerance would shorten a fixed walk by up to two substeps.
            let arrived = if self.dwell_ticks == [0; 2] {
                at.xz().distance_squared(self.ends[end]) < ARRIVAL * ARRIVAL
            } else {
                distance < 0.0005_f32.powi(2)
            };
            if arrived {
                self.dwell_steps = 2. * f64::from(self.dwell_ticks[end]);
                if self.dwell_steps > 0. {
                    self.still_seconds = 0.;
                    self.yield_remaining = 0.;
                }
                self.forward = self.next == 0;
                self.next = if self.forward { 1 } else { last - 1 };
            }
        } else {
            let following = if self.forward { self.next + 1 } else { self.next - 1 };
            // Local avoidance can carry a passer past a corner. Let it enter
            // the next leg as soon as its footprint can turn there safely.
            if distance <= 1. && walk.clear_segment(at.xz(), self.points[following].xz()) {
                self.next = following;
            }
        }
        self.points[self.next]
    }
}

/// Choose the nearest valid crossing to the street entrance. The grid may have
/// disconnected floors: check every segment by walking it with the movement rules.
fn crossing(walk: &Walk) -> Option<[[Vec3; 2]; 2]> {
    let mut cells: Vec<_> =
        walk.places_near(walk.start.xz(), 12.).filter(|p| p.distance_squared(walk.start) < 12. * 12.).collect();
    let preferred = walk.start + Vec3::new(2.5, 0., -3.5);
    cells.sort_by(|a, b| a.distance_squared(preferred).total_cmp(&b.distance_squared(preferred)));
    for centre in cells {
        let end = |axis: Vec2| {
            let mut at = centre;
            for _ in 0..30 {
                let delta = axis * 0.1;
                let next = walk.slide(at, delta);
                if (next.xz() - at.xz() - delta).length_squared() > 1e-8 {
                    return None;
                }
                at = next;
            }
            Some(at)
        };
        if walk.holds(centre.xz())
            && let [Some(w), Some(e), Some(n), Some(s)] = [Vec2::NEG_X, Vec2::X, Vec2::NEG_Y, Vec2::Y].map(end)
        {
            return Some([[w, e], [n, s]]);
        }
    }
    None
}

const ARRIVAL: f32 = 0.05;
const YIELD_SECONDS: f32 = 0.6;

/// If a corner clips the body at the requested endpoint, find a standing
/// position on that same cell within the existing patrol arrival tolerance.
fn standing_end(walk: &Walk, requested: Vec2) -> Option<Vec2> {
    if walk.holds(requested) {
        return Some(requested);
    }
    walk.height(requested)?;
    for radius in [0.01, 0.02, 0.03, 0.04, ARRIVAL - 0.001] {
        for direction in 0..16 {
            let p = requested + radius * Vec2::from_angle(std::f32::consts::TAU * direction as f32 / 16.);
            if walk.same_cell(requested, p) && walk.holds(p) {
                return Some(p);
            }
        }
    }
    None
}

pub(super) fn spawn(
    mut commands: Commands,
    grid: Res<Grid>,
    ids: Res<Ids>,
    mut entity_ids: ResMut<EntityIds>,
    tick: Option<Res<osage_world_module_api::Tick>>,
) {
    let walk = &grid.0;
    let defaults;
    let routes = match &walk.patrols {
        Some(routes) => routes,
        None => {
            defaults = crossing(walk)
                .into_iter()
                .flatten()
                .map(|ends| StreetPatrol::Ends(ends.map(|p| p.xz().to_array())))
                .collect();
            &defaults
        }
    };
    let mut profiles = HashMap::from([(RADIUS.to_bits(), walk.clone())]);
    let mut starts = schedule::Reservations::new(routes.len());
    let mut planned = Vec::new();
    let residents = walk.residents.as_ref().map(|store| {
        store.activate(&mut entity_ids, tick.as_ref().map(|t| t.0)).expect("cannot publish durable residents")
    });
    let elapsed = residents.as_ref().and_then(|(_, phase)| *phase).unwrap_or(walk.patrol_tick);
    for (slot, spec) in routes.iter().enumerate() {
        let (ends, radius) = spec.parts();
        let [from, to] = ends.map(Vec2::from);
        let walk = profiles.entry(radius.to_bits()).or_insert_with(|| Arc::new(walk.for_radius(radius)));
        let route = standing_end(walk, from).zip(standing_end(walk, to)).and_then(|(a, b)| walk.route(a, b));
        let Some(points) = route.filter(|points| points.len() >= 2) else {
            tracing::warn!(?from, ?to, "no walkable patrol route");
            continue;
        };
        let start = points[0];
        if !starts.reserve(start, radius) {
            tracing::warn!(?from, "patrol starts too close to another passer");
            continue;
        }
        let mut patrol = Patrol::new(points, [from, to]);
        patrol.dwell_ticks = spec.dwell_ticks();
        planned.push((slot, walk.clone(), patrol));
    }
    for (index, (slot, body, mut patrol)) in planned.into_iter().enumerate() {
        let id = residents.as_ref().map_or_else(|| entity_ids.next_id(), |(live, _)| Replicated(live.id(slot)));
        let anchor = residents.as_ref().and_then(|(live, _)| live.arrival(id.0));
        let start = schedule::place(&mut patrol, &body, &mut starts, index, elapsed, anchor);
        let radius = body.radius;
        let outgoing = patrol.current_goal() - start;
        let dir = if patrol.dwell_steps > 0. { -outgoing } else { outgoing };
        let discrete = Discrete::default().with(ids.content_ref, &builtin(core::BUILTIN_AVATAR)).with(
            ids.walker,
            &proto::Walker { look: id.0, passer_by: true, collision_radius_m: (radius != RADIUS).then_some(radius) },
        );
        commands.spawn((
            id,
            discrete,
            Transform::from_translation(start).with_rotation(Quat::from_rotation_y((-dir.x).atan2(-dir.z))),
            BodyGrid(body),
            patrol,
        ));
    }
    if let Some((live, Some(_))) = residents {
        commands.insert_resource(live);
    }
}

#[derive(Clone, Copy)]
struct Motion {
    radius: f32,
    at: Vec3,
    velocity: Vec2,
    /// A later walker may still choose to stand for this tick.
    undecided: bool,
}

fn separation_sq(delta: Vec2, relative_velocity: Vec2, horizon: f32) -> f32 {
    let speed_sq = relative_velocity.length_squared();
    let time = if speed_sq > 0. { (-delta.dot(relative_velocity) / speed_sq).clamp(0., horizon) } else { 0. };
    (delta + relative_velocity * time).length_squared()
}

const HORIZON: f32 = 1.;
/// Preferred space between the surfaces of two walking bodies, in metres.
const COMFORT: f32 = 0.25;

struct Clearance {
    /// Earlier decisions are final. Later walkers can still stand at their starting position.
    reserved: f32,
    /// Includes the possibility that a later walker keeps its old velocity.
    tick: f32,
    forecast: f32,
    close_approaches: usize,
}

/// Minimum surface gaps in metres. Negative values mean penetration.
fn clearance<'a>(at: Vec3, radius: f32, v: Vec2, others: impl Iterator<Item = &'a Motion>, dt: f32) -> Clearance {
    let mut reserved = 0_f32;
    let mut tick = 0_f32;
    let mut forecast = f32::INFINITY;
    let mut close_approaches = 0;
    for other in others {
        if (other.at.y - at.y).abs() >= super::walk::EYES {
            continue;
        }
        let delta = at.xz() - other.at.xz();
        let relative = v - other.velocity;
        let moving = separation_sq(delta, relative, dt);
        let committed = if other.undecided { separation_sq(delta, v, dt) } else { moving };
        let combined = radius + other.radius;
        reserved = reserved.min(committed.sqrt() - combined);
        tick = tick.min(moving.sqrt() - combined);
        let approach = separation_sq(delta, relative, HORIZON).sqrt() - combined;
        close_approaches += usize::from(approach < COMFORT);
        forecast = forecast.min(approach);
    }
    Clearance { reserved, tick: tick.min(reserved), forecast, close_approaches }
}

fn choose(
    grid: &Walk,
    at: Vec3,
    goal: Vec3,
    previous: Vec2,
    measure: impl Fn(Vec2) -> Clearance,
    dt: f32,
    yielding: bool,
) -> Vec3 {
    let wish = ((goal.xz() - at.xz()) / dt).clamp_length_max(WALK);
    let straight = grid.slide(at, wish * dt);
    let direct = measure((straight.xz() - at.xz()) / dt);
    if direct.tick >= 0. && direct.forecast >= 0. {
        return straight;
    }
    // When several streams converge, favour the same side of each walker's
    // own heading. Its actual step still has to clear the reserved space.
    let preferred = if yielding {
        Vec2::from_angle(-std::f32::consts::FRAC_PI_2).rotate(wish)
    } else if direct.close_approaches >= 2 {
        Vec2::from_angle(-std::f32::consts::FRAC_PI_4).rotate(wish)
    } else {
        wish
    };
    let mut best = at;
    let mut best_cost = f32::INFINITY;
    let mut best_gap = (f32::NEG_INFINITY, f32::NEG_INFINITY);
    let headings = [0_f32, -15., 15., -30., 30., -45., 45., -65., 65., -90., 90., -135., 135., 180.];
    let candidates = if yielding { &headings[..] } else { &headings[..11] };
    for speed in [1., 0.5, 0.] {
        for &angle in candidates {
            let movement = Vec2::from_angle(angle.to_radians()).rotate(wish) * (speed * dt);
            let next = grid.slide(at, movement);
            let v = (next.xz() - at.xz()) / dt;
            let safety = measure(v);
            let gap = (safety.reserved, safety.tick);
            let comfort = (COMFORT - safety.forecast).max(0.);
            let cost = v.distance_squared(preferred) + 0.15 * v.distance_squared(previous) + 24. * comfort * comfort;
            if gap > best_gap || (gap == best_gap && cost < best_cost) {
                best = next;
                best_gap = gap;
                best_cost = cost;
            }
            if speed == 0. {
                break;
            }
        }
    }
    best
}

struct Resident {
    id: u64,
    entity: Entity,
    motion: Motion,
    towards: Vec2,
    passages_yielded: u64,
    in_refuge: bool,
}

type Walkers<'a> = (Entity, &'a Replicated, &'a mut Transform, &'a mut Patrol, &'a BodyGrid);

pub(super) fn advance_crossing(
    crossing: Option<ResMut<super::road_queue::SignalCrossing>>,
    people: Query<(&Transform, &BodyGrid), With<Patrol>>,
    players: Query<&Transform, (With<Striding>, Without<Patrol>)>,
) {
    if let Some(mut gate) = crossing {
        let patrols = people.iter().map(|(p, body)| (p.translation, body.0.radius));
        gate.advance(patrols.chain(players.iter().map(|p| (p.translation, RADIUS))));
    }
}

pub(super) fn advance(
    time: Res<Time>,
    mut people: Query<Walkers>,
    players: Query<(&Transform, &Striding), Without<Patrol>>,
    mut fixed: Option<ResMut<super::WalkTick>>,
    crossing: Option<Res<super::road_queue::SignalCrossing>>,
    mut live: Option<ResMut<roster::Live>>,
    release: Option<Res<osage_world_module_api::Tick>>,
) {
    let first_half = fixed.as_ref().is_some_and(|t| t.substeps == 0);
    let dt = if fixed.is_some() { super::walk_steps::DT } else { time.delta_secs() };
    let crossing = crossing.as_deref().filter(|_| fixed.is_some());
    if dt <= 0. || people.is_empty() {
        return;
    }
    let neighbours: Vec<_> = players
        .iter()
        .map(|(p, s)| Motion {
            radius: RADIUS,
            at: p.translation - s.velocity * dt,
            velocity: s.velocity.xz(),
            undecided: false,
        })
        .collect();
    let tick = release.as_ref().map(|t| t.0);
    steer(&mut people, neighbours, dt, fixed.as_deref_mut(), crossing, live.as_deref_mut(), tick);
    if !first_half && let Some(mut live) = live {
        live.finish_release(&people, tick).expect("cannot commit resident activities");
    }
}

fn steer(
    people: &mut Query<Walkers>,
    mut neighbours: Vec<Motion>,
    dt: f32,
    mut fixed: Option<&mut super::WalkTick>,
    crossing: Option<&super::road_queue::SignalCrossing>,
    mut live: Option<&mut roster::Live>,
    release: Option<u64>,
) {
    let first_half = fixed.as_ref().is_some_and(|t| t.substeps == 0);
    let mut order: Vec<_> = people
        .iter()
        .map(|(entity, id, p, route, body)| Resident {
            id: id.0,
            entity,
            motion: Motion { radius: body.0.radius, at: p.translation, velocity: route.velocity, undecided: true },
            towards: route.current_goal().xz() - p.translation.xz(),
            passages_yielded: route.passages_yielded,
            in_refuge: route.refuge.is_some(),
        })
        .collect();
    order.sort_unstable_by_key(|r| r.id);
    let first = neighbours.len();
    neighbours.extend(order.iter().map(|r| r.motion));
    let mut search = Neighbours::new(&neighbours);
    for (i, resident) in order.iter().enumerate() {
        let (_, _, mut transform, mut patrol, body) = people.get_mut(resident.entity).unwrap();
        #[cfg(feature = "road-animation")]
        {
            if patrol.gait.suspended {
                neighbours[first + i].undecided = false;
                continue;
            }
            patrol.gait.previous = fixed.is_some().then_some(*transform);
        }
        let from = transform.translation;
        let destination = if patrol.dwell_steps > 0. { from } else { patrol.traffic_goal(&body.0, from, &order, i) };
        let dwelling = patrol.dwell_steps > 0.;
        if dwelling {
            let steps = f64::from(dt * (2 * crate::TICK_HZ) as f32);
            // Avoid accumulating f32 clock rounding across long 30 or 60 Hz stops.
            let rounded = steps.round();
            let elapsed = if rounded > 0. && (steps - rounded).abs() < 1e-6 { rounded } else { steps };
            patrol.dwell_steps = (patrol.dwell_steps - elapsed).max(0.);
        }
        #[cfg(feature = "road-animation")]
        let destination = if patrol.gait.restarting {
            restart_goal(&mut transform, destination, patrol.velocity.length(), dt)
        } else {
            destination
        };
        let index = first + i;
        let measure = |v| search.measure(&neighbours, index, v, dt);
        let to = if dwelling {
            from
        } else {
            choose(&body.0, from, destination, patrol.velocity, measure, dt, patrol.yield_remaining > 0.)
        };
        // Undecided patrols already reserve their stationary disc. Publish
        // a signal stop before the next walker chooses a velocity.
        let waiting = dwelling || crossing.is_some_and(|gate| gate.blocks(from, to, body.0.radius));
        let to = if waiting { from } else { to };
        let velocity = (to.xz() - from.xz()) / dt;
        search.accept(velocity);
        neighbours[index] = Motion { velocity, undecided: false, ..neighbours[index] };
        // Timestamp the completed move, before the next substep starts the wait.
        if let Some(live) = live.as_deref_mut()
            && !waiting
            && patrol.dwell_ticks != [0; 2]
            && (patrol.next == 0 || patrol.next + 1 == patrol.points.len())
            && patrol.refuge.is_none()
            && to.xz().distance_squared(patrol.points[patrol.next].xz()) < 0.0005_f32.powi(2)
        {
            live.observe(resident.id, &patrol, release, first_half).expect("cannot timestamp resident stop");
        }
        transform.translation = to;
        if velocity.length_squared() > 1e-6 {
            let heading = facing(velocity);
            #[cfg(feature = "road-animation")]
            let heading = if patrol.gait.restarting {
                let turned = transform.rotation.rotate_towards(heading, RESTART_TURN * dt);
                if velocity.length() >= WALK - 0.001 && turned.angle_between(heading) < 0.001 {
                    patrol.gait.restarting = false;
                }
                turned
            } else {
                heading
            };
            transform.rotation = heading;
        }
        if waiting {
            patrol.velocity = Vec2::ZERO;
        } else {
            patrol.record_step(velocity, dt);
        }
        if let Some(tick) = fixed.as_mut() {
            #[cfg(feature = "road-animation")]
            {
                patrol.gait.distance_m += f64::from(from.xz().distance(to.xz()));
            }
            tick.passer_steps += 1;
            tick.passer_distance_m += f64::from(to.distance(from));
        }
    }
}

#[cfg(test)]
mod tests;
