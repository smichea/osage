// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// From the meshes of a model to its picture, little by little. Bevy gives
// each pixel to one or the other, by a grid of four pixels by four
// (`visibility_range_dither`) that shows on a crown of a hundred pixels, and
// stays on the screen while the crown moves under it. Here the leaves go one
// by one (leaf_thinning.wesl) while the picture comes (pictures.wesl), each
// by how far the eye is into the range they are seen in.

import bevy_pbr::render::{
    mesh_bindings::mesh,
    mesh_view_bindings::{VISIBILITY_RANGE_UNIFORM_BUFFER_SIZE, view, visibility_ranges},
};

// How far a thing has come into its range (Bevy's `VisibilityRange`), and
// how far it has gone out of it: from 0 to 1. `origin`: where it stands.
fn passed(instance_index: u32, origin: vec3<f32>) -> vec2<f32> {
    let id = mesh[instance_index].flags & 0xffffu;
@if(AVAILABLE_STORAGE_BUFFER_BINDINGS__GE_6)
    let known = arrayLength(&visibility_ranges);
@else
    let known = VISIBILITY_RANGE_UNIFORM_BUFFER_SIZE;
    if (id >= known) {
        return vec2<f32>(1.0, 0.0);
    }
    let range = visibility_ranges[id];
    let away = vec2<f32>(distance(view.lod_view_world_position.xyz, origin));
    let along = saturate((away - range.xz) / max(range.yw - range.xz, vec2<f32>(1e-3)));
    // One without end is too long for the division.
    return select(along, vec2<f32>(0.0), away < range.xz);
}
