// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Admission of a region-owned road vehicle on a verified visit surface.
use crate::{
    WalkTick, passers, proto,
    road_vehicle::{DriverInput, RoadVehicle, VehicleState},
    types,
};
use bevy::prelude::*;
use osage_world_module_api::{Discrete, EntityIds, Replicated, Schema, SpatialInterest, TypeSpec, WorldModule};
use std::sync::Mutex;

/// One validated chassis, moved from the visit loader into the authoritative region.
#[derive(Component)]
pub struct Driver {
    key: String,
    car: RoadVehicle,
    crossing: Option<DeckCrossing>,
}

impl Driver {
    pub fn new(key: String, car: RoadVehicle) -> Self {
        Self { key, car, crossing: None }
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

pub struct RoadVisit<W> {
    inner: W,
    admission: Option<Mutex<Option<Driver>>>,
}

impl<W> RoadVisit<W> {
    pub fn new(inner: W, driver: Option<Driver>) -> Self {
        Self { inner, admission: driver.map(|d| Mutex::new(Some(d))) }
    }
}

impl<W: WorldModule> Plugin for RoadVisit<W> {
    fn build(&self, app: &mut App) {
        self.inner.build(app);
        if let Some(admission) = &self.admission {
            let driver = admission.lock().unwrap().take().expect("one road vehicle per configured region");
            app.world_mut().spawn(driver);
            app.add_systems(Startup, announce.after(passers::spawn));
            WalkTick::after_substep(app, drive);
        }
    }
}

fn announce(
    mut commands: Commands,
    schema: Res<Schema>,
    mut ids: ResMut<EntityIds>,
    cars: Query<(Entity, &Driver), Without<Replicated>>,
) {
    let marker = schema.id(types::ROAD_VEHICLE).expect("road vehicle schema");
    for (entity, driver) in &cars {
        let info = Discrete::default().with(marker, &proto::RoadVehicle { id: driver.key.clone() });
        commands.entity(entity).insert((ids.next_id(), info, pose(driver.car.state())));
    }
}

fn drive(mut cars: Query<(&mut Driver, &mut Transform)>) {
    for (mut driver, mut chassis) in &mut cars {
        let state = driver.car.state();
        let input = if let Some(crossing) = &mut driver.crossing {
            crossing.input(state)
        } else if (60..180).contains(&state.tick) {
            DriverInput { throttle: 0.45, ..Default::default() }
        } else {
            DriverInput { brake: 1., ..Default::default() }
        };
        *chassis = pose(driver.car.step(input));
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
        if self.admission.is_some() {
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
