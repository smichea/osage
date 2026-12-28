// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Finite contact test for an explicitly enrolled receiver (D-1247).
// Bevy's directional factor is shared by all shadow-mapped suns.
import bevy_pbr::render::{
    mesh_view_bindings::{view, lights, globals, contact_shadows_settings, depth_prepass_texture},
    mesh_view_types::{DIRECTIONAL_LIGHT_FLAGS_SHADOWS_ENABLED_BIT,
                     DIRECTIONAL_LIGHT_FLAGS_CONTACT_SHADOWS_ENABLED_BIT},
    mesh_types::MESH_FLAGS_SHADOW_RECEIVER_BIT,
    pbr_types::PbrInput,
    utils::interleaved_gradient_noise,
    view_transformations::{direction_world_to_view, position_view_to_clip, position_ndc_to_view,
        ndc_to_uv, uv_to_ndc, perspective_camera_near},
};
import bevy_pbr::ssr::raymarch::depth_sample_linear;

fn solar_visibility(surface: PbrInput) -> f32 {
    if lights.n_directional_lights != 1u || (surface.flags & MESH_FLAGS_SHADOW_RECEIVER_BIT) == 0u {
        return 1.0;
    }
    let sun = &lights.directional_lights[0];
    let flags = (*sun).flags;
    let light = (*sun).direction_to_light;
    let settings = contact_shadows_settings;
    if (flags & DIRECTIONAL_LIGHT_FLAGS_SHADOWS_ENABLED_BIT) == 0u ||
       (flags & DIRECTIONAL_LIGHT_FLAGS_CONTACT_SHADOWS_ENABLED_BIT) != 0u ||
       dot(surface.world_normal, light) <= 0.0 ||
       settings.linear_steps == 0u || settings.length <= 0.0 || settings.thickness <= 0.0 {
        return 1.0;
    }

    // Work in view space, including at a displaced viewport origin.
    let origin = view.main_pass_viewport.xy;
    let size = view.main_pass_viewport.zw;
    let start = surface.frag_coord.xyz;
    let eye = position_ndc_to_view(vec3(uv_to_ndc((start.xy - origin) / size), start.z));
    let direction = direction_world_to_view(light);
    let end = position_view_to_clip(eye + direction * settings.length);
    let near = perspective_camera_near();
    if end.w <= near {
        return 1.0;
    }
    let ndc = end.xyz / end.w;
    let span = vec3(origin + size * ndc_to_uv(ndc.xy), ndc.z) - start;
    let pixels = length(span.xy);
    if pixels < 1.0 {
        return 1.0;
    }
    let count = min(min(settings.linear_steps, 16u), u32(pixels));
    let dims = vec2<f32>(textureDimensions(depth_prepass_texture));
    let normal = direction_world_to_view(surface.world_normal);
    let pitch = 2.0 / (size.y * view.clip_from_view[1][1]);

    // Keep the first sample away from the receiver. Stop at the
    // edge instead of squeezing all samples into the visible span.
    let jitter = interleaved_gradient_noise(start.xy, globals.frame_count);
    for (var i = 0u; i < count; i++) {
        let p = start + span * (max(0.25, f32(i) + jitter) / f32(count));
        if any(p.xy < origin + 0.5) || any(p.xy > origin + size - 0.5) {
            break;
        }
        let texel = floor(p.xy);
        let point = textureLoad(depth_prepass_texture, vec2<i32>(texel), 0);
        if point <= p.z {
            continue;
        }
        let filtered = depth_sample_linear(p.xy / dims, dims);
        if min(point, filtered) <= p.z * 1.000002 {
            continue;
        }
        let gap = near * (1.0 / p.z - 1.0 / max(point, filtered));
        if gap >= settings.thickness {
            continue;
        }

        // Test a visible surface at its own pixel centre. Interpolated
        // depth between foreground and background may represent neither.
        let uv = (texel + 0.5 - origin) / size;
        let sample_pos = position_ndc_to_view(vec3(uv_to_ndc(uv), point));
        let offset = sample_pos - eye;
        let along = dot(offset, direction);
        let lateral = offset - direction * along;
        let radius = clamp(3.0 * pitch * -sample_pos.z, 0.6 * settings.thickness, settings.thickness);
        if dot(offset, normal) > 0.0001 && along > 0.0 && along <= settings.length &&
           dot(lateral, lateral) <= radius * radius {
            return saturate(2.0 * gap / settings.thickness - 1.0);
        }
        // A later step can see the same surface from behind and
        // misinterpret the far side of the thickness window as a hit.
        return 1.0;
    }
    return 1.0;
}
