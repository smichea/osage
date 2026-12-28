// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One owner of the visit vehicle across approach, contact and recovery.
use super::{DeckCrossing, RoadVehicle, VehicleState, WalkTick, control, pose};
use crate::{
    Striding,
    passers::{BodyGrid, Patrol},
    road_vehicle::impact::{
        animation::{Approach, HumanMotion, PatrolRecovery, replica},
        recovery::MotionChoice,
        sound::ImpactRecord,
    },
    walk::{EYES, RADIUS},
};
use bevy::prelude::*;
use osage_world_module_api::Replicated;

/// Region-local observations. An error stops the trial rather than silently
/// spawning a replacement car with a new clock.
#[derive(Resource, Default, Debug)]
pub struct RoadTrial {
    pub tick: u64,
    pub transfers: u64,
    pub rises: u64,
    pub matched_rises: u64,
    pub last_motion: Option<MotionChoice>,
    pub resumed: u64,
    pub cues: u64,
    pub last_cue: Option<ImpactRecord>,
    pub failure: Option<String>,
}

enum Stage {
    Driving(Approach),
    Rising(Box<PatrolRecovery>),
}

impl Stage {
    fn state(&self) -> VehicleState {
        match self {
            Self::Driving(Approach::Clear(car)) => car.state(),
            Self::Driving(Approach::Contact(_, fall)) => fall.scene().chassis(),
            Self::Rising(rise) => rise.scene().chassis(),
        }
    }

    fn advance(
        self,
        world: &mut World,
        vehicle_id: u64,
        motion: &HumanMotion,
        crossing: &mut Option<DeckCrossing>,
        trial: &mut RoadTrial,
    ) -> Result<Self, String> {
        let input = control(crossing, self.state());
        let next = match self {
            Self::Driving(Approach::Clear(car)) => {
                let owner = motion.approach(world, car, 0.6)?;
                if let Approach::Contact(hit, _) = &owner {
                    replica::track_vehicle(world, hit.entity, vehicle_id);
                    trial.transfers += 1;
                }
                Self::Driving(owner)
            }
            other => other,
        };
        match next {
            Self::Driving(Approach::Clear(mut car)) => {
                car.step(input);
                Ok(Self::Driving(Approach::Clear(car)))
            }
            Self::Driving(Approach::Contact(hit, mut fall)) => {
                fall.step(world, input, |_, _, _| {})?;
                if let Some(cue) = fall.scene().impact_cue() {
                    trial.cues += 1;
                    trial.last_cue = Some(ImpactRecord { vehicle_id, actor_id: hit.walker_id, cue });
                }
                if !fall.scene().rested() {
                    return Ok(Self::Driving(Approach::Contact(hit, fall)));
                }
                let occupied = occupants(world, hit.entity);
                match fall.try_recover(world, |landing| {
                    let feet = Vec3::from_array(landing.feet_m);
                    occupied.iter().all(|(p, r)| {
                        (p.y - feet.y).abs() >= EYES
                            || p.xz().distance_squared(feet.xz()) >= (r + landing.radius_m).powi(2)
                    })
                }) {
                    Ok(rise) => {
                        trial.rises += 1;
                        trial.last_motion = Some(rise.scene().motion_choice());
                        trial.matched_rises += u64::from(rise.scene().matched());
                        Ok(Self::Rising(Box::new(rise)))
                    }
                    Err(fall) => Ok(Self::Driving(Approach::Contact(hit, fall))),
                }
            }
            Self::Rising(mut rise) => {
                rise.step(world, input);
                if !rise.scene().can_reactivate() {
                    return Ok(Self::Rising(rise));
                }
                let car = rise.resume(world).map_err(|_| "could not return the recovered patrol to the walk grid")?;
                trial.resumed += 1;
                Ok(Self::Driving(Approach::Clear(Box::new(car))))
            }
        }
    }
}

fn occupants(world: &mut World, actor: Entity) -> Vec<(Vec3, f32)> {
    world
        .query_filtered::<(Entity, &Transform, Option<&BodyGrid>), Or<(With<Patrol>, With<Striding>)>>()
        .iter(world)
        .filter(|(e, _, _)| *e != actor)
        .map(|(_, t, b)| (t.translation, b.map_or(RADIUS, |grid| grid.0.radius)))
        .collect()
}

pub(super) fn install(
    app: &mut App,
    entity: Entity,
    car: RoadVehicle,
    mut crossing: Option<DeckCrossing>,
    motion: HumanMotion,
) {
    app.insert_resource(RoadTrial { tick: car.state().tick, ..default() });
    let surface = car.surface();
    let mut stage = Some(Stage::Driving(Approach::Clear(Box::new(car))));
    WalkTick::after_substep(app, move |world: &mut World| {
        let Some(owner) = stage.take() else { return };
        world.resource_scope(|world, mut trial: Mut<RoadTrial>| {
            let result = world
                .get::<Replicated>(entity)
                .copied()
                .ok_or_else(|| "missing visit vehicle".to_string())
                .and_then(|id| owner.advance(world, id.0, &motion, &mut crossing, &mut trial));
            match result {
                Ok(next) => {
                    let state = next.state();
                    trial.tick = state.tick;
                    *world.get_mut::<Transform>(entity).expect("registered vehicle") = pose(state);
                    let sound =
                        world.resource::<super::Schema>().id(crate::types::ROAD_SOUND).expect("road sound schema");
                    world
                        .get_mut::<super::Volatile>(entity)
                        .expect("registered vehicle")
                        .set(sound, &super::road_sound(state, surface));
                    stage = Some(next);
                }
                Err(reason) => {
                    tracing::error!(%reason,"physical road visit stopped");
                    trial.failure = Some(reason);
                }
            }
        });
    });
}
