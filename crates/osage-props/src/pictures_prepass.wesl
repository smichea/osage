// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// A model's pictures (pictures.wesl) in shadow maps, where the eye is the
// light: what a tree casts is its picture from the sun. And in the passes
// before the picture, for a camera that blends each frame with those before.

import bevy_pbr::render::{
    mesh_functions,
    mesh_view_bindings::view,
    view_transformations::position_world_to_clip,
};
import osage_props::pictures_from::{drawn, shown, so_far, told, turned_to_the_eye};
@if(CASTS)
import osage_props::leaf_shade::{Crown, behind};

@if(PREPASS_FRAGMENT)
import bevy_pbr::prepass::io::FragmentOutput;
@if(NORMAL_PREPASS)
import bevy_pbr::render::pbr_functions::calculate_view;
@if(MOTION_VECTOR_PREPASS)
import bevy_pbr::prepass::bindings::previous_view_uniforms;
@if(VISIBILITY_RANGE_DITHER)
import osage_props::passing::passed;
@if(!CASTS && VISIBILITY_RANGE_DITHER && !PASSES)
import bevy_pbr::render::pbr_functions::visibility_range_dither;

@if(CASTS)
@group(constants::MATERIAL_BIND_GROUP) @binding(4) var<uniform> crown: Crown;

struct Vertex {
    @builtin(instance_index) instance_index: u32,
    @location(0) position: vec3<f32>,
    @location(1) uv: vec2<f32>,
}

// `Shown`, at the same place as in the picture (pictures.wesl).
struct Placed {
    @invariant @builtin(position) position: vec4<f32>,
    @location(0) first: vec4<f32>,
    @location(1) second: vec4<f32>,
    @location(2) third: vec4<f32>,
    @location(3) @interpolate(flat) sides: vec3<u32>,
    @location(4) @interpolate(flat) shares: vec3<f32>,
    @location(5) @interpolate(flat) level: f32,
    @if(NORMAL_PREPASS || MOTION_VECTOR_PREPASS)
    @location(6) world_position: vec4<f32>,
    @if(MOTION_VECTOR_PREPASS)
    @location(7) previous_world_position: vec4<f32>,
    @if(UNCLIPPED_DEPTH_ORTHO_EMULATION)
    @location(8) unclipped_depth: f32,
    @location(9) @interpolate(flat) there: f32,
    @if(!CASTS && VISIBILITY_RANGE_DITHER && !PASSES)
    @location(10) @interpolate(flat) visibility_range_dither: i32,
    @location(11) facing: vec3<f32>,
}

struct Shown {
    @builtin(position) position: vec4<f32>,
    @location(0) first: vec4<f32>,
    @location(1) second: vec4<f32>,
    @location(2) third: vec4<f32>,
    @location(3) @interpolate(flat) sides: vec3<u32>,
    @location(4) @interpolate(flat) shares: vec3<f32>,
    @location(5) @interpolate(flat) level: f32,
    @if(NORMAL_PREPASS || MOTION_VECTOR_PREPASS)
    @location(6) world_position: vec4<f32>,
    @if(MOTION_VECTOR_PREPASS)
    @location(7) previous_world_position: vec4<f32>,
    @if(UNCLIPPED_DEPTH_ORTHO_EMULATION)
    @location(8) unclipped_depth: f32,
    @location(9) @interpolate(flat) there: f32,
    @if(!CASTS && VISIBILITY_RANGE_DITHER && !PASSES)
    @location(10) @interpolate(flat) visibility_range_dither: i32,
    @location(11) facing: vec3<f32>,
}

@vertex
fn vertex(in: Vertex) -> Placed {
    let world_from_local = mesh_functions::get_world_from_local(in.instance_index);
    let local_from_world = mesh_functions::get_local_from_world(in.instance_index);
    let corner = turned_to_the_eye(world_from_local, local_from_world, in.uv);
    var out: Placed;
    out.first = corner.first;
    out.second = corner.second;
    out.third = corner.third;
    out.facing = corner.facing;
    out.sides = corner.sides;
    out.shares = corner.shares;
    out.level = corner.level;
    var position = corner.position;
@if(CASTS) {
    let centre = (crown.model_from_mesh * vec4<f32>(told.centre.xyz, 1.0)).xyz;
    position = position + corner.on * behind(crown, centre, corner.v);
}
    out.position = position_world_to_clip(position);
    // As in the picture.
    out.there = 1.0;
@if(VISIBILITY_RANGE_DITHER) {
    let passed = passed(in.instance_index, world_from_local[3].xyz);
    out.there = 1.0 - passed.y;
@if(PASSES)
    out.there = out.there * passed.x;
}
@if(CASTS && VISIBILITY_RANGE_DITHER && !PASSES) {
    // Meshes that Bevy fades cast the whole of theirs until they are gone.
    if (mesh_functions::get_visibility_range_dither_level(in.instance_index, world_from_local[3]) < 0) {
        out.position = vec4<f32>(0.0, 0.0, -1.0, 1.0);
    }
}
@if(UNCLIPPED_DEPTH_ORTHO_EMULATION) {
    out.unclipped_depth = out.position.z;
    out.position.z = min(out.position.z, 1.0);
}
@if(NORMAL_PREPASS || MOTION_VECTOR_PREPASS)
    out.world_position = vec4<f32>(position, 1.0);
    // What is seen there stood there in the model's frame a frame ago too.
@if(MOTION_VECTOR_PREPASS)
    out.previous_world_position = mesh_functions::get_previous_world_from_local(in.instance_index)
        * (local_from_world * out.world_position);
@if(!CASTS && VISIBILITY_RANGE_DITHER && !PASSES)
    out.visibility_range_dither =
        min(mesh_functions::get_visibility_range_dither_level(in.instance_index, world_from_local[3]), 0);
    return out;
}

fn leave(in: Shown) {
@if(!CASTS && VISIBILITY_RANGE_DITHER && !PASSES)
    visibility_range_dither(in.position, in.visibility_range_dither);
    let hidden = shown(in.sides, in.shares, in.first, in.second, in.third, in.facing, in.level).hidden;
    if (!drawn(in.position.xy, so_far(hidden, in.there))) {
        discard;
    }
}

@if(PREPASS_FRAGMENT)
@fragment
fn fragment(in: Shown) -> FragmentOutput {
    leave(in);
    var out: FragmentOutput;
@if(NORMAL_PREPASS)
    out.normal = vec4<f32>(calculate_view(in.world_position, view.clip_from_view[3][3] == 1.0) * 0.5 + 0.5, 1.0);
@if(UNCLIPPED_DEPTH_ORTHO_EMULATION)
    out.frag_depth = in.unclipped_depth;
@if(MOTION_VECTOR_PREPASS) {
    let now = view.unjittered_clip_from_world * in.world_position;
    let before = previous_view_uniforms.unjittered_clip_from_world * in.previous_world_position;
    out.motion_vector = (now.xy / now.w - before.xy / before.w) * vec2<f32>(0.5, -0.5);
}
    return out;
}
@else
@fragment
fn fragment(in: Shown) {
    leave(in);
}
