// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Which of a model's pictures (pictures.rs) show it from somewhere, and
// where to read them. For the picture on the screen (pictures.wesl), and for
// shadow maps and the passes before it (pictures_prepass.wesl), whose eye is
// the light: a tree's shadow is its picture from the sun.

import bevy_pbr::render::{mesh_view_bindings::view, utils::interleaved_gradient_noise};

const PI: f32 = 3.14159265;
// As in sides.rs.
const ACROSS: u32 = 5u;
const SIDES: u32 = ACROSS * ACROSS;

// As in pictures.rs.
struct Told {
    // What the pictures turn about, from where they stand; w: how far the
    // model goes from it aside.
    centre: vec4<f32>,
    // rgb: light let through over light reflected; w: how far the model goes
    // above and below the centre.
    through: vec4<f32>,
    // Of its wood, and of its leaves: their roughness; the light one mirrors
    // when it faces the eye; the square of the angle under which rough facets
    // hide one another, and how much of it their relief makes up for.
    wood: vec4<f32>,
    leaves: vec4<f32>,
    // Of both, what they mirror of an even sky, turned every way, and more
    // where they lie flat; then how much more of them does.
    sky: vec4<f32>,
    lies: vec2<f32>,
    towards: array<vec4<f32>, SIDES>,
    frames: array<vec4<f32>, SIDES>,
}

@group(constants::MATERIAL_BIND_GROUP) @binding(0) var<uniform> told: Told;
@group(constants::MATERIAL_BIND_GROUP) @binding(1) var colours: texture_2d_array<f32>;
@group(constants::MATERIAL_BIND_GROUP) @binding(2) var texels: sampler;
@group(constants::MATERIAL_BIND_GROUP) @binding(3) var depths: texture_2d_array<f32>;

// A corner of the square that shows a model, and how to read the pictures there.
struct Corner {
    // In the world.
    position: vec3<f32>,
    // On from there along the eye's ray, as far as a metre of the model; and
    // the way to the eye in the model's frame.
    on: vec3<f32>,
    v: vec3<f32>,
    // The three pictures around the way to the eye, and the share of each.
    sides: vec3<u32>,
    shares: vec3<f32>,
    // For each, `read_at`, and how much of the way to the eye is towards it.
    first: vec4<f32>,
    second: vec4<f32>,
    third: vec4<f32>,
    facing: vec3<f32>,
    // The size of the pictures to read.
    level: f32,
}

// Where a direction falls on the square of sides, from 0 to ACROSS - 1 (sides.rs, `towards`).
fn on_square(v: vec3<f32>) -> vec2<f32> {
    let middle = f32(ACROSS - 1u) / 2.0;
    let ring = middle * (1.0 - asin(clamp(v.y, 0.0, 1.0)) / (PI / 2.0));
    if (max(abs(v.x), abs(v.z)) < 1e-5) {
        return vec2<f32>(middle);
    }
    if (abs(v.x) >= abs(v.z)) {
        let at = ring * sign(v.x);
        return middle + vec2<f32>(at, at * atan(v.z / v.x) / (PI / 4.0));
    }
    let at = ring * sign(v.z);
    return middle + vec2<f32>(at * atan(v.x / v.z) / (PI / 4.0), at);
}

// Which way a picture's right and top are.
fn axes_of(side: u32) -> mat2x3<f32> {
    let towards = told.towards[side].xyz;
    var right = vec3<f32>(1.0, 0.0, 0.0);
    if (towards.y < 0.9999) {
        right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), towards));
    }
    return mat2x3<f32>(right, cross(towards, right));
}

// Where the eye's ray through `q` meets the plane of a picture, and how far it
// goes on across it for each metre by which what it meets there stands before
// that plane. `ray`: the way to the eye from `q`; both in the model's frame,
// `q` from what the pictures turn about.
//
// Both are told times `dot(ray, towards)`, for a pixel to divide them by: rays
// that meet leave the square each its own way, and what is read then changes
// evenly across it only so.
fn read_at(side: u32, ray: vec3<f32>, q: vec3<f32>) -> vec4<f32> {
    let towards = told.towards[side].xyz;
    let axes = axes_of(side);
    let frame = told.frames[side];
    let facing = dot(ray, towards);
    let at = ((q * axes - frame.xy) * facing - ray * axes * dot(q, towards)) / frame.zw;
    let faster = ray * axes / frame.zw;
    return vec4<f32>(at * vec2<f32>(0.5, -0.5) + 0.5 * facing, faster * vec2<f32>(0.5, -0.5));
}

// `corner`: -1 or 1 along each side of the square, which faces the eye in the
// model's frame: a place that stretches the model does so to the square too.
fn turned_to_the_eye(world_from_local: mat4x4<f32>, local_from_world: mat4x4<f32>, corner: vec2<f32>) -> Corner {
    let centre = (world_from_local * vec4<f32>(told.centre.xyz, 1.0)).xyz;
    let to_world = mat3x3<f32>(world_from_local[0].xyz, world_from_local[1].xyz, world_from_local[2].xyz);
    let to_model = mat3x3<f32>(local_from_world[0].xyz, local_from_world[1].xyz, local_from_world[2].xyz);

    // The sun's rays are parallel, the eye's meet.
    let meet = view.clip_from_view[3][3] < 0.5;
    var away = view.world_from_view[2].xyz;
    var pixel = 2.0 / (view.clip_from_view[1][1] * view.viewport.w);
    var far = 1.0;
    if (meet) {
        away = view.world_position.xyz - centre;
        far = length(away);
        away = away / far;
        pixel = pixel * far;
    }
    // Metres of the model for one of the world, along that way; and of the
    // world for one of the model, across it, by the area they make.
    let along = length(to_model * away);
    let scale = sqrt(abs(determinant(to_world)) * along);
    let v = to_model * away / along;
    var out: Corner;
    out.v = v;

    // Between three sides. A cell of the square is cut along the line that
    // goes to its middle: two of the three look from as high up.
    let last = f32(ACROSS - 1u);
    let at = clamp(on_square(v), vec2<f32>(0.0), vec2<f32>(last));
    let cell = min(floor(at), vec2<f32>(last - 1.0));
    var within = at - cell;
    let mirrored = (cell.x < last / 2.0) != (cell.y < last / 2.0);
    if (mirrored) {
        within.x = 1.0 - within.x;
    }
    let lower = within.x > within.y;
    var third = select(vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 0.0), lower);
    var first = vec2<f32>(0.0);
    var second = vec2<f32>(1.0);
    let most = max(within.x, within.y);
    let least = min(within.x, within.y);
    if (mirrored) {
        first.x = 1.0;
        second.x = 0.0;
        third.x = 1.0 - third.x;
    }
    let row = vec2<f32>(1.0, f32(ACROSS));
    out.sides = vec3<u32>(vec3<f32>(dot(cell + first, row), dot(cell + second, row), dot(cell + third, row)) + 0.5);
    // The nearest counts for more than its share: two pictures of a crown
    // laid over one another are a blur.
    let shares = pow(vec3<f32>(1.0 - most, least, most - least), vec3<f32>(SHARPER));
    out.shares = shares / (shares.x + shares.y + shares.z);

    // The square holds what the pictures show, as they lie across the way to
    // the eye. Lying at a slant, they show it smaller than it is: what they
    // hide counts for more. What sticks out for the eye and for none of them is
    // cut: 1 % of most trees, 5 % of a box seen from between two rings of sides.
    var right = vec3<f32>(1.0, 0.0, 0.0);
    if (abs(v.y) < 0.9999) {
        right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), v));
    }
    let up = cross(v, right);
    var low = vec2<f32>(1e9);
    var high = vec2<f32>(-1e9);
    for (var i = 0u; i < 3u; i = i + 1u) {
        if (out.shares[i] < LEAST) {
            continue;
        }
        let side = out.sides[i];
        let frame = told.frames[side];
        let axes = axes_of(side);
        let across = vec2<f32>(dot(axes[0], right), dot(axes[0], up));
        let along = vec2<f32>(dot(axes[1], right), dot(axes[1], up));
        let middle = frame.x * across + frame.y * along;
        let half = frame.z * abs(across) + frame.w * abs(along);
        low = min(low, middle - half);
        high = max(high, middle + half);
        out.shares[i] = out.shares[i] / max(dot(v, told.towards[side].xyz), 0.5);
    }
    let on = mix(low, high, corner * 0.5 + 0.5) + corner * pixel / scale;
    let q = right * on.x + up * on.y;
    out.position = centre + to_world * q;
    // Rays that meet show larger what stands nearer.
    var ray = v;
    out.on = -away / along;
    if (meet) {
        ray = v - q / (along * far);
        out.on = (out.position - view.world_position.xyz) / (along * far);
    }
    out.first = read_at(out.sides.x, ray, q);
    out.second = read_at(out.sides.y, ray, q);
    out.third = read_at(out.sides.z, ray, q);
    out.facing = vec3<f32>(dot(ray, told.towards[out.sides.x].xyz), dot(ray, told.towards[out.sides.y].xyz),
        dot(ray, told.towards[out.sides.z].xyz));

    let half = told.frames[out.sides.x].zw * scale;
    let texel = 2.0 * sqrt(half.x * half.y) / f32(textureDimensions(colours).x);
    out.level = max(log2(pixel / texel) + LEVEL, 0.0);
    return out;
}

const SHARPER: f32 = 2.0;
// A picture that counts for less is left out.
const LEAST: f32 = 0.004;
// Between two sizes, the finer: read between texels, a picture is softer
// than what a pixel sees of it.
const LEVEL: f32 = -0.5;

// Where the eye's ray meets what a picture shows: where to read it, how far
// that stands before the picture's middle, and how much of it is leaves.
// `ray`: `read_at`, divided.
//
// What is read at a place tells where the ray would be there: to read again,
// until that is about the same place. Beside a trunk the ray may go from it to
// the empty air next to it and back; it is then between the two, where half
// the step back leads. Without that a tree seen from above has two trunks.
fn on_leaves(side: u32, ray: vec4<f32>) -> vec4<f32> {
    let far = length(vec2<f32>(told.centre.w, told.through.w));
    var at = ray.xy;
    var before = 0.0;
    var leaves = 0.0;
    var last = 0.0;
    for (var i = 0; i < STEPS; i = i + 1) {
        let read = textureSampleLevel(depths, texels, at, side, 0.0);
        let step = (read.r * 2.0 - 1.0) * far - before;
        leaves = read.g;
        let back = select(0.0, clamp(-step / last, 0.0, 1.0), i > 0);
        before = before + step / (1.0 + back);
        last = step;
        let from_here = ray.xy + ray.zw * before - at;
        at = at + from_here;
        if (dot(from_here, from_here) < NEAR * NEAR) {
            break;
        }
    }
    return vec4<f32>(at, before, leaves);
}

const STEPS: i32 = 3;
// A texel, of a picture's side.
const NEAR: f32 = 1.0 / 128.0;

// What the pictures show in a pixel.
struct Shown {
    // The mean of what is seen, and how much of what is behind it hides.
    colour: vec3<f32>,
    hidden: f32,
    // How much of what is seen is leaves, and no wood.
    leaves: f32,
    // How much each picture hides, and how far what it shows stands before
    // its middle.
    hides: vec3<f32>,
    before: vec3<f32>,
}

fn shown(
    sides: vec3<u32>, shares: vec3<f32>, first: vec4<f32>, second: vec4<f32>, third: vec4<f32>, facing: vec3<f32>,
    level: f32,
) -> Shown {
    // An eye in the model may look along a picture, or at its back.
    let by = 1.0 / max(facing, vec3<f32>(0.1));
    var rays = array<vec4<f32>, 3>(first * by.x, second * by.y, third * by.z);
    var out: Shown;
    var asked = 0.0;
    var told = 0.0;
    for (var i = 0u; i < 3u; i = i + 1u) {
        if (shares[i] < LEAST) {
            continue;
        }
        asked = asked + shares[i];
        let at = on_leaves(sides[i], rays[i]);
        // A ray that leaves a picture learns nothing there, not even that
        // nothing hides it: of the foot of a trunk behind leaves, a side
        // further up knows only how far these are. The others tell for it.
        if (any(at.xy < vec2<f32>(0.0)) || any(at.xy > vec2<f32>(1.0))) {
            continue;
        }
        told = told + shares[i];
        let seen = textureSampleLevel(colours, texels, at.xy, sides[i], level);
        let hides = seen.a * shares[i];
        out.hides[i] = hides;
        out.before[i] = at.z;
        out.hidden = out.hidden + hides;
        out.colour = out.colour + seen.rgb * shares[i];
        out.leaves = out.leaves + at.w * hides;
    }
    let all = max(out.hidden, LEAST);
    out.colour = out.colour / all;
    out.leaves = out.leaves / all;
    out.hidden = min(out.hidden * asked / max(told, LEAST), 1.0);
    return out;
}

// What a picture that hides `hidden` of a pixel hides of it when it is
// `there` from 0 to 1, for what is left of the meshes then and the picture to
// hide `hidden` together: light goes through a share of the crown, then
// through the rest, and each lets as little by as its share of the leaves
// (Beer and Lambert's law). Where nothing gets through the meshes, the
// picture may come a little less soon than at once.
fn so_far(hidden: f32, there: f32) -> f32 {
    if (there >= 1.0) {
        return hidden;
    }
    let crossed = min(hidden, 0.98);
    return hidden * (1.0 - pow(1.0 - crossed, max(there, 0.0))) / max(crossed, LEAST);
}

// Whether a pixel shows what hides `hidden` of it, where it shows that or
// what is behind: as many pixels do. For a camera that blends them, other
// ones from frame to frame, by the golden ratio: a pixel shows it in as large
// a share of any few frames in a row (interleaved gradient noise: Jimenez,
// Next generation post processing in Call of Duty, 2014; animated so: Wolfe,
// Animating noise for integration over time, 2017).
fn drawn(pixel: vec2<f32>, hidden: f32) -> bool {
    var noise = interleaved_gradient_noise(floor(pixel), 0u);
@if(MOTION_VECTOR_PREPASS)
    noise = fract(noise + f32(view.frame_count % 1024u) * 0.618034);
    return noise < hidden;
}
