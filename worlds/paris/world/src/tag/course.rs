// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use bevy::prelude::*;
use osage_world_module_api::{Discrete, EntityIds, Replicated, Schema, Tick};
use serde::Deserialize;

use super::GATE;
use crate::{proto, tag_geometry::TagBlocker};

/// Local coordinates in the bound visit. A moving gate travels from centre to centre + travel and back.
#[derive(Clone, Resource, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TagCourse {
    pub manifest_sha256: String,
    pub gates: Vec<Gate>,
}

#[derive(Clone, Component, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Gate {
    pub centre: [f32; 3],
    pub half_extents: [f32; 3],
    #[serde(default)]
    pub travel: [f32; 3],
    #[serde(default)]
    pub period_ticks: u32,
}

impl TagCourse {
    pub fn validate(&self, manifest_sha256: &str) -> Result<(), &'static str> {
        if self.manifest_sha256 != manifest_sha256 {
            return Err("tag course belongs to another manifest");
        }
        if self.gates.len() > 128 {
            return Err("too many tag course gates");
        }
        for gate in &self.gates {
            if !Vec3::from(gate.centre).is_finite()
                || !Vec3::from(gate.travel).is_finite()
                || !(Vec3::from(gate.centre) + Vec3::from(gate.travel)).is_finite()
                || !gate.half_extents.iter().all(|x| x.is_finite() && *x > 0.)
            {
                return Err("invalid tag gate bounds");
            }
            if gate.travel != [0.; 3] && gate.period_ticks < 2 {
                return Err("a moving tag gate requires a period of at least two region ticks");
            }
        }
        Ok(())
    }
}

pub(super) fn spawn(mut commands: Commands, course: Res<TagCourse>, schema: Res<Schema>, mut ids: ResMut<EntityIds>) {
    let gate_type = schema.id(GATE).expect("tag gate registered");
    for gate in &course.gates {
        let bounds = Vec3::from(gate.half_extents);
        let state =
            proto::TagGate { half_extents: Some(proto::tag_attempt::Point { x: bounds.x, y: bounds.y, z: bounds.z }) };
        commands.spawn((
            ids.next_id(),
            gate.clone(),
            TagBlocker { half_extents: bounds },
            Transform::from_translation(gate.centre.into()),
            Discrete::default().with(gate_type, &state),
        ));
    }
}

pub(super) fn advance(tick: Res<Tick>, mut gates: Query<(&Gate, &mut Transform), With<Replicated>>) {
    for (gate, mut pose) in &mut gates {
        if gate.travel == [0.; 3] {
            continue;
        }
        let period = u64::from(gate.period_ticks);
        let phase = (tick.0 % period) as f32 / period as f32;
        pose.translation = Vec3::from(gate.centre) + Vec3::from(gate.travel) * (1. - (2. * phase - 1.).abs());
    }
}
