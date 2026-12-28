// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// What a crown hides of the sun from its own leaves (shade.rs), where shadow
// maps are too coarse to tell it: for the leaves of a mesh (leaf_light.wesl)
// and for pictures of one (pictures.wesl).

import bevy_pbr::render::{
    mesh_view_bindings::{lights, view},
    mesh_view_types::DIRECTIONAL_LIGHT_FLAGS_SHADOWS_ENABLED_BIT,
    shadows::{fetch_directional_shadow, get_cascade_index},
};

struct Crown {
    // The box around the model: its lowest corner; w: the hot spot's width.
    low: vec4<f32>,
    // Its size; w: whether there is a shade to read.
    size: vec4<f32>,
    model_from_mesh: mat4x4<f32>,
}

// As in shade.rs.
const HEIGHT: f32 = 6.0;
const SLOPE: f32 = 8.0;

// Where a leaf is in its crown.
struct Inside {
    // Of the light of a sun at `l`, `1 / (1 + exp(-(x + yzw · l)))` gets there.
    line: vec4<f32>,
    // In the model's frame, from the middle of its box; half the box.
    at: vec3<f32>,
    half: vec3<f32>,
    // The hot spot's width; under 0, there is no shade to read.
    width: f32,
    model_from_world: mat3x3<f32>,
}

// Nowhere that a shade is told of.
fn outside() -> Inside {
    var out: Inside;
    out.width = -1.0;
    return out;
}

// `p`: the leaf's place in the world.
fn inside(
    crown: Crown, cells: texture_3d<f32>, between: sampler, mesh_from_world: mat4x4<f32>, p: vec4<f32>,
) -> Inside {
    var out = outside();
    if (crown.size.w == 0.0) {
        return out;
    }
    let model_from_world = crown.model_from_mesh * mesh_from_world;
    out.half = 0.5 * crown.size.xyz;
    out.at = (model_from_world * p).xyz - crown.low.xyz - out.half;
    let told = textureSampleLevel(cells, between, out.at / crown.size.xyz + 0.5, 0.0) * 2.0 - 1.0;
    out.line = told * vec4<f32>(HEIGHT, SLOPE, SLOPE, SLOPE);
    out.width = crown.low.w;
    out.model_from_world = mat3x3<f32>(model_from_world[0].xyz, model_from_world[1].xyz, model_from_world[2].xyz);
    return out;
}

// The share of the light that gets to the leaves that the eye sees there, of
// a light at `l`; `v`: the way to the eye. And how far along its rays the
// crown is behind, in the world: its box, and the plane across its middle,
// where the crown's picture stands in a shadow map (pictures_prepass.wesl).
fn gets_in(within: Inside, v: vec3<f32>, l: vec3<f32>) -> vec2<f32> {
    let toward = within.model_from_world * l;
    let away = length(toward);
    let sun = toward / away;
    // An eye that looks along the rays sees what they light (shade.rs, `seen`).
    let angle = acos(clamp(dot(v, l), -1.0, 1.0));
    let apart = 1.0 - exp(-angle / within.width);
    let share = 1.0 / (1.0 + apart * exp(-(within.line.x + dot(within.line.yzw, sun))));
    let out = (within.half - within.at * sign(sun)) / max(abs(sun), vec3<f32>(1e-4));
    return vec2<f32>(share, max(min(out.x, min(out.y, out.z)), max(-dot(within.at, sun), 0.0)) / away);
}

// How much of sun `id` gets to a leaf at `p`: what the crown lets in, and of
// that what other things do, looked up where the rays leave the crown.
fn own_shade(id: u32, within: Inside, p: vec4<f32>, v: vec3<f32>, view_z: f32, frag_coord: vec2<f32>) -> f32 {
    let light = &lights.directional_lights[id];
    let l = (*light).direction_to_light;
    let own = gets_in(within, v, l);
    if (((*light).flags & DIRECTIONAL_LIGHT_FLAGS_SHADOWS_ENABLED_BIT) == 0u) {
        return own.x;
    }
    return own.x * fetch_directional_shadow(id, p + vec4<f32>(l * own.y, 0.0), l, view_z, frag_coord);
}

// How far in front of the eye a point is, below 0, as cascades count it.
fn depth(p: vec4<f32>) -> f32 {
    return dot(vec4<f32>(
        view.view_from_world[0].z,
        view.view_from_world[1].z,
        view.view_from_world[2].z,
        view.view_from_world[3].z,
    ), p);
}

// Metres to a texel of a shadow map: under the first, it tells a leaf from
// the next; over the second, it does not.
const FINE: f32 = 0.04;
const COARSE: f32 = 0.08;

// How much of a sun's shade the crown tells here, for shadow maps too coarse,
// or none: from 0 to 1.
fn blurred(id: u32, view_z: f32) -> f32 {
    let light = &lights.directional_lights[id];
    let cascade = get_cascade_index(id, view_z);
    if (((*light).flags & DIRECTIONAL_LIGHT_FLAGS_SHADOWS_ENABLED_BIT) == 0u || cascade >= (*light).num_cascades) {
        return 1.0;
    }
    let far = (*light).cascades[cascade].far_bound;
    let near = (1.0 - (*light).cascades_overlap_proportion) * far;
    var next = 1.0;
    if (cascade + 1u < (*light).num_cascades) {
        next = smoothstep(FINE, COARSE, (*light).cascades[cascade + 1u].texel_size);
    }
    // As Bevy goes from one cascade to the next.
    return mix(smoothstep(FINE, COARSE, (*light).cascades[cascade].texel_size), next,
        saturate((-view_z - near) / max(far - near, 1e-3)));
}

// Whether the shadow map of a sun is too coarse here to tell leaves apart, so
// that the crown has to tell its own shade.
fn coarse(view_z: f32) -> bool {
    for (var i = 0u; i < lights.n_directional_lights; i = i + 1u) {
        if (blurred(i, view_z) > 0.0) {
            return true;
        }
    }
    return false;
}

// How much of sun `id` gets to a leaf of a mesh; `n`: its side that the sun
// lights. One shadow is looked up: at the leaf, or where the rays leave the
// crown if the crown tells its own shade; both only where the one gives way
// to the other.
fn sun_on(
    id: u32, within: Inside, p: vec4<f32>, n: vec3<f32>, v: vec3<f32>, view_z: f32, frag_coord: vec2<f32>,
) -> f32 {
    let light = &lights.directional_lights[id];
    let l = (*light).direction_to_light;
    var far = 0.0;
    var own = vec2<f32>(1.0, 0.0);
    if (within.width >= 0.0) {
        far = blurred(id, view_z);
        own = gets_in(within, v, l);
    }
    if (((*light).flags & DIRECTIONAL_LIGHT_FLAGS_SHADOWS_ENABLED_BIT) == 0u) {
        return own.x;
    }
    var share = 0.0;
    for (var place = select(0u, 1u, far >= 1.0); place <= select(0u, 1u, far > 0.0); place = place + 1u) {
        let edge = place == 1u;
        share = share + select(1.0 - far, far * own.x, edge) * fetch_directional_shadow(
            id, p + vec4<f32>(l * select(0.0, own.y, edge), 0.0), select(n, l, edge), view_z, frag_coord);
    }
    return share;
}
