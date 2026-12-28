---
type: Technique
title: Post-processing and anti-aliasing
description: HDR, exposure, the world's look, anti-aliasing and bloom, chosen per tier so that the lower tiers need no depth prepass.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/post.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
tiers: [T1, T2, T3, T4]
status: draft
tags: [rendering, anti-aliasing, tonemapping, bloom]
sources:
  - id: fxaa
    resource: "Timothy Lottes, FXAA, NVIDIA white paper, 2009"
    title: Fast Approximate Anti-Aliasing
  - id: bevy
    resource: https://docs.rs/bevy/0.20.1/bevy/
    title: Bevy 0.20 documentation
generated: { by: "OpenAI/Codex", at: "2026-12-26T22:31:51Z" }
---

# What it does

Turns the rendered light into the final picture: exposure, tonemapping and colour, smoothing of jagged edges, glow around very bright things.

# How

Every tier renders in high dynamic range with the exposure of a camera in full sun (EV100 15), because the sun has its physical brightness ([sky and sun](/techniques/sky-and-sun.md)). On top:

- **The look is the world's.** A world provides a `Look`: its tonemapper, a saturation factor and an exposure offset in stops. The technique applies it; it does not choose it.
- **Anti-aliasing by tier.** T1 and T2 use FXAA[^fxaa], a single pass over the final image that needs nothing else. From T3, temporal anti-aliasing blends each frame with the previous ones; it needs a depth and motion prepass.
- **Bloom** from T2; **motion blur** from T3, with the exposure of a camera at speed (1/120 s) whatever the frame rate: the shutter angle is that exposure over the frame's time, at most half a frame. A fixed half-frame shutter blurred eight times as much at 8 frames a second as at 60.

The passes themselves are Bevy's[^bevy]; this technique chooses which run at each tier, and with what settings.

The [frame pacing plugin](frame-pacing.md) can return a saved
blur in Last, after the usual exposure update. On insertion or
replacement of motion blur on a marked camera, set the shutter
from the current positive frame duration if the clock exists.
With a steady duration avoid rewriting an unchanged angle.
The `pace::tests::cameras` tests exercise a cut at 45 Hz and a
return at 60 Hz. The first restored frame uses 0.5 of the frame
instead of the saved 0.375.

After Bevy updates cameras, remember the normalised target, physical
extent and viewport rectangle of each active marked temporal view.
Request a reset on first use, reactivation or a change to that tuple.
This prevents a stale buffer from reappearing on a rapid return to
a previous size. A change to bloom alone preserves the history.
The application can still request a reset for a cut. Only Bevy clears
the flag. The [resolution plugin](resolution-and-upscaling.md) checks
the loaded image size before Bevy computes the view.

# Settings per tier

| Tier | Anti-aliasing | Bloom | Motion blur | Lens (the world's choice) |
|---|---|---|---|---|
| T1 | FXAA | no | no | no |
| T2 | FXAA | yes | no | no |
| T3, T4 | temporal | yes | yes | vignette and colour fringes, if the world's look asks |

A world's look also names a lens: how much it darkens the corners (`vignette`) and splits colours towards the edges (`fringe`, chromatic aberration). Both are off unless asked; the kart world asks for a little of each, and for ACES tonemapping a third of a stop brighter, which gave its photographed circuit the contrast AgX greyed out (2026-11-11).

# Cost

On an Intel Iris Xe at 1080p (2026-11-10), temporal anti-aliasing with bloom cost about 1 ms, plus its prepass. FXAA with bloom was not measured apart; the whole T2 set is measured by the bench.

# Limits

FXAA softens fine detail. The prepass that temporal anti-aliasing needs triggers the speckle defect described in [ambient occlusion](/techniques/ambient-occlusion.md) on integrated Intel graphics, which is one more reason T2 does without.

In the D-1251 spatial comparison
with AgX, FXAA High/High reduced luminance change error by 34%
on a moving crown and 43% on thin lines compared with no filter.
It retained 72–85% of the reference railing contrast. SMAA Ultra
improved line motion error by another 33% and increased crown
error by 25% relative to FXAA. Keep both subjects when testing
a replacement. These figures exclude bloom and upscaling.

# Oracle

Run `cargo test -p osage-render resolution::tests`. In D-1252 a
full-frame SwiftShader chart matched all 56 reference captures and
all 168 expected reset flags. The pixel comparison covers a single
view. It leaves motion, disocclusion and split-view rendering open.
[The render bench](/oracles/render-bench.md) at T2 exercises FXAA.

# Reuse

Two ideas: a physical exposure shared by all tiers, so that content is authored once; and the look as data owned by the world, not by the engine.

[^fxaa]: FXAA
[^bevy]: Bevy 0.20 documentation
