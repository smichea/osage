---
type: Algorithm
title: Portable sound recipes
description: Prepare a bounded take from synthesis layers and sample data, then play it on a spatial emitter with live note, level and speed control.
resource: https://github.com/smichea/osage/blob/main/crates/osage-sound/src/recipe.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [sound, synthesis, sampling]
sources:
  - id: zzfx
    resource: https://github.com/KilledByAPixel/ZzFX
    title: ZzFX
  - id: contact
    resource: https://github.com/smichea/osage/blob/main/crates/osage-sound-voices/src/contact.rs
    title: Contact voices
generated: { by: "OpenAI/Codex", at: "2027-01-02T03:35:00Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A world needs a reusable sound for an event that can occur independently
of physics. It may be a pitched note, a short signal or a persistent hum.

# Idea

Keep the editable source in one JSON document[^zzfx]. Prepare the mono pressure
signal once. Run only interpolation, gain, release and note allocation
during playback, before the [spatial engine](../modules/osage-sound.md).

# Method

A museeka/1 take mixes up to four layers. An impulse drives damped
second-order resonators with integer frequency ratios for a string or
inharmonic ones for a bar[^contact]. For mode i, loss per sample is
exp(−3(1 + 0.52i)/(48000 decay)). A decay of zero sustains the mode.
The other sources are a sine, a triangle, a low-passed seeded noise and
a mono recording. Apply an attack per layer, sum, filter, feed back an
echo at 180 ms and soft-limit. A loop blends its extra 20 ms into its
start. Other takes fade out for 10 ms.

Attach a take by full path. Each note reads at speed times
2^((key − 60 + variation)/12) with linear interpolation. Pick among
five offsets using a nonzero cyclic step. Smooth speed and amplitude.
Release one key or all keys. The two renderers of a split field receive
the same commands. A voice keeps time outside the audible region.

# Invariants

Validate before rendering. Reject unknown versions, invalid ranges,
overlong layers and malformed PCM. Bound output to ±1. Play nothing
until triggered. Drop finished notes without allocating on the block path.

# Cost

At most five seconds of 48 kHz float32 mono per prepared recipe
(960,000 bytes shared between clones), twelve simultaneous notes per
emitter and 128 samples per block. Preparation scales with layer count,
duration and the number of modes. Prepare the recipe before playback.

# Failure modes

Speed changes pitch and duration together. Large upward transpositions
can alias. Level zero keeps a loop running. Stop releases it. A file
with embedded samples can be much larger than a procedural recipe.

# Alternatives

Use [recorded voices](recorded-voices.md) for speed-dependent multisampling
or [contact voices](contact-voices.md) for a pair of colliding materials.

# Oracle

Run cargo test -p osage-sound recipe and the release example named recipe
with an exported JSON file. The [measurements](https://github.com/smichea/osage/blob/main/research/sound-recipes.md)
cover an emitter to the listener's left, with a silent reference.

# Reuse

In a fresh scene provide a positional tone emitter with level zero, then
bind a prepared recipe on that path. See the [browser interface](../modules/osage-sound-web.md).

[^zzfx]: ZzFX shows how to keep browser sound effects as compact parameters.
[^contact]: Osage's contact voice supplies the inharmonic bar mode ratios.
