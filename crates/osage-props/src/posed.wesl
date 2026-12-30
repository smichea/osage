// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// What the morph targets of a mesh add to a vertex, for the vertex programs
// of leaves (leaf.wesl, leaf_prepass.wesl): the sums of Bevy's mesh.wesl and
// prepass.wesl, which keep them to themselves.

@if(MORPH_TARGETS)
import bevy_pbr::render::{
    mesh_bindings::mesh,
    morph::{layer_count, morph_normal, morph_position, morph_tangent, prev_weight_at, weight_at},
};

struct Moved {
    position: vec3<f32>,
    normal: vec3<f32>,
    tangent: vec3<f32>,
}

@if(MORPH_TARGETS)
fn moved(index: u32, instance_index: u32) -> Moved {
    let vertex = index - mesh[instance_index].first_vertex_index;
    let targets = mesh[instance_index].morph_descriptor_index;
    var sum: Moved;
    for (var i = 0u; i < layer_count(targets); i = i + 1u) {
        let weight = weight_at(i, targets);
        if (weight != 0.0) {
            sum.position = sum.position + weight * morph_position(vertex, i, targets);
            sum.normal = sum.normal + weight * morph_normal(vertex, i, targets);
            sum.tangent = sum.tangent + weight * morph_tangent(vertex, i, targets);
        }
    }
    return sum;
}

// A frame ago, for the position only.
@if(MORPH_TARGETS)
fn moved_before(index: u32, instance_index: u32) -> vec3<f32> {
    let vertex = index - mesh[instance_index].first_vertex_index;
    let targets = mesh[instance_index].morph_descriptor_index;
    var sum = vec3<f32>(0.0);
    for (var i = 0u; i < layer_count(targets); i = i + 1u) {
        let weight = prev_weight_at(i, targets);
        if (weight != 0.0) {
            sum = sum + weight * morph_position(vertex, i, targets);
        }
    }
    return sum;
}
