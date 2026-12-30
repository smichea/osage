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
    // Its size; w: how much of the hot spot is gone on the mean, by which what
    // the cells tell is divided; 0 if there is no shade to read.
    size: vec4<f32>,
    model_from_mesh: mat4x4<f32>,
    // 1 if the model casts no shadow, so that no shadow map holds it; else 0.
    alone: f32,
}

// As in shade.rs.
const HEIGHT: f32 = 6.0;
const SLOPE: f32 = 8.0;

// How far behind the middle of its box the picture of a crown stands in a
// shadow map, for how far the box goes from there; and how far behind it a
// place may be and still have that picture behind it, blurred as it is.
const BEHIND: f32 = 0.15;
const BEFORE: f32 = 0.1;

// Where a leaf is in its crown.
struct Inside {
    // Of the light of a sun at `l`, `1 / (1 + exp(-(x + yzw · l)))` gets there.
    line: vec4<f32>,
    // In the model's frame, from the middle of its box; half the box.
    at: vec3<f32>,
    half: vec3<f32>,
    // The hot spot's width; under 0, there is no shade to read. How much of it
    // is gone on the mean.
    width: f32,
    mean: f32,
    // 1 if no shadow map holds the crown at all, else 0.
    alone: f32,
    model_from_world: mat3x3<f32>,
}

// What the light of a sun or a lamp finds on its way out of a crown.
struct Way {
    // The share of it that gets to the leaves that the eye sees there.
    share: f32,
    // How much of the shade there the eye sees: none of it along the rays.
    apart: f32,
    // How far on, in the world, the crown is behind: its box, and the plane
    // across its middle.
    out: f32,
    // How far on its picture is, which a shadow map holds behind that plane
    // (`behind`).
    picture: f32,
}

// What the cells tell `at` a place, from the middle of the box.
fn line(cells: texture_3d<f32>, between: sampler, at: vec3<f32>, half: vec3<f32>) -> vec4<f32> {
    let told = textureSampleLevel(cells, between, at / (2.0 * half) + 0.5, 0.0) * 2.0 - 1.0;
    return told * vec4<f32>(HEIGHT, SLOPE, SLOPE, SLOPE);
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
    out.at = (crown.model_from_mesh * (mesh_from_world * p)).xyz - crown.low.xyz - out.half;
    out.line = line(cells, between, out.at, out.half);
    out.width = crown.low.w;
    out.mean = crown.size.w;
    out.alone = crown.alone;
    out.model_from_world = mat3x3<f32>(model_from_world[0].xyz, model_from_world[1].xyz, model_from_world[2].xyz);
    return out;
}

// Of the light of a sun at `sun`, in the model's frame, for one ray that gets
// there how many do not.
fn odds(line: vec4<f32>, sun: vec3<f32>) -> f32 {
    return exp(-(line.x + dot(line.yzw, sun)));
}

// The way out for a light at `l`; `v`: the way to the eye.
fn gets_in(within: Inside, v: vec3<f32>, l: vec3<f32>) -> Way {
    let toward = within.model_from_world * l;
    let away = length(toward);
    let sun = toward / away;
    var way: Way;
    // An eye that looks along the rays sees what they light (shade.rs, `seen`).
    way.apart = 1.0 - exp(-acos(clamp(dot(v, l), -1.0, 1.0)) / within.width);
    way.share = 1.0 / (1.0 + way.apart * odds(within.line, sun));
    let out = (within.half - within.at * sign(sun)) / max(abs(sun), vec3<f32>(1e-4));
    let middle = -dot(within.at, sun);
    way.out = max(max(min(out.x, min(out.y, out.z)), middle), 0.0) / away;
    way.picture = max(middle - BEFORE * length(within.half), 0.0) / away * (1.0 - within.alone);
    return way;
}

// How far down the rays of a light at `l` from `p`, both in the model's frame,
// the crown's picture stands in its shadow map: behind its middle, for its own
// leaves to be before it where they look for the shade of other things.
fn behind(crown: Crown, p: vec3<f32>, l: vec3<f32>) -> f32 {
    let half = 0.5 * crown.size.xyz;
    return dot(p - crown.low.xyz - half, l) + BEHIND * length(half);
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

// How much of a sun's shade the crown tells here, its shadow map being too
// coarse to tell leaves apart, or none: from 0 to 1.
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

// How far towards sun `id` from `p` a cascade of its shadow map sees, but for
// a hair, or for half the way if that is less: at its very edge nothing is in
// the shade. Then how much of that is left once Bevy has moved a lookup.
fn seen_ahead(id: u32, cascade: u32, p: vec4<f32>) -> vec2<f32> {
    let light = &lights.directional_lights[id];
    let slice = &(*light).cascades[cascade];
    let along = vec4<f32>(
        (*slice).clip_from_world[0].z,
        (*slice).clip_from_world[1].z,
        (*slice).clip_from_world[2].z,
        (*slice).clip_from_world[3].z,
    );
    let rise = dot(along.xyz, (*light).direction_to_light);
    let edge = (1.0 - dot(along, p)) / rise;
    let ahead = max(edge - 1e-4 / rise, 0.5 * edge);
    return vec2<f32>(ahead, ahead - (*light).shadow_depth_bias - (*light).shadow_normal_bias * (*slice).texel_size);
}

// How much of sun `id` gets to a leaf; `n`: its side that the sun lights;
// `most`: how much of its shade the crown tells (`blurred`); `gone`: how much
// of the crown is in no shadow map, a picture having taken its place.
//
// One shadow is looked up, at the leaf or, if the crown tells all of its own,
// where the rays leave the crown. Where the one gives way to the other, it is
// from part of the way there: the crown tells what stops the light until that
// point, and the shadow map what does after it.
fn sun_on(
    id: u32, within: Inside, cells: texture_3d<f32>, between: sampler, most: f32, gone: f32,
    p: vec4<f32>, n: vec3<f32>, v: vec3<f32>, view_z: f32, frag_coord: vec2<f32>,
) -> f32 {
    let light = &lights.directional_lights[id];
    let l = (*light).direction_to_light;
    let shadowed = ((*light).flags & DIRECTIONAL_LIGHT_FLAGS_SHADOWS_ENABLED_BIT) != 0u;
    var share = 1.0;
    // How much brighter it is for the eye than the shadow map tells.
    var more = 1.0;
    var way = 0.0;
    var side = n;
    if (most > 0.0) {
        let own = gets_in(within, v, l);
        share = pow(own.share, most);
        way = own.out * most;
        side = mix(n, l, most);
        let cascade = get_cascade_index(id, view_z);
        if (shadowed && cascade < (*light).num_cascades) {
            var ahead = seen_ahead(id, cascade, p);
            let next = (1.0 - (*light).cascades_overlap_proportion) * (*light).cascades[cascade].far_bound;
            if (cascade + 1u < (*light).num_cascades && -view_z >= next) {
                ahead = min(ahead, seen_ahead(id, cascade + 1u, p));
            }
            // Beyond what the shadow map sees Bevy finds no shade, not even
            // that of a hill behind the eye; but what stands there shades the
            // plane where its sight ends. Look from that plane, and the crown
            // tells what is before it: unless its own picture is beyond.
            if (ahead.y < way && (gone == 0.0 || ahead.x >= own.picture)) {
                let toward = within.model_from_world * l;
                let there = within.at + toward * ahead.x;
                share = own.share;
                if (gone < 1.0 && all(abs(there) <= within.half)) {
                    // The map tells the shade that the leaves beyond cast
                    // there; of it, the eye sees what the crown says.
                    let shade = odds(line(cells, between, there, within.half), normalize(toward));
                    let visible = 1.0 + own.apart * shade;
                    share = min(share * pow(visible, 1.0 - gone), 1.0);
                    more = pow((1.0 + within.mean * shade) / visible, 1.0 - gone);
                }
                way = ahead.x - (*light).shadow_depth_bias;
                // Across the rays still, for a leaf not to stand in its own light.
                side = n - l * dot(n, l);
            }
        }
    }
    if (!shadowed) {
        return share;
    }
    let told = fetch_directional_shadow(id, p + vec4<f32>(l * way, 0.0), side, view_z, frag_coord);
    return share * min(told * more, 1.0);
}
