// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import bevy_ui_render::ui_vertex_output::UiVertexOutput;

@group(1) @binding(0) var picture: texture_2d<f32>;
@group(1) @binding(1) var linear_sampler: sampler;

// Monotonised central slope. Reserve contrast for the perpendicular
// direction before integration. This bound depends only on the source
// cell and the transverse footprint, so its slope stays fixed through
// the whole cell. See research/26-spatial-reconstruction.md.
fn slope(a: vec4f, b: vec4f, reserve: vec4f) -> vec4f {
    let zero = vec4f(0.0);
    let k = max(min(a, b), zero) - min(max(a, b), zero);
    let cap = k + max(k - reserve, zero);
    return clamp(0.5 * (a + b), -cap, cap);
}

@fragment
fn fragment(in: UiVertexOutput) -> @location(0) vec4f {
    let extent = textureDimensions(picture, 0);
    let size = vec2f(extent);
    let width = size / in.size;
    if (any(width > vec2f(1.0)) || all(width == vec2f(1.0))) {
        return textureSampleLevel(picture, linear_sampler, in.uv, 0.0);
    }

    // Two equal boxes shifted to either side of the centre still cover
    // at most two source cells. Average their masses and first moments.
    let p = in.uv * size - 0.5;
    let base = floor(p);
    let t = p - base;
    let shift = 0.375 * min(width, 1.0 - width);
    let minus = saturate(0.5 + (t - 0.5 - shift) / width);
    let plus = saturate(0.5 + (t - 0.5 + shift) / width);
    let w = 0.5 * (minus + plus);
    let trim = 0.5 * shift * (plus - minus)
             + 0.25 * width * (minus * (1.0 - minus) + plus * (1.0 - plus));
    let lo = (1.0 - w) * t - trim;
    let hi = w * (1.0 - t) - trim;
    let reach = 2.0 * max(lo, hi);

    let last = vec2i(extent) - 1;
    let a = clamp(vec2i(base), vec2i(0), last);
    let b = clamp(vec2i(base) + 1, vec2i(0), last);
    let tl = textureLoad(picture, a, 0);
    let tr = textureLoad(picture, vec2i(b.x, a.y), 0);
    let bl = textureLoad(picture, vec2i(a.x, b.y), 0);
    let br = textureLoad(picture, b, 0);

    // Interpolate perpendicular to the derivative with the same overlap
    // fractions, including at the four outer taps.
    let left = mix(tl, bl, w.y);
    let right = mix(tr, br, w.y);
    let top = mix(tl, tr, w.x);
    let bottom = mix(bl, br, w.x);
    let inner = base + 0.5 + w;
    let west = textureSampleLevel(picture, linear_sampler, vec2f(base.x - 0.5, inner.y) / size, 0.0);
    let east = textureSampleLevel(picture, linear_sampler, vec2f(base.x + 2.5, inner.y) / size, 0.0);
    let north = textureSampleLevel(picture, linear_sampler, vec2f(inner.x, base.y - 0.5) / size, 0.0);
    let south = textureSampleLevel(picture, linear_sampler, vec2f(inner.x, base.y + 2.5) / size, 0.0);

    let dx = right - left;
    let dy = bottom - top;
    let horizontal = lo.x * slope(left - west, dx, reach.y * abs(tl - bl))
                   - hi.x * slope(dx, east - right, reach.y * abs(tr - br));
    let vertical = lo.y * slope(top - north, dy, reach.x * abs(tl - tr))
                 - hi.y * slope(dy, south - bottom, reach.x * abs(bl - br));
    return mix(top, bottom, w.y) + horizontal + vertical;
}
