// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// The light of a leaf: on the side the eye sees, as Bevy has it; and what
// comes through from the other side. For any material that draws the leaves
// of a mesh (leaf.wesl); that of pictures of one is pictures.wesl's.
//
// A light is on one side of a leaf or on the other. It is added up once, on
// the side where it is, with one search for its shadow. This is Bevy's
// `apply_pbr_lighting` (pbr_functions.wesl) but for that choice, and without
// what `Leaf::supports` refuses: beside a second sum for the far side, Bevy's
// makes a program twice as long, for which a small card runs out of
// registers. Hence also the order: suns first, which need the most, and the
// light of each before its shadow.

import bevy_pbr::render::{
    clustered_forward,
    mesh_types::MESH_FLAGS_SHADOW_RECEIVER_BIT,
    mesh_view_bindings::{clustered_lights, lights, view},
    mesh_view_types::{
        DIRECTIONAL_LIGHT_FLAGS_CONTACT_SHADOWS_ENABLED_BIT, POINT_LIGHT_FLAGS_CONTACT_SHADOWS_ENABLED_BIT,
        POINT_LIGHT_FLAGS_SHADOWS_ENABLED_BIT,
    },
    pbr_ambient::ambient_light,
    pbr_functions::calculate_F0_dielectric,
    pbr_lighting::{
        directional_light, F_AB, LAYER_BASE, LightingInput, perceptualRoughnessToRoughness, point_light, spot_light,
    },
    pbr_types::PbrInput,
    shadows::{fetch_point_shadow, fetch_spot_shadow},
};
import osage_props::leaf_shade::{blurred, depth, Inside, sun_on};

@if(ENVIRONMENT_MAP)
import bevy_pbr::light_probe::environment_map::environment_map_light;
@if(IRRADIANCE_VOLUME)
import bevy_pbr::light_probe::irradiance_volume::irradiance_volume_light;
@if(AREA_LIGHT_LUTS)
import bevy_pbr::render::pbr_lighting::rect_light;
@if(AREA_LIGHT_LUTS && AVAILABLE_STORAGE_BUFFER_BINDINGS__GE_3)
import bevy_pbr::render::pbr_lighting::unpack_clustered_rect_light;
@if(CONTACT_SHADOWS && DEPTH_PREPASS)
import bevy_pbr::render::{mesh_view_bindings::contact_shadows_settings, pbr_functions::calculate_contact_shadow};
@if(LIGHTMAP)
import bevy_pbr::render::mesh_view_types::{
    AMBIENT_LIGHT_FLAGS_AFFECTS_LIGHTMAPPED_MESHES_BIT,
    DIRECTIONAL_LIGHT_FLAGS_AFFECTS_LIGHTMAPPED_MESH_DIFFUSE_BIT,
    POINT_LIGHT_FLAGS_AFFECTS_LIGHTMAPPED_MESH_DIFFUSE_BIT,
};

// The two sides of a leaf, for one light at a time.
struct Sides {
    // The one that the eye sees.
    seen: LightingInput,
    // The other, whose light is seen through the leaf: a second Lambertian
    // lobe turned away from the eye, as in glTF's
    // KHR_materials_diffuse_transmission.
    unseen: LightingInput,
    // Whether any is: twigs let nothing through.
    lets: bool,
    // Whether shadows fall on it.
    shaded: bool,
}

fn sides(leaf: PbrInput, through: vec3<f32>) -> Sides {
    let surface = leaf.material;
    let base = surface.base_color.rgb;
    var out: Sides;
    out.lets = any(through > vec3<f32>(0.0));
    out.shaded = (leaf.flags & MESH_FLAGS_SHADOW_RECEIVER_BIT) != 0u;

    let facing = max(dot(leaf.N, leaf.V), 0.0001);
    out.seen.layers[LAYER_BASE].NdotV = facing;
    out.seen.layers[LAYER_BASE].N = leaf.N;
    out.seen.layers[LAYER_BASE].R = reflect(-leaf.V, leaf.N);
    out.seen.layers[LAYER_BASE].perceptual_roughness = surface.perceptual_roughness;
    out.seen.layers[LAYER_BASE].roughness = perceptualRoughnessToRoughness(surface.perceptual_roughness);
    out.seen.P = leaf.world_position.xyz;
    out.seen.V = leaf.V;
    // No leaf is metal, nor is wood.
    out.seen.diffuse_color = base;
    out.seen.metallic = 0.0;
    out.seen.F0_dielectric = calculate_F0_dielectric(surface.reflectance);
    out.seen.F0_metallic = vec3<f32>(0.0);
    out.seen.F_ab = F_AB(surface.perceptual_roughness, facing);

    out.unseen.layers[LAYER_BASE].NdotV = 1.0;
    out.unseen.layers[LAYER_BASE].N = -leaf.N;
    out.unseen.layers[LAYER_BASE].R = -leaf.N;
    out.unseen.layers[LAYER_BASE].perceptual_roughness = 1.0;
    out.unseen.layers[LAYER_BASE].roughness = 1.0;
    out.unseen.P = leaf.world_position.xyz;
    out.unseen.V = -leaf.V;
    // No more than what the leaf does not reflect.
    out.unseen.diffuse_color = min(base * through, max(vec3<f32>(1.0) - base, vec3<f32>(0.0)));
    out.unseen.metallic = 0.0;
    out.unseen.F0_dielectric = vec3<f32>(0.0);
    out.unseen.F0_metallic = vec3<f32>(0.0);
    out.unseen.F_ab = vec2<f32>(0.1);
    return out;
}

// The side of the sheet that a light at `l` is on, whichever its relief turns
// to it: shadows are looked for from there, for a leaf not to stand in its own
// light. Wood has one side only.
fn lit_side(leaf: PbrInput, sides: Sides, l: vec3<f32>) -> vec3<f32> {
    return leaf.world_normal * select(1.0, -1.0, sides.lets && dot(leaf.world_normal, l) <= 0.0);
}

// What is left of the `share` of a light at `l` once what the picture shows
// has stopped some of it just before the leaf, for a light that asks for that.
// Only on the side that the eye sees: the other is behind the picture.
fn touched(leaf: PbrInput, asks: bool, l: vec3<f32>, share: f32) -> f32 {
@if(CONTACT_SHADOWS && DEPTH_PREPASS) {
    let steps = contact_shadows_settings.linear_steps;
    if (asks && steps > 0u && share > 0.0) {
        return share * calculate_contact_shadow(leaf.world_position.xyz, leaf.frag_coord.xy, l, steps);
    }
}
    return share;
}

// What suns give a leaf; `within`: where it is in its crown.
fn from_suns(
    leaf: PbrInput, sides: Sides, within: Inside, cells: texture_3d<f32>, between: sampler, view_z: f32,
) -> vec3<f32> {
    var light = vec3<f32>(0.0);
    for (var i = 0u; i < lights.n_directional_lights; i = i + 1u) {
        let sun = &lights.directional_lights[i];
        let l = (*sun).direction_to_light;
        let before = dot(leaf.N, l) > 0.0;
        if (!before && !sides.lets) {
            continue;
        }
        var side = sides.unseen;
        if (before) {
            side = sides.seen;
        }
        let normal = lit_side(leaf, sides, l);
@if(LIGHTMAP)
        let diffuse = ((*sun).flags & DIRECTIONAL_LIGHT_FLAGS_AFFECTS_LIGHTMAPPED_MESH_DIFFUSE_BIT) != 0u;
@if(!LIGHTMAP)
        let diffuse = true;
        let falls = directional_light(i, &side, diffuse);
        var share = 1.0;
        if (sides.shaded) {
            var told = 0.0;
            if (within.width >= 0.0) {
                told = max(blurred(i, view_z), within.alone);
            }
            share = sun_on(i, within, cells, between, told, within.alone,
                leaf.world_position, normal, leaf.V, view_z, leaf.frag_coord.xy);
            // The shade that the crown tells is that of the leaves nearby too.
            let asks = before && told < 1.0
                && ((*sun).flags & DIRECTIONAL_LIGHT_FLAGS_CONTACT_SHADOWS_ENABLED_BIT) != 0u;
            share = mix(touched(leaf, asks, l, share), share, told);
        }
        light = light + falls * share;
    }
    return light;
}

// What lamps give it: points, then spots, then rectangles.
fn from_lamps(leaf: PbrInput, sides: Sides, near: clustered_forward::ClusterableObjectIndexRanges) -> vec3<f32> {
    let p = leaf.world_position;
    var light = vec3<f32>(0.0);
    for (var i = near.first_point_light_index_offset; i < near.first_rect_light_index_offset; i = i + 1u) {
        let id = clustered_forward::get_clusterable_object_id(i);
        let lamp = &clustered_lights.data[id];
        let way = (*lamp).position_radius.xyz - p.xyz;
        let before = dot(leaf.N, way) > 0.0;
        if (!before && !sides.lets) {
            continue;
        }
        var side = sides.unseen;
        if (before) {
            side = sides.seen;
        }
        let normal = lit_side(leaf, sides, way);
@if(LIGHTMAP)
        let diffuse = ((*lamp).flags & POINT_LIGHT_FLAGS_AFFECTS_LIGHTMAPPED_MESH_DIFFUSE_BIT) != 0u;
@if(!LIGHTMAP)
        let diffuse = true;
        let shadowed = sides.shaded && ((*lamp).flags & POINT_LIGHT_FLAGS_SHADOWS_ENABLED_BIT) != 0u;
        var falls = vec3<f32>(0.0);
        var share = 1.0;
        if (i < near.first_spot_light_index_offset) {
            falls = point_light(id, &side, diffuse, true);
            if (shadowed) {
                share = fetch_point_shadow(id, p, normal, leaf.frag_coord.xy);
            }
        } else {
            falls = spot_light(id, &side, diffuse);
            if (shadowed) {
                share = fetch_spot_shadow(id, p, normal, (*lamp).shadow_map_near_z, leaf.frag_coord.xy);
            }
        }
        let asks = before && sides.shaded
            && ((*lamp).flags & POINT_LIGHT_FLAGS_CONTACT_SHADOWS_ENABLED_BIT) != 0u;
        light = light + falls * touched(leaf, asks, normalize(way), share);
    }

    // These may be on both sides, and cast no shadow.
@if(AREA_LIGHT_LUTS) {
    var seen = sides.seen;
    var unseen = sides.unseen;
@if(AVAILABLE_STORAGE_BUFFER_BINDINGS__GE_3)
    let first = near.first_rect_light_index_offset;
@if(AVAILABLE_STORAGE_BUFFER_BINDINGS__GE_3)
    let end = near.first_reflection_probe_index_offset;
@if(!AVAILABLE_STORAGE_BUFFER_BINDINGS__GE_3)
    let first = 0u;
@if(!AVAILABLE_STORAGE_BUFFER_BINDINGS__GE_3)
    let end = lights.n_rect_lights;
    for (var i = first; i < end; i = i + 1u) {
@if(AVAILABLE_STORAGE_BUFFER_BINDINGS__GE_3)
        var lamp = unpack_clustered_rect_light(clustered_forward::get_clusterable_object_id(i));
@if(!AVAILABLE_STORAGE_BUFFER_BINDINGS__GE_3)
        var lamp = lights.rect_lights[i];
        light = light + rect_light(&lamp, &seen, true);
        if (sides.lets) {
            light = light + rect_light(&lamp, &unseen, true);
        }
    }
}
    return light;
}

// What comes from all around: baked light, probes, the sky. As in Bevy, the
// first that tells the diffuse light is the only one to. The far side takes as
// much of it as the near one, unlike Bevy's transmission: irradiance volumes
// too, all of the sky's, a fifth of which Bevy's lobe mirrors, and less where
// the near side is hidden from the sky, for nothing tells how the far one is.
fn from_around(
    leaf: PbrInput, sides: Sides, clusters: clustered_forward::ClusterableObjectIndexRanges,
) -> vec3<f32> {
    let surface = leaf.material;
    let p = leaf.world_position;
    let open = leaf.diffuse_occlusion;
    var seen = sides.seen;
    var unseen = sides.unseen;
    var near = clusters;
    var light = vec3<f32>(0.0);
    var told = false;
@if(LIGHTMAP) {
    light = light + leaf.lightmap_light * seen.diffuse_color;
    told = true;
}
@if(IRRADIANCE_VOLUME) {
    if (!told) {
        light = light + irradiance_volume_light(p.xyz, leaf.N, &near) * seen.diffuse_color * open;
        told = true;
    }
    if (sides.lets) {
        light = light + irradiance_volume_light(p.xyz, -leaf.N, &near) * unseen.diffuse_color * open;
    }
}
@if(ENVIRONMENT_MAP) {
    let map = environment_map_light(&seen, &near, told);
    light = light + map.diffuse * open + map.specular * leaf.specular_occlusion;
}
@if(ENVIRONMENT_MAP && !IRRADIANCE_VOLUME) {
    if (sides.lets) {
        light = light + environment_map_light(&unseen, &near, false).diffuse * open;
    }
}
@if(LIGHTMAP)
    let ambient = (lights.ambient_light_flags & AMBIENT_LIGHT_FLAGS_AFFECTS_LIGHTMAPPED_MESHES_BIT) != 0u;
@if(!LIGHTMAP)
    let ambient = true;
    if (ambient) {
        light = light + ambient_light(
            p, leaf.N, leaf.V, seen.layers[LAYER_BASE].NdotV, seen.diffuse_color,
            seen.F0_dielectric, surface.perceptual_roughness, open);
    }
    if (sides.lets) {
        light = light + ambient_light(p, -leaf.N, -leaf.V, 1.0, unseen.diffuse_color, vec3<f32>(0.0), 1.0, open);
    }
    return light;
}

// A leaf's colour before fog and display. `leaf.N` and `leaf.world_normal`
// are on the side the eye sees (leaf.wesl); `through`: light let through
// over light reflected, by colour; `within`: where the leaf is in its crown.
fn light_leaf(
    leaf: PbrInput, through: vec3<f32>, within: Inside, cells: texture_3d<f32>, between: sampler,
) -> vec4<f32> {
    let view_z = depth(leaf.world_position);
    let near = clustered_forward::unpack_clusterable_object_index_ranges(
        clustered_forward::view_fragment_cluster_index(leaf.frag_coord.xy, view_z, leaf.is_orthographic));
    let sides = sides(leaf, through);
    var light = from_suns(leaf, sides, within, cells, between, view_z);
    light = light + from_lamps(leaf, sides, near);
    light = light + from_around(leaf, sides, near);
    let alpha = leaf.material.base_color.a;
    let glow = leaf.material.emissive;
    return vec4<f32>(view.exposure * light + glow.rgb * (alpha * mix(1.0, view.exposure, glow.a)), alpha);
}
