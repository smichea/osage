// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Optional shared-visit replication policy. Unrecognized entities stay private.
use super::*;
use osage_world_module_api::{
    Audience, InterestAnchors, Owner, Reach, ReplicatedVisibility, SpatialInterest, VolatileBandwidth,
};
use std::num::{NonZeroU16, NonZeroU32};

/// A shared Paris walk with nearby walkers and the visit's global scene and door.
pub struct SpatialParis<W = ParisWorld>(pub W);

impl<W: WorldModule> Plugin for SpatialParis<W> {
    fn build(&self, app: &mut App) {
        self.0.build(app);
        // Reserve headroom for jitter in the 16,000 B/s receiver-side one-second windows.
        app.insert_resource(VolatileBandwidth(NonZeroU32::new(14_400).unwrap()));
        app.add_systems(Startup, |mut commands: Commands, schema: Res<Schema>| {
            if let Some(pose) = schema.id(types::WALK_POSE) {
                commands.insert_resource(osage_world_module_api::BackgroundVolatile(pose));
            }
        });
        app.add_systems(Update, classify.after(arrivals::admit).in_set(RegionSet::World));
    }
}

impl<W: WorldModule> WorldModule for SpatialParis<W> {
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        Some(SpatialInterest { cell_metres: NonZeroU16::new(32).unwrap(), radius_cells: 1 })
    }

    fn actions(&self) -> &'static [&'static str] {
        self.0.actions()
    }
    fn component_types(&self) -> Vec<TypeSpec> {
        self.0.component_types()
    }
    fn descriptors(&self) -> Vec<u8> {
        self.0.descriptors()
    }
}

pub(super) fn certify_translation(bytes: &mut Vec<u8>, translation: Vec3) {
    let Ok(mut pose) = proto::WalkPose::decode(bytes.as_slice()) else { return };
    let current = pose.applied != 0
        && translation.is_finite()
        && [pose.x, pose.y, pose.z].map(f32::to_bits) == translation.to_array().map(f32::to_bits);
    if pose.current_translation != current {
        pose.current_translation = current;
        bytes.clear();
        pose.encode(bytes).expect("Vec has unbounded capacity");
    }
}

fn classify(
    mut commands: Commands,
    schema: Res<Schema>,
    mut anchors: ResMut<InterestAnchors>,
    passy: Query<&road_visit::PassyCar>,
    spawned: Query<(Entity, &Replicated, &Discrete, Option<&Owner>), Added<Replicated>>,
) {
    for (e, id, values, owner) in &spawned {
        let has = |name| schema.id(name).is_some_and(|t| values.0.contains_key(&t));
        let reach = if has(types::WORLD) || has(types::DOOR) || has(crate::tag::GATE) {
            Reach::Global
        } else if has(types::WALKER) {
            if let Some(Owner(session)) = owner {
                anchors.0.insert(*session, id.0);
            }
            Reach::Nearby
        } else if has(types::ROAD_VEHICLE) && passy.get(e).is_ok_and(road_visit::PassyCar::carries_signal) {
            // The public pilot signal must survive the scripted lead parking beyond the kerb's cells.
            Reach::Global
        } else if has(types::ROAD_VEHICLE) || has(crate::bollard::TYPE) {
            Reach::Nearby
        } else {
            continue;
        };
        commands.entity(e).insert(ReplicatedVisibility { reach, audience: Audience::Everyone });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_finite_exact_translation_with_applied_input_is_current() {
        for (applied, x, at, expected) in [
            (1, 1., 1., true),
            (0, 1., 1., false),
            (1, 1., f32::from_bits(1f32.to_bits() + 1), false),
            (1, 0., -0., false),
            (1, f32::INFINITY, f32::INFINITY, false),
            (1, f32::NAN, f32::NAN, false),
        ] {
            let mut source = walk_steps::pose(applied, Vec3::new(x, 2., 3.));
            source.current_translation = !expected;
            source.admitted_through = Some(42);
            let mut bytes = source.encode_to_vec();
            certify_translation(&mut bytes, Vec3::new(at, 2., 3.));
            source.current_translation = expected;
            assert_eq!(bytes, source.encode_to_vec());
        }
    }
}
