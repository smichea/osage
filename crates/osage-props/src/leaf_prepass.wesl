// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// The leaves of a model (leaf.wesl) in the shadow maps and in the passes
// before the picture: Bevy's (prepass.wesl), for a mesh that neither bends
// nor morphs, thinned as in the picture. Its shadow gives way to that of the
// model's picture as it does itself.

import bevy_pbr::{
    prepass::io::{Vertex, decompress_vertex},
    render::{mesh_functions, view_transformations::position_world_to_clip},
};

@if(LEAF_PIECES)
import osage_props::{leaf_thinning::thinned, passing::passed};

// Bevy's `VertexOutput`, at the same place as in the picture (leaf.wesl).
struct Placed {
    @invariant @builtin(position) position: vec4<f32>,
    @if(VERTEX_UVS_A)
    @location(0) uv: vec2<f32>,
    @if(VERTEX_UVS_B)
    @location(1) uv_b: vec2<f32>,
    @if(NORMAL_PREPASS_OR_DEFERRED_PREPASS)
    @location(2) world_normal: vec3<f32>,
    @if(NORMAL_PREPASS_OR_DEFERRED_PREPASS && VERTEX_TANGENTS)
    @location(3) world_tangent: vec4<f32>,
    @location(4) world_position: vec4<f32>,
    @if(MOTION_VECTOR_PREPASS)
    @location(5) previous_world_position: vec4<f32>,
    @if(UNCLIPPED_DEPTH_ORTHO_EMULATION)
    @location(6) unclipped_depth: f32,
    @if(VERTEX_OUTPUT_INSTANCE_INDEX)
    @location(7) @interpolate(flat) instance_index: u32,
    @if(VERTEX_COLORS)
    @location(8) color: vec4<f32>,
    @if(VISIBILITY_RANGE_DITHER)
    @location(9) @interpolate(flat) visibility_range_dither: i32,
}

@vertex
fn vertex(in: Vertex, @if(LEAF_PIECES) @location(8) piece: vec4<f32>) -> Placed {
    var out: Placed;
    let vertex = decompress_vertex(in, in.instance_index);
    let world_from_local = mesh_functions::get_world_from_local(in.instance_index);
    var position = vertex.position;
@if(LEAF_PIECES)
    position = thinned(
        position, piece, world_from_local[3].xyz, passed(in.instance_index, world_from_local[3].xyz).y);
    out.world_position = mesh_functions::mesh_position_local_to_world(world_from_local, vec4<f32>(position, 1.0));
    out.position = position_world_to_clip(out.world_position.xyz);
@if(UNCLIPPED_DEPTH_ORTHO_EMULATION) {
    out.unclipped_depth = out.position.z;
    out.position.z = min(out.position.z, 1.0);
}
@if(VERTEX_UVS_A)
    out.uv = vertex.uv;
@if(VERTEX_UVS_B)
    out.uv_b = vertex.uv_b;
@if(NORMAL_PREPASS_OR_DEFERRED_PREPASS && VERTEX_NORMALS)
    out.world_normal = mesh_functions::mesh_normal_local_to_world(vertex.normal, in.instance_index);
@if(NORMAL_PREPASS_OR_DEFERRED_PREPASS && VERTEX_TANGENTS)
    out.world_tangent = mesh_functions::mesh_tangent_local_to_world(world_from_local, vertex.tangent, in.instance_index);
@if(VERTEX_COLORS)
    out.color = vertex.color;
    // From where the model stood a frame ago. How much the piece has shrunk
    // or grown since is left out: about a hundredth of a pixel, at a walk.
@if(MOTION_VECTOR_PREPASS)
    out.previous_world_position = mesh_functions::mesh_position_local_to_world(
        mesh_functions::get_previous_world_from_local(in.instance_index), vec4<f32>(position, 1.0));
@if(VERTEX_OUTPUT_INSTANCE_INDEX)
    out.instance_index = in.instance_index;
@if(VISIBILITY_RANGE_DITHER && LEAF_PIECES)
    out.visibility_range_dither = 0;
@if(VISIBILITY_RANGE_DITHER && !LEAF_PIECES)
    out.visibility_range_dither =
        mesh_functions::get_visibility_range_dither_level(in.instance_index, world_from_local[3]);
    return out;
}
