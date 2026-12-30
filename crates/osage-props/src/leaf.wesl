// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// The leaves of a model (leaf.rs): the standard material, thinned as they
// draw away (leaf_thinning.wesl) and lit as leaves are (leaf_light.wesl).

import bevy_pbr::{
    decal::clustered::apply_decals,
    render::{
        forward_io::{FragmentOutput, Vertex, VertexOutput, decompress_vertex},
        mesh_functions,
        pbr_fragment::pbr_input_from_standard_material,
        pbr_functions::{alpha_discard, main_pass_post_lighting_processing, winding_corrected_front_facing},
        pbr_types::{STANDARD_MATERIAL_FLAGS_DOUBLE_SIDED_BIT, STANDARD_MATERIAL_FLAGS_UNLIT_BIT},
        view_transformations::position_world_to_clip,
    },
};
import osage_props::{leaf_light::light_leaf, leaf_shade::inside, leaf_thinning::shading};

@if(LEAF_PIECES)
import osage_props::leaf_thinning::{thinned, ungrown};
@if(LEAF_PIECES && (VISIBILITY_RANGE_DITHER || DEPTH_PREPASS || NORMAL_PREPASS || MOTION_VECTOR_PREPASS))
import osage_props::passing::passed;
@if(!LEAF_PIECES && VISIBILITY_RANGE_DITHER)
import bevy_pbr::render::pbr_functions::visibility_range_dither;
@if(SKINNED)
import bevy_pbr::render::skinning::{skin_model, skin_normals};
@if(MORPH_TARGETS)
import osage_props::posed::moved;

// What the crown hides of the sun from its own leaves (leaf_shade.wesl).
@group(constants::MATERIAL_BIND_GROUP) @binding(101) var cells: texture_3d<f32>;
@group(constants::MATERIAL_BIND_GROUP) @binding(102) var between: sampler;

// Bevy's `VertexOutput`, but at the same place to the last bit as in the pass
// before the picture (leaf_prepass.wesl), whatever a graphics card makes of
// each of the two programs: a pixel is drawn only if it is no further.
struct Placed {
    @invariant @builtin(position) position: vec4<f32>,
    @location(0) world_position: vec4<f32>,
    @location(1) world_normal: vec3<f32>,
    @if(VERTEX_UVS_A)
    @location(2) uv: vec2<f32>,
    @if(VERTEX_UVS_B)
    @location(3) uv_b: vec2<f32>,
    @if(VERTEX_TANGENTS)
    @location(4) world_tangent: vec4<f32>,
    @if(VERTEX_COLORS)
    @location(5) color: vec4<f32>,
    @if(VERTEX_OUTPUT_INSTANCE_INDEX)
    @location(6) @interpolate(flat) instance_index: u32,
    @if(VISIBILITY_RANGE_DITHER)
    @location(7) @interpolate(flat) visibility_range_dither: i32,
}

// Bevy's (mesh.wesl), whose pieces thin.
@vertex
fn vertex(in: Vertex, @if(LEAF_PIECES) @location(8) piece: vec4<f32>) -> Placed {
    var out: Placed;
    var vertex = decompress_vertex(in, in.instance_index);
@if(MORPH_TARGETS) {
    let by = moved(in.index, in.instance_index);
    vertex.position = vertex.position + by.position;
@if(VERTEX_NORMALS)
    vertex.normal = vertex.normal + by.normal;
@if(VERTEX_TANGENTS)
    vertex.tangent = vertex.tangent + vec4<f32>(by.tangent, 0.0);
}
    let stands = mesh_functions::get_world_from_local(in.instance_index)[3];
@if(SKINNED)
    let world_from_local = skin_model(vertex.joint_indices, vertex.joint_weights, in.instance_index);
@if(!SKINNED)
    let world_from_local = mesh_functions::get_world_from_local(in.instance_index);
    var position = vertex.position;
    // Where the range it is seen in fades, its pieces go one by one. The pass
    // before the picture asks whether it does at any place, and so does this
    // one after it, for the two to be the same calculation.
    var gone = 0.0;
@if(LEAF_PIECES && (VISIBILITY_RANGE_DITHER || DEPTH_PREPASS || NORMAL_PREPASS || MOTION_VECTOR_PREPASS))
    gone = passed(in.instance_index, stands.xyz).y;
@if(LEAF_PIECES)
    position = thinned(position, piece, stands.xyz, gone);
    out.world_position = mesh_functions::mesh_position_local_to_world(world_from_local, vec4<f32>(position, 1.0));
    out.position = position_world_to_clip(out.world_position.xyz);
@if(LEAF_PIECES)
    out.world_position = mesh_functions::mesh_position_local_to_world(
        world_from_local, vec4<f32>(ungrown(vertex.position, piece), 1.0));
@if(VERTEX_NORMALS && SKINNED)
    out.world_normal = skin_normals(world_from_local, vertex.normal);
@if(VERTEX_NORMALS && !SKINNED)
    out.world_normal = mesh_functions::mesh_normal_local_to_world(vertex.normal, in.instance_index);
@if(VERTEX_UVS_A)
    out.uv = vertex.uv;
@if(VERTEX_UVS_B)
    out.uv_b = vertex.uv_b;
@if(VERTEX_TANGENTS)
    out.world_tangent = mesh_functions::mesh_tangent_local_to_world(world_from_local, vertex.tangent, in.instance_index);
@if(VERTEX_COLORS)
    out.color = vertex.color;
@if(VERTEX_OUTPUT_INSTANCE_INDEX)
    out.instance_index = in.instance_index;
@if(VISIBILITY_RANGE_DITHER && LEAF_PIECES)
    out.visibility_range_dither = 0;
@if(VISIBILITY_RANGE_DITHER && !LEAF_PIECES)
    out.visibility_range_dither =
        mesh_functions::get_visibility_range_dither_level(in.instance_index, stands);
    return out;
}

@fragment
fn fragment(in: VertexOutput, @builtin(front_facing) is_front: bool) -> FragmentOutput {
@if(VISIBILITY_RANGE_DITHER && !LEAF_PIECES)
    visibility_range_dither(in.position, in.visibility_range_dither);

    var leaf = pbr_input_from_standard_material(in, is_front);
    // Both normals on the side the eye sees. On a leaf's back that has a
    // normal map Bevy 0.20 turns the one it shades with, and not the one
    // that shadow lookups are offset by.
    let two_sided = (leaf.material.flags & STANDARD_MATERIAL_FLAGS_DOUBLE_SIDED_BIT) != 0u;
    let seen = select(1.0, -1.0, two_sided && !winding_corrected_front_facing(leaf.flags, is_front));
    leaf.world_normal = in.world_normal * seen;

    leaf.material.base_color =
        alpha_discard(leaf.material.flags, leaf.material.alpha_cutoff, leaf.material.base_color);
    apply_decals(&leaf);

    var out: FragmentOutput;
    out.color = leaf.material.base_color;
    if ((leaf.material.flags & STANDARD_MATERIAL_FLAGS_UNLIT_BIT) == 0u) {
        let within = inside(shading.crown, cells, between,
            mesh_functions::get_local_from_world(in.instance_index), in.world_position);
        out.color = light_leaf(leaf, shading.through.rgb, within, cells, between);
    }
    out.color = main_pass_post_lighting_processing(leaf, out.color);
    return out;
}
