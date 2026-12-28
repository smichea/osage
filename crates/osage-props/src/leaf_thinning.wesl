// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// A crown thinned little by little as it draws away (lod.rs: Crown,
// Thinning): where a vertex of a piece of it stands. The picture and the
// shadows call it alike, with the distance from the eye in both — in a
// shadow map, from the camera that Bevy takes for it (`ShadowLodOrigin`):
// with a second camera, for an interface, that must be said.

import bevy_pbr::render::mesh_view_bindings::view;
import osage_props::leaf_shade::Crown;

struct Thinning {
    // x: how far from the eye the first piece is gone (it began to shrink at
    // √(1 − z) of that); y: the least share of their area left at any
    // distance; z: the last part of its share a piece shrinks over; w: how
    // much the mesh's pieces are grown already.
    law: vec4<f32>,
    // The box the pieces' centres are told in; low.w: the power of the area
    // lost that the pieces left grow by.
    low: vec4<f32>,
    size: vec4<f32>,
}

// As in leaf.rs, `LeafShading`.
struct Shading {
    // rgb: light let through over light reflected, by colour (leaf.rs: Leaf).
    through: vec4<f32>,
    thinning: Thinning,
    // What the crown hides of the sun from its own leaves (leaf_shade.wesl).
    crown: Crown,
}
@group(constants::MATERIAL_BIND_GROUP) @binding(100) var<uniform> shading: Shading;

// `piece`: its centre in the box, and its rank; 1 stays.
// `origin`: where the model stands, by which its levels change too.
// `gone`: how far what comes after the meshes has taken over, from 0 to 1
// (passing.wesl). The pieces left go then one by one, by the same ranks and
// without the others growing; those that stay go last.
fn thinned(position: vec3<f32>, piece: vec4<f32>, origin: vec3<f32>, gone: f32) -> vec3<f32> {
    let thinning = shading.thinning;
    let last = clamp((1.0 - gone) / thinning.law.z, 0.0, 1.0);
    var grown = sqrt(last);
    if (piece.w < 1.0) {
        let away = thinning.law.x / max(distance(view.lod_view_world_position.xyz, origin), 1e-3);
        let share = max(away * away, thinning.law.y);
        let fade = share * thinning.law.z;
        // The area left on average, before the pieces grow to make up for it.
        let whole = min(share - fade, 1.0);
        let some = min(share, 1.0);
        // `(share − whole)² − (share − some)²` as a product: nothing, exactly,
        // while no piece shrinks, even on a card that rounds one square only.
        let mean = whole + (some - whole) * (2.0 * share - whole - some) / (2.0 * fade);
        // On the way out as much of the area left goes at each step, whether
        // some had gone before or none.
        var kept = min(share, 1.0 / (1.0 - thinning.law.z));
        if (gone > 0.0) {
            kept = share_for(mean * (1.0 - gone));
        }
        let left = clamp((kept - piece.w) / max(kept * thinning.law.z, 1e-6), 0.0, last);
        grown = sqrt(left) * pow(mean, -0.5 * thinning.low.w) / thinning.law.w;
    }
    let centre = centre(piece);
    // Close by, where nothing has changed yet, to the last bit.
    return select(centre + (position - centre) * grown, position, grown == 1.0);
}

// The share at which a piece has this much of its area left on average: `mean`
// above, the other way round.
fn share_for(mean: f32) -> f32 {
    let fade = shading.thinning.law.z;
    if (mean <= 1.0 - 0.5 * fade) {
        return mean / (1.0 - 0.5 * fade);
    }
    let half = 1.0 - fade * mean;
    return (half - sqrt(fade * max(1.0 - mean, 0.0) * (half + 1.0 - fade))) / ((1.0 - fade) * (1.0 - fade));
}

// Where the vertex stood before its piece grew. It is lit there: a leaf that
// stands for others besides sends as much light as they did, though it sticks
// out of the shade that it was in.
fn ungrown(position: vec3<f32>, piece: vec4<f32>) -> vec3<f32> {
    let centre = centre(piece);
    let grown = shading.thinning.law.w;
    return select(position, centre + (position - centre) / grown, piece.w < 1.0 && grown != 1.0);
}

fn centre(piece: vec4<f32>) -> vec3<f32> {
    return shading.thinning.low.xyz + piece.xyz * shading.thinning.size.xyz;
}
