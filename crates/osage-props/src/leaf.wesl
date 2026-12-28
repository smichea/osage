// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// D-1250. A two-sided sheet uses Bevy's own forward lights, shadow maps,
// ambient and probes. The standard vertex shader and prepass keep the
// same geometry and motion as an ordinary masked or opaque material.
import bevy_pbr::{
    decal::clustered::apply_decals,
    render::{
        forward_io::{VertexOutput, FragmentOutput},
        pbr_fragment::pbr_input_from_standard_material,
        pbr_functions::{alpha_discard, apply_pbr_lighting, main_pass_post_lighting_processing,
                        winding_corrected_front_facing},
        pbr_types::STANDARD_MATERIAL_FLAGS_UNLIT_BIT,
    },
};

@if(VISIBILITY_RANGE_DITHER)
import bevy_pbr::render::pbr_functions::visibility_range_dither;

@fragment
fn fragment(in: VertexOutput, @builtin(front_facing) front: bool) -> FragmentOutput {
@if(VISIBILITY_RANGE_DITHER)
    visibility_range_dither(in.position, in.visibility_range_dither);

    var leaf = pbr_input_from_standard_material(in, front);
    leaf.material.base_color = alpha_discard(
        leaf.material.flags, leaf.material.alpha_cutoff, leaf.material.base_color);
    apply_decals(&leaf);

    var out: FragmentOutput;
    out.color = leaf.material.base_color;
    if (leaf.material.flags & STANDARD_MATERIAL_FLAGS_UNLIT_BIT) == 0u {
        // Anchor both shadow lookups on the appropriate side of the sheet.
        // On mapped back faces Bevy orients N, leaving the geometric normal
        // in the original tangent frame. Derive its sign from the winding.
        let side = winding_corrected_front_facing(leaf.flags, front);
        leaf.world_normal = select(-in.world_normal, in.world_normal, side);

        // Allocate only the room left by the brightest diffuse channel.
        // With base b and fraction f, Bevy reflects b and transmits b*f/(1-f).
        let b = leaf.material.base_color.rgb;
        let headroom = saturate(1.0 - max(b.r, max(b.g, b.b)));
        let f = min(leaf.material.diffuse_transmission, headroom);
        leaf.material.diffuse_transmission = f;
        leaf.material.base_color = vec4(b / (1.0 - f), leaf.material.base_color.a);
        out.color = apply_pbr_lighting(leaf);
    }
    out.color = main_pass_post_lighting_processing(leaf, out.color);
    return out;
}
