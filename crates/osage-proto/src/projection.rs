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
