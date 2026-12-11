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

fn classify(
    mut commands: Commands,
    schema: Res<Schema>,
    mut anchors: ResMut<InterestAnchors>,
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
        } else if has(types::ROAD_VEHICLE) || has(crate::bollard::TYPE) {
            Reach::Nearby
        } else {
            continue;
        };
        commands.entity(e).insert(ReplicatedVisibility { reach, audience: Audience::Everyone });
    }
}
