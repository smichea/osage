// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Deliberately simple attribute checks, independent of the scene's lighting.
struct Placement {
    @location(4) x: vec4f,
    @location(5) y: vec4f,
    @location(6) z: vec4f,
    @location(7) w: vec4f,
}

struct Output {
    @builtin(position) clip: vec4f,
    @location(0) color: vec3f,
}

fn project(m: Placement, p: vec3f) -> vec4f {
    return mat4x4f(m.x, m.y, m.z, m.w) * vec4f(p, 1.0);
}

@vertex
fn oak(m: Placement, @location(0) p: vec3f, @location(1) n: vec3f,
       @location(2) uv: vec2f, @location(3) tangent: vec4f) -> Output {
    let tint = vec3f(uv, 0.1) * 0.4 + (n + 1.0) * 0.15 + (tangent.xyz * tangent.w + 1.0) * 0.1;
    return Output(project(m, p), tint);
}

@vertex
fn tree(m: Placement, @location(0) p: vec3f, @location(1) n: vec3f,
        @location(2) color: vec3f) -> Output {
    return Output(project(m, p), vec3f(0.03) + color * (0.6 + 0.3 * n.y));
}

@fragment
fn pixel(v: Output) -> @location(0) vec4f {
    return vec4f(v.color, 1.0);
}
