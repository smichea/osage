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
}

impl Driver {
    pub fn new(key: String, car: RoadVehicle) -> Self {
        Self { key, car }
    }

    /// Run an independent driving trial on the same validated chassis and road.
    pub fn into_vehicle(self) -> RoadVehicle {
        self.car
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
        // One short straight departure on the bridge, followed by a sustained
        // brake. The motion and stopping distance come from the wheel contacts.
        let tick = driver.car.state().tick;
        let input = if (60..180).contains(&tick) {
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
