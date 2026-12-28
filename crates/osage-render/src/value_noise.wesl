// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Two-dimensional value noise for procedural materials (D-1276).
const HASH_SCALE: vec2<f32> = vec2<f32>(0.1031, 0.1030);

fn hash(p: vec2<f32>) -> f32 {
    let q = fract(p * HASH_SCALE);
    let r = q + dot(q, q.yx + 33.33);
    return fract((r.x + r.y) * r.x);
}

// Value noise in 0..1, smooth between lattice points.
fn noise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);

    // Hash the four corners together. Each axis has only two distinct
    // coordinates. Prepare each once, then pair them in row order.
    let q = fract(vec4<f32>(i, i + 1.0) * HASH_SCALE.xyxy);
    let shifted = q + 33.33;
    let x = q.xzxz;
    let y = q.yyww;
    let offset = x * shifted.yyww + y * shifted.xzxz;
    let rx = x + offset;
    let ry = y + offset;
    let h = fract((rx + ry) * rx);
    return mix(mix(h.x, h.y, u.x), mix(h.z, h.w, u.x), u.y);
}
