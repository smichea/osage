// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::{contact, types};
use bevy::prelude::*;
use osage_world_module_api::{SpatialInterest, TypeSpec, WorldModule};

/// Publishes durable contact observations as a reliable Paris world component.
pub struct ContactVisit<W> {
    world: W,
    store: Option<contact::ContactStore>,
}

impl<W> ContactVisit<W> {
    pub fn new(world: W, store: Option<contact::ContactStore>) -> Self {
        Self { world, store }
    }
}

impl<W: WorldModule> Plugin for ContactVisit<W> {
    fn build(&self, app: &mut App) {
        self.world.build(app);
        if let Some(store) = &self.store {
            contact::runtime::install(app, store.clone());
        }
    }
}

impl<W: WorldModule> WorldModule for ContactVisit<W> {
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        self.world.spatial_interest()
    }

    fn actions(&self) -> &'static [&'static str] {
        self.world.actions()
    }

    fn component_types(&self) -> Vec<TypeSpec> {
        let mut components = self.world.component_types();
        if self.store.is_some() {
            components.push(TypeSpec {
                name: types::CONTACT.into(),
                message_type: "paris.v1.ContactState".into(),
                description: "Shared contact episode, participant revisions and observed movement substep.".into(),
                volatile: false,
            });
        }
        components
    }

    fn descriptors(&self) -> Vec<u8> {
        self.world.descriptors()
    }
}
