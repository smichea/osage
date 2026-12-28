// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Admission of a region-owned road vehicle on a verified visit surface.
use crate::{
    WalkTick, passers, proto,
    road_queue::{Signal, SignalCrossing, SignalQueue, ThroughMovement},
    road_vehicle::{DriverInput, RoadSurface, RoadVehicle, VehicleState},
    types,
};
use bevy::prelude::*;
use osage_world_module_api::{
    Discrete, EntityIds, Replicated, Schema, SpatialInterest, TypeSpec, Volatile, WorldModule,
};
use std::sync::Mutex;

#[cfg(feature = "road-animation")]
pub mod physical;

/// One validated chassis, moved from the visit loader into the authoritative region.
#[derive(Component)]
pub struct Driver {
    key: String,
    car: RoadVehicle,
    crossing: Option<DeckCrossing>,
    #[cfg(feature = "road-animation")]
    motion: Option<crate::road_vehicle::impact::animation::HumanMotion>,
}

impl Driver {
    pub fn new(key: String, car: RoadVehicle) -> Self {
        Self {
            key,
            car,
            crossing: None,
            #[cfg(feature = "road-animation")]
            motion: None,
        }
    }

    /// Use with ImpactVisit in a spatial fixed-walk region.
    #[cfg(feature = "road-animation")]
    pub fn with_patrol_impacts(mut self, motion: crate::road_vehicle::impact::animation::HumanMotion) -> Self {
        self.motion = Some(motion);
        self
    }

    pub fn with_deck_crossing(mut self) -> Self {
        self.crossing = Some(DeckCrossing::new(self.car.state()));
        self
    }

    /// Run an independent driving trial on the same validated chassis and road.
    pub fn into_vehicle(self) -> RoadVehicle {
        self.car
    }
}

/// Longitudinal drive from the admitted pose. Loss of support or reaching the target latches the brake.
pub struct DeckCrossing {
    origin: [f32; 3],
    forward: [f32; 2],
    parking: bool,
}

impl DeckCrossing {
    pub fn new(initial: VehicleState) -> Self {
        let [x, y, z, w] = initial.rotation_xyzw;
        Self { origin: initial.center_m, forward: [2. * (x * z + w * y), 1. - 2. * (x * x + y * y)], parking: false }
    }

    pub fn parking(&self) -> bool {
        self.parking
    }

    pub fn input(&mut self, state: VehicleState) -> DriverInput {
        let travel = (state.center_m[0] - self.origin[0]) * self.forward[0]
            + (state.center_m[2] - self.origin[2]) * self.forward[1];
        self.parking |= travel >= 100.2
            || !state.wheel_contacts.iter().all(|&hit| hit)
            || !state.wheel_loads_n.iter().all(|&load| load > 0.);
        if state.tick < 120 || self.parking {
            return DriverInput { brake: 1., ..Default::default() };
        }
        let speed = state.velocity_m_s[0].hypot(state.velocity_m_s[2]);
        let target = (3. * (100.2 - travel).max(0.)).sqrt().clamp(0.9, 8.);
        DriverInput {
            throttle: ((target - speed) * 1.1).clamp(0., 1.),
            brake: ((speed - target) * 0.75).clamp(0., 1.),
            steering: 0.,
        }
    }
}

fn pose(state: VehicleState) -> Transform {
    Transform::from_translation(Vec3::from_array(state.center_m)).with_rotation(Quat::from_array(state.rotation_xyzw))
}

const PASSY_SIGNAL: &str = "paris.passy_signal/1";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PassyPlan {
    Solo,
    Convoy,
    /// Hold the downstream offer until a player reaches the near kerb.
    Encounter,
}

/// A queue on the authored straight at the combined S6 crossing.
pub struct PassyDrive {
    key: String,
    gate: SignalCrossing,
    wait_at: Option<Vec2>,
}

impl PassyDrive {
    pub fn new(
        key: String,
        ends: [[f32; 2]; 2],
        road: crate::walk::TriangleMesh,
        plan: PassyPlan,
    ) -> Result<Self, String> {
        let [start, end] = ends.map(Vec2::from);
        let across = (end - start).normalize();
        if key.is_empty() || !across.is_finite() || (start.distance(end) - 11.4).abs() > 0.01 {
            return Err("invalid Passy crossing".into());
        }
        let forward = -across.perp();
        let stop = start + across * 7.5 - forward * 3.;
        let lane = ThroughMovement {
            approach: 1,
            exit: 2,
            stop_xz: stop.to_array(),
            forward_xz: forward.to_array(),
            exit_m: 6.,
            speed_m_s: 6.,
            gap_m: 2.,
        };
        let (count, green_steps, parking) = match plan {
            PassyPlan::Solo => (1, 120, 22.),
            PassyPlan::Convoy | PassyPlan::Encounter => (8, 960, 58.),
        };
        let mut cars = Vec::with_capacity(count);
        for index in 0..count {
            let at = stop - forward * (2.55 + 6.5 * index as f32);
            cars.push(RoadVehicle::new(
                road.0.clone(),
                road.1.clone(),
                at.to_array(),
                lane.forward_xz,
                RoadSurface::DryAsphalt,
            )?);
        }
        let signal = Signal { red_steps: 480, green_steps, entry_margin_steps: 90 };
        let mut queue = SignalQueue::new(lane, signal, cars)?;
        queue.downstream_stop = Some(parking);
        let wait_at = (plan == PassyPlan::Encounter).then_some(start);
        let mut gate = SignalCrossing::new(queue, -0.65, 1.5)?;
        gate.set_exit_clear(wait_at.is_none());
        Ok(Self { key, gate, wait_at })
    }
}

#[derive(Component)]
pub(super) struct PassyCar {
    slot: usize,
    permission: Option<bool>,
}

impl PassyCar {
    pub(super) fn carries_signal(&self) -> bool {
        self.slot == 0
    }
}

fn publish_passy(
    schema: Res<Schema>,
    gate: Res<SignalCrossing>,
    mut cars: Query<(&mut PassyCar, &mut Transform, &mut Discrete, &mut Volatile)>,
) {
    for (mut car, mut chassis, mut info, mut controls) in &mut cars {
        let vehicle = gate.queue().car_at(car.slot);
        let state = vehicle.state();
        *chassis = pose(state);
        controls.set(schema.id(types::ROAD_SOUND).unwrap(), &road_sound(state, vehicle.surface()));
        let walk = gate.walk_open();
        if car.carries_signal() && car.permission != Some(walk) {
            info.set(schema.id(PASSY_SIGNAL).unwrap(), &proto::PassySignal { walk, step: state.tick });
            car.permission = Some(walk);
        }
    }
}

pub struct RoadVisit<W> {
    inner: W,
    admission: Option<Mutex<Option<Driver>>>,
    passy: Option<Mutex<Option<PassyDrive>>>,
}

impl<W> RoadVisit<W> {
    pub fn new(inner: W, driver: Option<Driver>) -> Self {
        Self { inner, admission: driver.map(|d| Mutex::new(Some(d))), passy: None }
    }

    pub fn with_passy(mut self, drive: Option<PassyDrive>) -> Self {
        if let Some(drive) = drive {
            assert!(self.admission.is_none());
            self.passy = Some(Mutex::new(Some(drive)));
        }
        self
    }
}

impl<W: WorldModule> Plugin for RoadVisit<W> {
    fn build(&self, app: &mut App) {
        self.inner.build(app);
        if let Some(slot) = &self.passy {
            let drive = slot.lock().unwrap().take().expect("one Passy drive per region");
            for (slot, state) in drive.gate.queue().states().enumerate() {
                let key = if slot == 0 { drive.key.clone() } else { format!("{}/passy/{slot}", drive.key) };
                app.world_mut().spawn((Registration(key), pose(state), PassyCar { slot, permission: None }));
            }
            app.insert_resource(drive.gate).add_systems(Startup, announce.after(passers::spawn));
            if let Some(light) = app.world().get_resource::<crate::Light>() {
                let keys = light.descriptor().weather;
                if !keys.is_empty() {
                    let rain = move |tick: Res<crate::Tick>, mut gate: ResMut<SignalCrossing>| {
                        gate.set_wetness(crate::weather::wetness(&keys, tick.0));
                    };
                    app.add_systems(Update, rain.in_set(crate::RegionSet::World).before(crate::fixed_walk::advance));
                }
            }
            WalkTick::after_substep(app, publish_passy);
            if let Some(kerb) = drive.wait_at {
                WalkTick::after_substep(
                    app,
                    move |mut gate: ResMut<SignalCrossing>,
                          players: Query<&Transform, With<crate::Striding>>,
                          mut started: Local<bool>| {
                        if !*started
                            && gate.walk_open()
                            && players
                                .iter()
                                .any(|p| (p.translation.y + 0.65).abs() < 0.5 && p.translation.xz().distance(kerb) < 1.)
                        {
                            gate.set_exit_clear(true);
                            *started = true;
                        }
                    },
                );
            }
        }
        if let Some(admission) = &self.admission {
            let driver = admission.lock().unwrap().take().expect("one road vehicle per configured region");
            let entity = app.world_mut().spawn((Registration(driver.key.clone()), pose(driver.car.state()))).id();
            app.add_systems(Startup, announce.after(passers::spawn));
            #[cfg(feature = "road-animation")]
            if let Some(motion) = driver.motion {
                physical::install(app, entity, driver.car, driver.crossing, motion);
                return;
            }
            app.world_mut().entity_mut(entity).insert(driver);
            WalkTick::after_substep(app, drive);
        }
    }
}

#[derive(Component)]
struct Registration(String);

fn announce(
    mut commands: Commands,
    schema: Res<Schema>,
    mut ids: ResMut<EntityIds>,
    cars: Query<(Entity, &Registration), Without<Replicated>>,
) {
    let marker = schema.id(types::ROAD_VEHICLE).expect("road vehicle schema");
    for (entity, driver) in &cars {
        let info = Discrete::default().with(marker, &proto::RoadVehicle { id: driver.0.clone() });
        commands.entity(entity).insert((ids.next_id(), info, Volatile::default())).remove::<Registration>();
    }
}

fn control(crossing: &mut Option<DeckCrossing>, state: VehicleState) -> DriverInput {
    if let Some(crossing) = crossing {
        crossing.input(state)
    } else if (60..180).contains(&state.tick) {
        DriverInput { throttle: 0.45, ..Default::default() }
    } else {
        DriverInput { brake: 1., ..Default::default() }
    }
}

fn road_sound(state: VehicleState, surface: RoadSurface) -> proto::RoadSound {
    proto::RoadSound {
        tick: state.tick,
        speed_m_s: Vec3::from_array(state.velocity_m_s).length(),
        lateral_power_w: state.lateral_power_w.iter().sum(),
        wet: surface == RoadSurface::WetAsphalt,
        wall_power_w: state.wall_power_w,
        braking: Some(state.braking),
    }
}

fn drive(schema: Res<Schema>, mut cars: Query<(&mut Driver, &mut Transform, &mut Volatile)>) {
    let sound = schema.id(types::ROAD_SOUND).expect("road sound schema");
    for (mut driver, mut chassis, mut controls) in &mut cars {
        let state = driver.car.state();
        let input = control(&mut driver.crossing, state);
        let next = driver.car.step(input);
        *chassis = pose(next);
        controls.set(sound, &road_sound(next, driver.car.surface()));
    }
}

impl<W: WorldModule> WorldModule for RoadVisit<W> {
    fn descriptors(&self) -> Vec<u8> {
        self.inner.descriptors()
    }
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        self.inner.spatial_interest()
    }
    fn actions(&self) -> &'static [&'static str] {
        self.inner.actions()
    }
    fn component_types(&self) -> Vec<TypeSpec> {
        let mut types = self.inner.component_types();
        if self.passy.is_some() {
            types.push(TypeSpec {
                name: PASSY_SIGNAL.into(),
                message_type: "paris.v1.PassySignal".into(),
                volatile: false,
                description: "Passy pedestrian permission from the regional vehicle queue.".into(),
            });
        }
        if self.admission.is_some() || self.passy.is_some() {
            types.push(TypeSpec {
                name: types::ROAD_SOUND.into(),
                message_type: "paris.v1.RoadSound".into(),
                volatile: true,
                description: "Latest road speed, tyre and wall power, surface and brake command.".into(),
            });
            types.push(TypeSpec {
                name: types::ROAD_VEHICLE.into(),
                message_type: "paris.v1.RoadVehicle".into(),
                volatile: false,
                description: "A region-driven road vehicle; Transform tracks its chassis, +Z forward.".into(),
            });
        }
        types
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passy_lead_releases_its_brake_before_the_followers() {
        let road = (
            vec![[-10., -0.65, -90.], [-10., -0.65, 90.], [10., -0.65, 90.], [10., -0.65, -90.]],
            vec![[0, 1, 2], [0, 2, 3]],
        );
        let mut drive = PassyDrive::new("trial".into(), [[-7.5, 0.], [3.9, 0.]], road, PassyPlan::Convoy).unwrap();
        for _ in 0..480 {
            drive.gate.advance(std::iter::empty());
        }
        let brakes = |gate: &SignalCrossing| {
            assert_eq!(gate.failure(), None);
            gate.queue().states().map(|s| road_sound(s, RoadSurface::DryAsphalt).braking).collect::<Vec<_>>()
        };
        let held = brakes(&drive.gate);
        assert_eq!(held.len(), 8);
        assert_eq!(held[0], Some(true));
        drive.gate.advance(std::iter::empty());
        let released = brakes(&drive.gate);
        assert_eq!(released[0], Some(false));
        assert_eq!(released[1], Some(true));
    }

    #[test]
    fn road_sample_distinguishes_hold_release_and_legacy() {
        use prost::Message;
        for braking in [true, false] {
            let state = VehicleState { tick: 60, braking, ..Default::default() };
            let sample = road_sound(state, RoadSurface::DryAsphalt);
            let bytes = sample.encode_to_vec();
            assert_eq!(proto::RoadSound::decode(bytes.as_slice()).unwrap().braking, Some(braking));
            let legacy = proto::RoadSound { braking: None, ..sample }.encode_to_vec();
            assert_eq!(bytes.len(), legacy.len() + 2);
            assert_eq!(proto::RoadSound::decode(legacy.as_slice()).unwrap().braking, None);
        }
    }

    #[test]
    fn lost_wheel_latches_the_crossing_brake() {
        let mut state = VehicleState {
            rotation_xyzw: [0., 0., 0., 1.],
            wheel_contacts: [true; 4],
            wheel_loads_n: [3000.; 4],
            tick: 120,
            ..Default::default()
        };
        let mut driver = DeckCrossing::new(state);
        assert!(driver.input(state).throttle > 0.);
        state.wheel_contacts[0] = false;
        assert_eq!(driver.input(state).brake, 1.);
        state.wheel_contacts[0] = true;
        assert_eq!(driver.input(state).brake, 1.);
        assert!(driver.parking());
    }
}
