// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import bevy_pbr::render::{forward_io::VertexOutput, mesh_view_bindings::view};

@group(constants::MATERIAL_BIND_GROUP) @binding(0) var<uniform> cell: vec4<f32>;
@group(constants::MATERIAL_BIND_GROUP) @binding(1) var<uniform> samples: vec4<u32>;
@group(constants::MATERIAL_BIND_GROUP) @binding(2) var atlas: texture_2d_array<f32>;

struct Output {
    @location(0) colour: vec4<f32>,
    @builtin(frag_depth) depth: f32,
}

fn pose_sample(coords: vec2<i32>, face: i32) -> vec4<f32> {
    let base = textureLoad(atlas, coords, face, 0);
    if base.a != -2.0 { return base; }
    let width = samples.x * samples.y;
    var id = u32(base.x) | (u32(base.y) << 16u);
    for (var level = 0u; level <= 32u; level++) {
        let point = vec2<i32>(i32(id % width), i32((id / width) % width));
        let node = textureLoad(atlas, point, i32(6u + id / (width * width)), 0);
        if node.a != -2.0 { return node; }
        let raised = (samples.z & (1u << u32(node.x))) != 0u;
        id = select(id + 1u, u32(node.y) | (u32(node.z) << 16u), raised);
    }
    return vec4(0.0, 0.0, 0.0, -1.0);
}

@fragment
fn fragment(in: VertexOutput) -> Output {
    let eye = view.world_position.xyz;
    let direction = normalize(in.world_position.xyz - eye);
    let origin = eye - cell.xyz;
    var distance = 1e30;
    var face = 0u;
    for (var axis = 0u; axis < 3u; axis++) {
        if direction[axis] != 0.0 {
            let plane = select(0.0, cell.w, direction[axis] > 0.0);
            let to_plane = (plane - origin[axis]) / direction[axis];
            if to_plane < distance {
                distance = to_plane;
                face = axis * 2u + select(0u, 1u, direction[axis] > 0.0);
            }
        }
    }

    let a = (face / 2u + 1u) % 3u;
    let b = (a + 1u) % 3u;
    let exit_position = (origin + distance * direction) / cell.w;
    let position = clamp(vec2(exit_position[a], exit_position[b]), vec2(0.0), vec2(1.0)) * f32(samples.x - 1u);
    let oct = direction / dot(abs(direction), vec3(1.0));
    let uv = vec2(oct[a] + oct[b], oct[a] - oct[b]) * 0.5 + 0.5;
    let angle = clamp(uv * f32(samples.y) - 0.5, vec2(0.0), vec2(f32(samples.y - 1u)));

    var light = vec3(0.0);
    var coverage = 0.0;
    var best_weight = 0.0;
    var hit_distance = 0.0;
    // Each of four points on the face contributes four adjacent angular samples.
    for (var i = 0u; i < 16u; i++) {
        let dp = vec2<u32>(i & 1u, (i >> 1u) & 1u);
        let da = vec2<u32>((i >> 2u) & 1u, (i >> 3u) & 1u);
        let p = min(vec2<u32>(position) + dp, vec2(samples.x - 1u));
        let k = min(vec2<u32>(angle) + da, vec2(samples.y - 1u));
        let pw = select(1.0 - fract(position), fract(position), dp != vec2(0u));
        let aw = select(1.0 - fract(angle), fract(angle), da != vec2(0u));
        let weight = pw.x * pw.y * aw.x * aw.y;
        let texel = pose_sample(vec2<i32>(p * samples.y + k), i32(face));
        if texel.a >= 0.0 {
            coverage += weight;
            light += weight * texel.rgb;
            if weight > best_weight {
                best_weight = weight;
                hit_distance = texel.a;
            }
        }
    }
    if coverage <= 0.0 {
        discard;
    }

    let clip = view.clip_from_world * vec4(eye + (distance + hit_distance) * direction, 1.0);
    var out: Output;
    out.colour = vec4(light / coverage, coverage);
    out.depth = clip.z / clip.w;
    return out;
}
