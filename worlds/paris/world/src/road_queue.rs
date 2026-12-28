// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A fixed-step queue on one explicitly permitted, straight through movement.
//! The caller owns the signal plan and downstream reservation. Each chassis
//! runs its existing road solver. Longitudinal separation is checked every step.
use crate::road_vehicle::{
    DriverInput, RADIUS, RoadSurface, RoadVehicle, STEP_SECONDS, VehicleState, WHEELS, chassis_vertices, ride_height,
};
use bevy::math::{Quat, Vec2, Vec3};

/// Directed lane connection in visit metres. The stop line is perpendicular
/// to the unit heading. The exit is measured from that line along the heading.
#[derive(Clone, Copy, Debug)]
pub struct ThroughMovement {
    pub approach: u32,
    pub exit: u32,
    pub stop_xz: [f32; 2],
    pub forward_xz: [f32; 2],
    pub exit_m: f32,
    pub speed_m_s: f32,
    pub gap_m: f32,
}

/// One repeating signal group, in 60 Hz road steps. New releases close
/// before green ends to allow the front bumper to reach the line.
#[derive(Clone, Copy, Debug)]
pub struct Signal {
    pub red_steps: u32,
    pub green_steps: u32,
    pub entry_margin_steps: u32,
}

impl Signal {
    pub fn cycle_steps(self) -> u64 {
        u64::from(self.red_steps) + u64::from(self.green_steps)
    }

    fn green_remaining(self, tick: u64) -> u64 {
        let phase = tick % self.cycle_steps();
        if phase < u64::from(self.red_steps) { 0 } else { self.cycle_steps() - phase }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Passage {
    /// Completed step numbers. A release reserves the crossing and downstream space.
    pub released: Option<u64>,
    pub entered: Option<u64>,
    pub cleared: Option<u64>,
}

#[derive(Clone, Copy)]
struct Position {
    front: f32,
    rear: f32,
    speed: f32,
}

impl ThroughMovement {
    fn position(self, state: VehicleState) -> Result<Position, &'static str> {
        let axis = Vec3::new(self.forward_xz[0], 0., self.forward_xz[1]);
        let origin = Vec3::new(self.stop_xz[0], 0., self.stop_xz[1]);
        let delta = Vec3::from_array(state.center_m) - origin;
        let local = Quat::from_array(state.rotation_xyzw).inverse() * axis;
        if !delta.is_finite() || !local.is_finite() || local.z < 0.99 || delta.cross(axis).y.abs() > 0.1 {
            return Err("chassis is off the straight approach");
        }
        if !state.wheel_contacts.iter().all(|&hit| hit)
            || !state.wheel_loads_n.iter().all(|&load| load.is_finite() && load > 0.)
        {
            return Err("lost road support");
        }
        // The hull is centrally symmetric. Project its actual corners, including pitch.
        let extent = chassis_vertices().map(|p| local.dot(Vec3::from_array(p))).fold(0., f32::max);
        let at = delta.dot(axis);
        let speed = Vec3::from_array(state.velocity_m_s).dot(axis);
        if !speed.is_finite() || !at.is_finite() {
            return Err("invalid chassis motion");
        }
        Ok(Position { front: at + extent, rear: at - extent, speed })
    }
}

/// Caller-supplied flat approach and downstream road. Centres are signed
/// distances along the lane from the stop line, nearest first.
pub struct FlatApproach {
    pub vertices: Vec<[f32; 3]>,
    pub triangles: Vec<[u32; 3]>,
    pub surface: RoadSurface,
    pub centres_m: Vec<f32>,
}

/// Continuous observation in queue order. Ray wheels have no independent
/// inertia. Their rolling rate follows the longitudinal mount velocity.
#[derive(Clone, Copy, Debug)]
pub struct TrafficMotion {
    pub tick: u64,
    pub physical: bool,
    pub center_m: [f32; 3],
    pub rotation_xyzw: [f32; 4],
    pub velocity_m_s: [f32; 3],
    pub angular_velocity_rad_s: [f32; 3],
    pub wheel_velocity_m_s: [[f32; 3]; 4],
    pub rolling_rad_s: [f32; 4],
}

impl TrafficMotion {
    fn new(tick: u64, physical: bool, center: Vec3, orientation: Quat, velocity: Vec3, angular: Vec3) -> Self {
        let wheels = WHEELS.map(|offset| velocity + angular.cross(orientation * Vec3::from_array(offset)));
        Self {
            tick,
            physical,
            center_m: center.to_array(),
            rotation_xyzw: orientation.to_array(),
            velocity_m_s: velocity.to_array(),
            angular_velocity_rad_s: angular.to_array(),
            wheel_velocity_m_s: wheels.map(|v| v.to_array()),
            rolling_rad_s: wheels.map(|v| v.dot(orientation * Vec3::Z) / RADIUS),
        }
    }
}

/// A single FIFO from the stop line back. No permission is inferred from a
/// road axis. The caller must establish the movement before creating a queue.
pub struct SignalQueue {
    lane: ThroughMovement,
    signal: Signal,
    cars: Vec<RoadVehicle>,
    approach: Option<FlatApproach>,
    positions: Vec<Position>,
    passages: Vec<Passage>,
    tick: u64,
    cleared: usize,
    failed: bool,
    pub(crate) downstream_stop: Option<f32>,
}

impl SignalQueue {
    /// Admit stationary vehicles in front-to-back order at the start of red.
    pub fn new(lane: ThroughMovement, signal: Signal, cars: Vec<RoadVehicle>) -> Result<Self, &'static str> {
        Self::validate(lane, signal, cars.len())?;
        let mut positions = Vec::with_capacity(cars.len());
        let mut limit = 0.;
        for car in &cars {
            let state = car.state();
            let pos = lane.position(state)?;
            if state.tick != 0 || pos.front > limit || pos.speed.abs() > 0.001 {
                return Err("expected a stationary queue behind the line with clear gaps");
            }
            positions.push(pos);
            limit = pos.rear - lane.gap_m;
        }
        let passages = vec![Passage::default(); cars.len()];
        Ok(Self {
            lane,
            signal,
            cars,
            approach: None,
            positions,
            passages,
            tick: 0,
            cleared: 0,
            failed: false,
            downstream_stop: None,
        })
    }

    fn validate(lane: ThroughMovement, signal: Signal, count: usize) -> Result<(), &'static str> {
        if lane.approach == lane.exit
            || !Vec2::from_array(lane.forward_xz).is_normalized()
            || !Vec2::from_array(lane.stop_xz).is_finite()
            || ![lane.exit_m, lane.speed_m_s, lane.gap_m].iter().all(|x| x.is_finite() && *x > 0.)
            || signal.red_steps == 0
            || signal.green_steps <= signal.entry_margin_steps
            || count == 0
        {
            return Err("invalid movement, signal or queue");
        }
        Ok(())
    }

    /// Seed a convoy travelling at the lane speed. The caller certifies
    /// continuous level support upstream. Check all four rays on promotion.
    pub fn approaching(lane: ThroughMovement, signal: Signal, road: FlatApproach) -> Result<Self, &'static str> {
        let count = road.centres_m.len();
        Self::validate(lane, signal, count)?;
        let height = road.vertices.first().ok_or("missing road")?[1];
        if road.triangles.is_empty()
            || road.triangles.iter().flatten().any(|&i| i as usize >= road.vertices.len())
            || road.vertices.iter().any(|v| v[1] != height || !Vec3::from_array(*v).is_finite())
        {
            return Err("expected a level road mesh");
        }
        let half = chassis_vertices().map(|p| p[2]).fold(0., f32::max);
        let mut limit = -0.5 - lane.speed_m_s.powi(2) / 3.;
        let mut positions = Vec::with_capacity(count);
        for &at in &road.centres_m {
            if !at.is_finite() || at + half > limit {
                return Err("insufficient stopping room or initial separation");
            }
            positions.push(Position { front: at + half, rear: at - half, speed: lane.speed_m_s });
            limit = at - half - lane.gap_m;
        }
        Ok(Self {
            lane,
            signal,
            cars: Vec::new(),
            approach: Some(road),
            positions,
            passages: vec![Passage::default(); count],
            tick: 0,
            cleared: 0,
            failed: false,
            downstream_stop: None,
        })
    }

    /// One observation per seed, including distant cars without solver bodies.
    pub fn motions(&self) -> impl Iterator<Item = TrafficMotion> + '_ {
        let solved = self.states().map(|s| {
            TrafficMotion::new(
                s.tick,
                true,
                s.center_m.into(),
                Quat::from_array(s.rotation_xyzw),
                s.velocity_m_s.into(),
                s.angular_velocity_rad_s.into(),
            )
        });
        let [x, z] = self.lane.forward_xz;
        let orientation = Quat::from_rotation_y(x.atan2(z));
        let axis = orientation * Vec3::Z;
        let [ox, oz] = self.lane.stop_xz;
        let distant = self.approach.iter().flat_map(move |road| {
            let origin = Vec3::new(ox, ride_height(road.vertices[0][1]), oz);
            self.positions[self.cars.len()..].iter().map(move |pos| {
                let center = origin + Vec3::new(x, 0., z) * (0.5 * (pos.front + pos.rear));
                TrafficMotion::new(self.tick, false, center, orientation, axis * pos.speed, Vec3::ZERO)
            })
        });
        solved.chain(distant)
    }

    fn promote(&mut self) -> Result<(), &'static str> {
        let Some(road) = &self.approach else { return Ok(()) };
        let speed = self.lane.speed_m_s;
        // One second of travel beyond the controller's stopping envelope.
        let horizon = speed.powi(2) / 3. + speed;
        while self.cars.len() < self.positions.len() {
            let i = self.cars.len();
            let limit = if i == 0 { -0.5 } else { (-0.5_f32).min(self.positions[i - 1].rear - self.lane.gap_m) };
            let pos = self.positions[i];
            if limit - pos.front > horizon {
                break;
            }
            let at = (pos.front + pos.rear) * 0.5;
            let spawn = Vec2::from_array(self.lane.stop_xz) + Vec2::from_array(self.lane.forward_xz) * at;
            let mut car = RoadVehicle::new(
                road.vertices.clone(),
                road.triangles.clone(),
                spawn.to_array(),
                self.lane.forward_xz,
                road.surface,
            )
            .map_err(|_| "unsupported road at promotion")?;
            car.join_cruise(self.tick, speed).map_err(|_| "invalid approach speed")?;
            self.positions[i] = self.lane.position(car.state())?;
            self.cars.push(car);
        }
        Ok(())
    }

    pub fn passages(&self) -> &[Passage] {
        &self.passages
    }

    pub(crate) fn car_at(&self, index: usize) -> &RoadVehicle {
        &self.cars[index]
    }

    /// Only the physical prefix has wheel forces and road contacts.
    pub fn states(&self) -> impl Iterator<Item = VehicleState> + '_ {
        self.cars.iter().map(RoadVehicle::state)
    }

    pub fn remaining(&self) -> usize {
        self.positions.len() - self.cleared
    }

    /// Advance all chassis once from the same observation. A clear exit is
    /// an offer for one car. An accepted reservation survives red or a later
    /// refusal. The leader must vacate the exit before another release.
    pub fn step(&mut self, exit_clear: bool) -> Result<(), &'static str> {
        if self.failed {
            return Err("queue stopped after invalid motion");
        }
        self.failed = true;
        self.promote()?;
        let green = self.signal.green_remaining(self.tick);
        self.tick += 1;
        let mut limit = self.downstream_stop.unwrap_or(f32::INFINITY);
        for (i, ((car, pos), passage)) in
            self.cars.iter_mut().zip(&mut self.positions).zip(&mut self.passages).enumerate()
        {
            if i == self.cleared
                && passage.released.is_none()
                && exit_clear
                && green > u64::from(self.signal.entry_margin_steps)
                && pos.front >= -0.75
                && pos.speed.abs() < 0.25
            {
                passage.released = Some(self.tick);
            }
            let target = if passage.released.is_some() { limit } else { limit.min(-0.5) };
            let room = target - pos.front;
            let speed = (3. * room.max(0.)).sqrt().min(self.lane.speed_m_s);
            let input = if room <= 0.05 {
                DriverInput { brake: 1., ..Default::default() }
            } else {
                DriverInput {
                    throttle: ((speed - pos.speed) * 1.1).clamp(0., 1.),
                    brake: ((pos.speed - speed) * 0.75).clamp(0., 1.),
                    steering: 0.,
                }
            };
            // Followers see the leader's pre-step rear bumper.
            limit = pos.rear - self.lane.gap_m;
            *pos = self.lane.position(car.step(input))?;
        }
        if let Some(road) = &self.approach {
            // Derive both ends from the seed to avoid accumulating distance
            // error or changing hull length over long approaches.
            let half = chassis_vertices().map(|p| p[2]).fold(0., f32::max);
            let elapsed = self.tick as f64 * f64::from(STEP_SECONDS);
            for (pos, &start) in self.positions.iter_mut().zip(&road.centres_m).skip(self.cars.len()) {
                let at = (f64::from(start) + elapsed * f64::from(pos.speed)) as f32;
                pos.front = at + half;
                pos.rear = at - half;
            }
        }
        for pair in self.positions.windows(2) {
            if pair[0].rear <= pair[1].front {
                return Err("queue hulls overlap");
            }
        }
        for (pos, passage) in self.positions.iter().zip(&mut self.passages) {
            if pos.front > 0. && passage.entered.is_none() {
                if passage.released.is_none() || green == 0 {
                    return Err("crossed the stop line without green and reserved space");
                }
                passage.entered = Some(self.tick);
            }
            if pos.rear >= self.lane.exit_m && passage.cleared.is_none() {
                passage.cleared = Some(self.tick);
                self.cleared += 1;
            }
        }
        self.failed = false;
        Ok(())
    }
}

/// Optional shared crossing for patrols and controlled walkers in FixedParisWalk.
/// The caller supplies one level crossing, with routes wholly inside the
/// longitudinal span of the junction wherever they traverse the lane.
#[derive(bevy::prelude::Resource)]
pub struct SignalCrossing {
    queue: SignalQueue,
    floor_y: f32,
    half_width: f32,
    exit_clear: bool,
    walk_open: bool,
    failure: Option<&'static str>,
}

impl SignalCrossing {
    pub fn new(queue: SignalQueue, floor_y: f32, half_width: f32) -> Result<Self, &'static str> {
        // Cover the chassis including permitted heading and lateral errors.
        if !floor_y.is_finite() || !half_width.is_finite() || half_width < 1.5 || queue.tick != 0 || queue.failed {
            return Err("invalid crossing geometry or queue already started");
        }
        Ok(Self { queue, floor_y, half_width, exit_clear: true, walk_open: false, failure: None })
    }

    pub fn queue(&self) -> &SignalQueue {
        &self.queue
    }

    pub(super) fn set_wetness(&mut self, wetness: f32) {
        for car in &mut self.queue.cars {
            car.set_wetness(wetness);
        }
    }

    pub fn set_exit_clear(&mut self, clear: bool) {
        self.exit_clear = clear;
    }

    pub fn walk_open(&self) -> bool {
        self.walk_open
    }

    pub fn failure(&self) -> Option<&'static str> {
        self.failure
    }

    // Conservative swept bounds of a walker in the directed lane frame.
    fn intersects(&self, a: Vec3, b: Vec3, radius: f32) -> bool {
        let lane = self.queue.lane;
        let axis = Vec2::from_array(lane.forward_xz);
        let local = |p: Vec3| {
            let delta = Vec2::new(p.x, p.z) - Vec2::from_array(lane.stop_xz);
            Vec2::new(axis.perp_dot(delta), axis.dot(delta))
        };
        let lo = local(a).min(local(b)) - Vec2::splat(radius);
        let hi = local(a).max(local(b)) + Vec2::splat(radius);
        a.y.min(b.y) < self.floor_y + crate::walk::EYES
            && a.y.max(b.y) > self.floor_y - crate::walk::EYES
            && lo.x <= self.half_width
            && hi.x >= -self.half_width
            && lo.y <= lane.exit_m
            && hi.y >= 0.
    }

    pub(super) fn advance(&mut self, mut walkers: impl Iterator<Item = (Vec3, f32)>) {
        if self.failure.is_some() {
            return;
        }
        // Decide from the same pre-step state. A car clearing during this
        // step or a pedestrian leaving during it frees space next step.
        let q = &self.queue;
        let reserved = q.passages.get(q.cleared).is_some_and(|p| p.released.is_some());
        self.walk_open = !reserved && q.signal.green_remaining(q.tick) == 0;
        let occupied = walkers.any(|(at, radius)| self.intersects(at, at, radius));
        if let Err(error) = self.queue.step(self.exit_clear && !occupied) {
            self.failure = Some(error);
            self.walk_open = false;
        }
    }

    pub(super) fn blocks(&self, from: Vec3, to: Vec3, radius: f32) -> bool {
        !self.walk_open && !self.intersects(from, from, radius) && self.intersects(from, to, radius)
    }
}
