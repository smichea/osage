// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::{components, math};
use prost::Message;

/// Reconstruct the generic Transform from the opted-in world's wire-compatible
/// TimedTransform. The ordinary Transform encoder includes unit scale explicitly.
pub fn decode(value: &[u8]) -> Option<(u64, components::Transform)> {
    let sample = components::TimedTransform::decode(value).ok()?;
    let mut pose = sample.pose?;
    let p = pose.translation.as_ref()?;
    let q = pose.rotation.as_ref()?;
    let s = pose.scale.get_or_insert(math::Vec3 { x: 1., y: 1., z: 1. });
    (sample.complete && [p.x, p.y, p.z, q.x, q.y, q.z, q.w, s.x, s.y, s.z].into_iter().all(f32::is_finite))
        .then_some((sample.tick, pose))
}

const IDENTITY: math::Quat = math::Quat { x: 0., y: 0., z: 0., w: 1. };
const UNIT: math::Vec3 = math::Vec3 { x: 1., y: 1., z: 1. };

/// Only for State sent to a reader offering state_identity_defaults.
pub fn omit_identity(pose: &mut components::Transform) {
    if pose.rotation == Some(IDENTITY) {
        pose.rotation = None;
    }
    if pose.scale == Some(UNIT) {
        pose.scale = None;
    }
}

/// Expand each absolute sample independently before replica or application use.
pub fn restore_state(state: &mut crate::v0::StateDatagram, transform: u32) -> Result<(), prost::DecodeError> {
    for value in &mut state.values {
        let Some(component) = &mut value.component else { continue };
        if component.r#type != transform {
            continue;
        }
        let mut pose = components::Transform::decode(component.value.as_slice())?;
        if pose.translation.is_some() && (pose.rotation.is_none() || pose.scale.is_none()) {
            pose.rotation.get_or_insert(IDENTITY);
            pose.scale.get_or_insert(UNIT);
            component.value = pose.encode_to_vec();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::v0::{Component, EntityComponent, StateDatagram};

    #[test]
    fn state_defaults_restore_canonical_bytes_without_a_previous_frame() {
        let near = f32::from_bits(1f32.to_bits() + 1);
        let other = math::Quat { y: 1., w: 0., ..IDENTITY };
        let scaled = math::Vec3 { x: near, y: 0., z: -1. };
        for (rotation, scale, saved) in
            [(other, scaled, 0), (IDENTITY, scaled, 7), (other, UNIT, 17), (IDENTITY, UNIT, 24)]
        {
            let mut pose = components::Transform {
                translation: Some(math::Vec3 { x: -1.5, y: near, z: 8. }),
                rotation: Some(rotation),
                scale: Some(scale),
            };
            let full = pose.encode_to_vec();
            omit_identity(&mut pose);
            let short = pose.encode_to_vec();
            assert_eq!(full.len() - short.len(), saved);
            let entry =
                |ty, bytes| EntityComponent { entity: 5, component: Some(Component { r#type: ty, value: bytes }) };
            let mut state =
                StateDatagram { tick: 6, server_time_us: 123, values: vec![entry(9, short), entry(7, vec![255])] };
            let expected = StateDatagram { values: vec![entry(9, full), entry(7, vec![255])], ..state.clone() };
            for _ in 0..2 {
                restore_state(&mut state, 9).unwrap();
                assert_eq!(state.encode_to_vec(), expected.encode_to_vec());
            }
            assert!(restore_state(&mut state, 7).is_err());
        }
    }
}
