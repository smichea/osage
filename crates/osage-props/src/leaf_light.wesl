// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// The light of a leaf: what Bevy gives the side the eye sees, and what
// comes through from the other side. For any material that draws the leaves
// of a mesh (leaf.wesl); that of pictures of one is pictures.wesl's.

import bevy_pbr::render::{
    clustered_forward,
    mesh_types::MESH_FLAGS_SHADOW_RECEIVER_BIT,
    mesh_view_bindings::{clustered_lights, lights, view},
    mesh_view_types::{DIRECTIONAL_LIGHT_FLAGS_SHADOWS_ENABLED_BIT, POINT_LIGHT_FLAGS_SHADOWS_ENABLED_BIT},
    pbr_ambient::ambient_light,
    pbr_functions::{apply_pbr_lighting, calculate_diffuse_color, calculate_F0_dielectric},
    pbr_lighting::{
        directional_light, F_AB, LAYER_BASE, LightingInput, perceptualRoughnessToRoughness, point_light, spot_light,
    },
    pbr_types::PbrInput,
    shadows::{fetch_point_shadow, fetch_spot_shadow},
};
import osage_props::leaf_shade::{coarse, depth, Inside, sun_on};

@if(ENVIRONMENT_MAP)
import bevy_pbr::light_probe::environment_map::environment_map_light;

// The lamps, probes and maps near a point.
fn cluster(leaf: PbrInput, view_z: f32) -> clustered_forward::ClusterableObjectIndexRanges {
    return clustered_forward::unpack_clusterable_object_index_ranges(
        clustered_forward::view_fragment_cluster_index(leaf.frag_coord.xy, view_z, leaf.is_orthographic));
}

// Whether a lamp is near.
fn lamp_near(leaf: PbrInput, view_z: f32) -> bool {
    let near = cluster(leaf, view_z);
    return near.first_point_light_index_offset < near.first_rect_light_index_offset;
}

// Whether a sun is on the side that the eye sees.
fn sun_before(leaf: PbrInput) -> bool {
    for (var i = 0u; i < lights.n_directional_lights; i = i + 1u) {
        if (dot(leaf.N, lights.directional_lights[i].direction_to_light) > 0.0) {
            return true;
        }
    }
    return false;
}

// The side of the leaf that the eye sees, for one light at a time, as Bevy's
// `apply_pbr_lighting` has it.
fn side_seen(leaf: PbrInput) -> LightingInput {
    let surface = leaf.material;
    let facing = max(dot(leaf.N, leaf.V), 0.0001);
    var near: LightingInput;
    near.layers[LAYER_BASE].NdotV = facing;
    near.layers[LAYER_BASE].N = leaf.N;
    near.layers[LAYER_BASE].R = reflect(-leaf.V, leaf.N);
    near.layers[LAYER_BASE].perceptual_roughness = surface.perceptual_roughness;
    near.layers[LAYER_BASE].roughness = perceptualRoughnessToRoughness(surface.perceptual_roughness);
    near.P = leaf.world_position.xyz;
    near.V = leaf.V;
    near.diffuse_color = calculate_diffuse_color(
        surface.base_color.rgb, surface.metallic, surface.specular_transmission, surface.diffuse_transmission);
    near.metallic = surface.metallic;
    near.F0_dielectric = calculate_F0_dielectric(surface.reflectance);
    near.F0_metallic = surface.base_color.rgb;
    near.F_ab = F_AB(surface.perceptual_roughness, facing);
    return near;
}

// The far side of the leaf, whose light is seen through it: a second
// Lambertian lobe turned away from the eye, as in glTF's
// KHR_materials_diffuse_transmission.
fn side_unseen(leaf: PbrInput, through: vec3<f32>) -> LightingInput {
    var far: LightingInput;
    far.layers[LAYER_BASE].NdotV = 1.0;
    far.layers[LAYER_BASE].N = -leaf.N;
    far.layers[LAYER_BASE].R = -leaf.N;
    far.layers[LAYER_BASE].perceptual_roughness = 1.0;
    far.layers[LAYER_BASE].roughness = 1.0;
    far.P = leaf.world_position.xyz;
    far.V = -leaf.V;
    // No more than what the leaf does not reflect.
    let base = leaf.material.base_color.rgb;
    far.diffuse_color = min(base * through, max(vec3<f32>(1.0) - base, vec3<f32>(0.0)));
    far.metallic = 0.0;
    far.F0_dielectric = vec3<f32>(0.0);
    far.F0_metallic = vec3<f32>(0.0);
    far.F_ab = vec2<f32>(0.1);
    return far;
}

// What the suns add to what Bevy gives, which knows neither the far side of a
// leaf nor the shade of its crown. `given`: whether Bevy gave the side that
// the eye sees all the light of each sun, or none; `told`: whether the crown
// tells its own shade here, without which Bevy's is right.
fn from_suns(
    leaf: PbrInput, unseen: LightingInput, lets: bool, told: bool, given: bool, within: Inside, view_z: f32,
) -> vec3<f32> {
    var light = vec3<f32>(0.0);
    for (var i = 0u; i < lights.n_directional_lights; i = i + 1u) {
        let before = dot(leaf.N, lights.directional_lights[i].direction_to_light) > 0.0;
        if (!select(lets, told, before)) {
            continue;
        }
        // Each side looks for shadows from where it is: a leaf does not stand
        // in its own light.
        var side = unseen;
        var normal = -leaf.world_normal;
        if (before) {
            side = side_seen(leaf);
            normal = leaf.world_normal;
        }
        var share = 1.0;
        if ((leaf.flags & MESH_FLAGS_SHADOW_RECEIVER_BIT) != 0u) {
            share = leaf.directional_shadow_factor
                * sun_on(i, within, leaf.world_position, normal, leaf.V, view_z, leaf.frag_coord.xy);
        }
        let shadowed = (lights.directional_lights[i].flags & DIRECTIONAL_LIGHT_FLAGS_SHADOWS_ENABLED_BIT) != 0u;
        if (before && (given || !shadowed)) {
            share = share - 1.0;
        }
        light = light + directional_light(i, &side, true) * share;
    }
    return light;
}

// What lamps, the sky and probes give the far side.
fn from_others(leaf: PbrInput, unseen: LightingInput, view_z: f32) -> vec3<f32> {
    var far = unseen;
    var light = vec3<f32>(0.0);
    // Lamps, then spots.
    let shaded = (leaf.flags & MESH_FLAGS_SHADOW_RECEIVER_BIT) != 0u;
    var near = cluster(leaf, view_z);
    for (var i = near.first_point_light_index_offset; i < near.first_rect_light_index_offset; i = i + 1u) {
        let id = clustered_forward::get_clusterable_object_id(i);
        let lamp = &clustered_lights.data[id];
        if (dot(leaf.N, (*lamp).position_radius.xyz - far.P) >= 0.0) {
            continue;
        }
        let shadowed = shaded && ((*lamp).flags & POINT_LIGHT_FLAGS_SHADOWS_ENABLED_BIT) != 0u;
        var shadow = 1.0;
        if (i < near.first_spot_light_index_offset) {
            if (shadowed) {
                shadow = fetch_point_shadow(id, leaf.world_position, -leaf.world_normal, leaf.frag_coord.xy);
            }
            light = light + point_light(id, &far, true, true) * shadow;
        } else {
            if (shadowed) {
                shadow = fetch_spot_shadow(
                    id, leaf.world_position, -leaf.world_normal, (*lamp).shadow_map_near_z, leaf.frag_coord.xy);
            }
            light = light + spot_light(id, &far, true) * shadow;
        }
    }

    light = light + ambient_light(
        leaf.world_position, -leaf.N, -leaf.V, 1.0, far.diffuse_color, vec3<f32>(0.0), 1.0, leaf.diffuse_occlusion);

@if(ENVIRONMENT_MAP) {
    light = light + environment_map_light(&far, &near, false).diffuse * leaf.diffuse_occlusion;
}

    return light;
}

// A leaf's colour before fog and display. `leaf.N` and `leaf.world_normal`
// are on the side the eye sees (leaf.wesl); `through`: light let through
// over light reflected, by colour; `within`: where the leaf is in its crown,
// if that tells its shade here (`coarse`).
fn light_leaf(leaf: PbrInput, through: vec3<f32>, within: Inside) -> vec4<f32> {
    let view_z = depth(leaf.world_position);
    let told = within.width >= 0.0 && (leaf.flags & MESH_FLAGS_SHADOW_RECEIVER_BIT) != 0u && coarse(view_z);
    // Where the crown tells its own shade, Bevy looks up lamps' shadows only.
    // Nor does it need that of a sun behind the leaf, which gives nothing to
    // the side the eye sees: it is looked up once, for the light let through.
    let lamps = lamp_near(leaf, view_z);
    var near = leaf;
    if (!lamps && (told || !sun_before(leaf))) {
        near.flags = near.flags & ~MESH_FLAGS_SHADOW_RECEIVER_BIT;
    }
    if (told) {
        near.directional_shadow_factor = 0.0;
    }
    let lit = apply_pbr_lighting(near);

    // Twigs let nothing through.
    let lets = any(through > vec3<f32>(0.0));
    let unseen = side_unseen(leaf, through);
    var light = from_suns(leaf, unseen, lets, told, !lamps, within, view_z);
    if (lets) {
        light = light + from_others(leaf, unseen, view_z);
    }
    return vec4<f32>(max(lit.rgb + view.exposure * light, vec3<f32>(0.0)), lit.a);
}
