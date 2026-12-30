// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// A model far off, drawn as a picture of itself (pictures.rs): the leaves
// that a pixel sees, how much of what is behind they hide, and the light
// they send for wherever the sun is.

import bevy_pbr::render::{
    clustered_forward,
    mesh_functions,
    mesh_view_bindings::{clustered_lights, lights, view},
    mesh_view_types::POINT_LIGHT_FLAGS_SHADOWS_ENABLED_BIT,
    pbr_ambient::ambient_light,
    pbr_functions::{calculate_view, main_pass_post_lighting_processing},
    pbr_lighting::{
        directional_light, F_AB, LAYER_BASE, LightingInput, perceptualRoughnessToRoughness, point_light, spot_light,
    },
    pbr_types::{pbr_input_new, STANDARD_MATERIAL_FLAGS_FOG_ENABLED_BIT},
    shadows::{fetch_point_shadow, fetch_spot_shadow},
    view_transformations::position_world_to_clip,
};
import osage_props::leaf_shade::{Crown, Inside, depth, gets_in, inside, sun_on};
import osage_props::pictures_from::{LEAST, PI, drawn, shown, so_far, texels, told, turned_to_the_eye};

@if(ENVIRONMENT_MAP)
import bevy_pbr::light_probe::environment_map::environment_map_light;
@if(VISIBILITY_RANGE_DITHER)
import osage_props::passing::passed;
@if(VISIBILITY_RANGE_DITHER && !PASSES)
import bevy_pbr::render::pbr_functions::visibility_range_dither;

// What the crown hides of the sun from its own leaves.
@group(constants::MATERIAL_BIND_GROUP) @binding(4) var<uniform> crown: Crown;
@group(constants::MATERIAL_BIND_GROUP) @binding(5) var cells: texture_3d<f32>;

struct Vertex {
    @builtin(instance_index) instance_index: u32,
    @location(0) position: vec3<f32>,
    @location(2) uv: vec2<f32>,
}

// `Shown`, at the same place to the last bit as in the pass before the picture
// (pictures_prepass.wesl), whatever a graphics card makes of each of the two
// programs: a pixel is drawn only if it is no further.
struct Placed {
    @invariant @builtin(position) position: vec4<f32>,
    @location(0) world_position: vec4<f32>,
    @location(1) first: vec4<f32>,
    @location(2) second: vec4<f32>,
    @location(3) third: vec4<f32>,
    @location(4) @interpolate(flat) sides: vec3<u32>,
    @location(5) @interpolate(flat) shares: vec3<f32>,
    @location(6) @interpolate(flat) level: f32,
    @location(7) @interpolate(flat) instance_index: u32,
    @location(8) @interpolate(flat) there: f32,
    @if(VISIBILITY_RANGE_DITHER && !PASSES)
    @location(9) @interpolate(flat) visibility_range_dither: i32,
    @location(10) facing: vec3<f32>,
    @location(11) @interpolate(flat) gone: f32,
}

struct Shown {
    @builtin(position) position: vec4<f32>,
    @location(0) world_position: vec4<f32>,
    @location(1) first: vec4<f32>,
    @location(2) second: vec4<f32>,
    @location(3) third: vec4<f32>,
    @location(4) @interpolate(flat) sides: vec3<u32>,
    @location(5) @interpolate(flat) shares: vec3<f32>,
    @location(6) @interpolate(flat) level: f32,
    @location(7) @interpolate(flat) instance_index: u32,
    // How much of it is there yet, or still, from 0 to 1.
    @location(8) @interpolate(flat) there: f32,
    @if(VISIBILITY_RANGE_DITHER && !PASSES)
    @location(9) @interpolate(flat) visibility_range_dither: i32,
    @location(10) facing: vec3<f32>,
    // How much of the model is in no shadow map any more.
    @location(11) @interpolate(flat) gone: f32,
}

@vertex
fn vertex(in: Vertex) -> Placed {
    let world_from_local = mesh_functions::get_world_from_local(in.instance_index);
    let corner = turned_to_the_eye(
        world_from_local, mesh_functions::get_local_from_world(in.instance_index), in.uv);
    var out: Placed;
    out.world_position = vec4<f32>(corner.position, 1.0);
    out.position = position_world_to_clip(corner.position);
    out.first = corner.first;
    out.second = corner.second;
    out.third = corner.third;
    out.facing = corner.facing;
    out.sides = corner.sides;
    out.shares = corner.shares;
    out.level = corner.level;
    out.instance_index = in.instance_index;
    out.there = 1.0;
    out.gone = 1.0;
@if(VISIBILITY_RANGE_DITHER) {
    let passed = passed(in.instance_index, world_from_local[3].xyz);
    out.there = 1.0 - passed.y;
@if(PASSES) {
    out.there = out.there * passed.x;
    out.gone = passed.x;
}
    // Meshes that Bevy fades cast the whole of theirs until they are gone.
@if(!PASSES)
    out.gone = floor(passed.x);
}
    // Meshes whose leaves do not go one by one give way pixel by pixel.
@if(VISIBILITY_RANGE_DITHER && !PASSES)
    out.visibility_range_dither =
        min(mesh_functions::get_visibility_range_dither_level(in.instance_index, world_from_local[3]), 0);
    return out;
}

// The leaves seen in a pixel, all of them.
struct Leaves {
    // Of the light on them: what they reflect, what they let through.
    colour: vec3<f32>,
    through: vec3<f32>,
    // How much of what is seen is leaves, and no wood.
    share: f32,
    // The way to the eye, and the model's upright, in the world.
    v: vec3<f32>,
    up: vec3<f32>,
}

// How many of the sheets of wood, and of those of leaves, have a normal
// whose rise has the square `up`, for as many as if they were turned every
// way (sides.rs, `lies`).
fn lie(up: f32) -> vec2<f32> {
    return max(1.0 + told.lies * (1.5 * up - 0.5), vec2<f32>(0.0));
}

// How much of them the eye sees, for what it sees of sheets turned every way.
fn seen(leaves: Leaves) -> vec2<f32> {
    let up = dot(leaves.v, leaves.up);
    return 1.0 + 0.25 * told.lies * (1.5 * up * up - 0.5);
}

// The cosine of the slant from the eye at which one sheet mirrors as much of
// an even sky as all of them do.
fn slant(leaves: Leaves) -> f32 {
    let up = dot(leaves.v, leaves.up);
    let flat = told.lies * (1.5 * up * up - 0.5);
    let mirrored = max(told.sky.xz + flat * told.sky.yw, vec2<f32>(1e-4)) / seen(leaves);
    return dot(log2(mirrored), vec2<f32>(leaves.share - 1.0, -leaves.share)) / 9.28;
}

// The square of the rise of the way half way between the eye's and `l`.
fn half_way(leaves: Leaves, l: vec3<f32>) -> f32 {
    let half = dot(leaves.v + l, leaves.up);
    return half * half / max(2.0 + 2.0 * dot(leaves.v, l), 1e-5);
}

// Of the light of a sun at `l` on a sheet that faces it, what the sheets of
// a crown send to the eye, all of them lit: reflected; what they let through
// is the same for a sun at -l. For wood, and for leaves.
//
// Each side is Lambertian. The mean of max(n·l, 0) over the normals n that
// the eye sees, each counted by how much of it is seen, max(n·v, 0), and by
// how many there are (`lie`), which a tensor of the second degree tells,
// whose axes are the way half way between v and l, and the way across both.
// For leaves turned every way, it is Ross's scattering function (The
// radiation regime and architecture of plant stands, 1981).
fn lit(leaves: Leaves, l: vec3<f32>) -> vec2<f32> {
    let cosine = clamp(dot(leaves.v, l), -1.0, 1.0);
    let rest = PI - acos(cosine);
    let sine = sqrt(max(1.0 - cosine * cosine, 0.0));
    let even = sine + rest * cosine;
    let turned = 0.2 * (rest + sine * cosine);
    let side = dot(cross(leaves.v, l), leaves.up);
    let across = side * side / max(sine * sine, 1e-5);
    let flat = even / 15.0 * (1.0 - 3.0 * across) + turned * (2.0 * half_way(leaves, l) + across - 1.0);
    return 2.0 / (3.0 * PI) * max(even + 1.5 * told.lies * flat, vec2<f32>(0.0)) / seen(leaves);
}

// What they mirror of it: those do that happen to be turned as a mirror
// should, as many whatever the angle; the more the light grazes them, the
// more they shine (Schlick), until rough facets hide one another. Their
// relief then turns some of these to the light again.
fn mirrored(leaves: Leaves, l: vec3<f32>) -> vec2<f32> {
    let off = 0.5 * (PI - acos(clamp(dot(leaves.v, l), -1.0, 1.0)));
    let grazing = 1.0 - sin(off);
    let facing = vec2<f32>(told.wood.y, told.leaves.y);
    // What hardly shines when it faces the eye does not from its edge either,
    // as Bevy has it (pbr_lighting.wesl, `fresnel`).
    let edgeways = min(3.0 * 50.0 * 0.33 * facing, vec2<f32>(1.0));
    let shine = mix(facing, edgeways, grazing * grazing * grazing * grazing * grazing);
    let edge = off * off + vec2<f32>(told.wood.w, told.leaves.w);
    return 0.25 * shine * edge / (edge + vec2<f32>(told.wood.z, told.leaves.z))
        * lie(half_way(leaves, l)) / seen(leaves);
}

// What the leaves send to the eye of a light at `l`, all of which gets to
// them; for as much of it on a sheet that faces it, over π.
fn sent(leaves: Leaves, l: vec3<f32>) -> vec3<f32> {
    let wood = 1.0 - leaves.share;
    let near = dot(lit(leaves, l), vec2<f32>(wood, leaves.share));
    let far = lit(leaves, -l).y * leaves.share;
    return leaves.colour * near + leaves.through * far + dot(mirrored(leaves, l), vec2<f32>(wood, leaves.share));
}

// A sheet at `p` that faces a light at `l`, white and too rough to shine: of
// that light, Bevy tells what falls on it over π, once the air, the distance
// and what the light shines through have taken their share.
fn facing(p: vec4<f32>, l: vec3<f32>) -> LightingInput {
    var sheet: LightingInput;
    sheet.layers[LAYER_BASE].NdotV = 1.0;
    sheet.layers[LAYER_BASE].N = l;
    sheet.layers[LAYER_BASE].R = l;
    sheet.layers[LAYER_BASE].perceptual_roughness = 0.5;
    sheet.layers[LAYER_BASE].roughness = 0.25;
    sheet.P = p.xyz;
    sheet.V = l;
    sheet.diffuse_color = vec3<f32>(1.0);
    sheet.F_ab = vec2<f32>(0.1);
    return sheet;
}

// The light of lamps, as that of a sun where the leaves stand; other things
// shade them where the rays leave the crown. `clusters`: those near.
fn of_lamps(
    leaves: Leaves, inside: Inside, p: vec4<f32>, clusters: clustered_forward::ClusterableObjectIndexRanges,
    frag_coord: vec2<f32>,
) -> vec3<f32> {
    var light = vec3<f32>(0.0);
    for (var i = clusters.first_point_light_index_offset; i < clusters.first_rect_light_index_offset; i = i + 1u) {
        let id = clustered_forward::get_clusterable_object_id(i);
        let lamp = &clustered_lights.data[id];
        let way = (*lamp).position_radius.xyz - p.xyz;
        let l = normalize(way);
        let own = gets_in(inside, leaves.v, l);
        // A lamp in the crown is not behind it.
        let edge = p + vec4<f32>(l * min(own.out, 0.5 * length(way)), 0.0);
        let shadowed = ((*lamp).flags & POINT_LIGHT_FLAGS_SHADOWS_ENABLED_BIT) != 0u;
        var sheet = facing(p, l);
        var falls = vec3<f32>(0.0);
        var shadow = own.share;
        if (i < clusters.first_spot_light_index_offset) {
            falls = point_light(id, &sheet, true, true);
            if (shadowed) {
                shadow = shadow * fetch_point_shadow(id, edge, l, frag_coord);
            }
        } else {
            falls = spot_light(id, &sheet, true);
            if (shadowed) {
                shadow = shadow * fetch_spot_shadow(id, edge, l, (*lamp).shadow_map_near_z, frag_coord);
            }
        }
        light = light + falls * sent(leaves, l) * shadow;
    }
    return light;
}

@fragment
fn fragment(in: Shown) -> @location(0) vec4<f32> {
@if(VISIBILITY_RANGE_DITHER && !PASSES)
    visibility_range_dither(in.position, in.visibility_range_dither);

    let local_from_world = mesh_functions::get_local_from_world(in.instance_index);
    let parallel = view.clip_from_view[3][3] == 1.0;
    let v = calculate_view(in.world_position, parallel);
    // In the model's frame, from what the pictures turn about; and the way to
    // the eye there, as long as a metre of the world.
    let q = (local_from_world * in.world_position).xyz - told.centre.xyz;
    let away = (local_from_world * vec4<f32>(v, 0.0)).xyz;

    let seen = shown(in.sides, in.shares, in.first, in.second, in.third, in.facing, in.level);
    var hidden = so_far(seen.hidden, in.there);
@if(SOFT) {
    if (hidden < LEAST) {
        discard;
    }
} @else {
    if (!drawn(in.position.xy, hidden)) {
        discard;
    }
    hidden = 1.0;
}
    var leaves: Leaves;
    leaves.colour = seen.colour;
    leaves.share = seen.leaves;
    leaves.through =
        min(leaves.colour * told.through.rgb, max(vec3<f32>(1.0) - leaves.colour, vec3<f32>(0.0)));
    leaves.v = v;
    leaves.up = normalize(mesh_functions::get_world_from_local(in.instance_index)[1].xyz);
    // Where they stand, along the eye's ray.
    let steep = 0.5 * length(away);
    var before = 0.0;
    for (var i = 0u; i < 3u; i = i + 1u) {
        let towards = told.towards[in.sides[i]].xyz;
        before = before + (seen.before[i] - dot(q, towards)) / max(dot(away, towards), steep) * seen.hides[i];
    }
    // A pixel that is discarded may go on here: its place must be somewhere.
    before = before / max(dot(seen.hides, vec3<f32>(1.0)), LEAST);
    let p = in.world_position + vec4<f32>(v * before, 0.0);
    let inside = inside(crown, cells, texels, local_from_world, p);
    let view_z = depth(p);

    var light = vec3<f32>(0.0);
    for (var i = 0u; i < lights.n_directional_lights; i = i + 1u) {
        let l = lights.directional_lights[i].direction_to_light;
        var sheet = facing(p, l);
        light = light + directional_light(i, &sheet, true) * sent(leaves, l)
            * sun_on(i, inside, cells, texels, 1.0, max(in.gone, inside.alone), p, l, v, view_z, in.position.xy);
    }
    var clusters = clustered_forward::unpack_clusterable_object_index_ranges(
        clustered_forward::view_fragment_cluster_index(in.position.xy, view_z, parallel));
    light = light + of_lamps(leaves, inside, p, clusters, in.position.xy);

    // The sky, on both sides of the leaves.
    let surface = mix(told.wood, told.leaves, leaves.share);
    let slant = slant(leaves);
    light = light
        + ambient_light(p, v, v, slant, leaves.colour, vec3<f32>(surface.y), surface.x, vec3<f32>(1.0))
        + ambient_light(p, -v, -v, 1.0, leaves.through * leaves.share, vec3<f32>(0.0), 1.0, vec3<f32>(1.0));
@if(ENVIRONMENT_MAP) {
    var side: LightingInput;
    side.layers[LAYER_BASE].NdotV = slant;
    side.layers[LAYER_BASE].N = v;
    side.layers[LAYER_BASE].R = v;
    side.layers[LAYER_BASE].perceptual_roughness = surface.x;
    side.layers[LAYER_BASE].roughness = perceptualRoughnessToRoughness(surface.x);
    side.P = p.xyz;
    side.V = v;
    side.diffuse_color = leaves.colour;
    side.F0_dielectric = vec3<f32>(surface.y);
    side.F_ab = F_AB(surface.x, slant);
    let near = environment_map_light(&side, &clusters, false);
    side.layers[LAYER_BASE].N = -v;
    side.diffuse_color = leaves.through * leaves.share;
    side.F0_dielectric = vec3<f32>(0.0);
    light = light + near.diffuse + near.specular + environment_map_light(&side, &clusters, false).diffuse;
}

    var input = pbr_input_new();
    input.material.flags = STANDARD_MATERIAL_FLAGS_FOG_ENABLED_BIT;
    input.frag_coord = in.position;
    input.world_position = p;
    let foggy = main_pass_post_lighting_processing(input, vec4<f32>(view.exposure * light, hidden));
    return vec4<f32>(foggy.rgb * hidden, hidden);
}
