---
type: Attested Computation
title: Replay a four-legged machine from contact to crawl
description: Record seed 48 on the public road clock and draw the solved transforms in the visit browser.
status: draft
tags: [oracle, physics, replay]
runtime: shell
parameters: []
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_impact/quadruped.rs
  receipt: [exit_status, output]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/record-quadruped.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T04:37:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use a fresh output directory and an installed visit manifest
for the local browser harness. The composition uses the visit
car model, a flat road and a mechanical shell built in Three.js.
No district geometry or downloaded models are needed for the shot.

```sh
out=$(mktemp -d)
OSAGE_QUADRUPED_VIEW="$out/side.json" cargo test --offline -p osage-world-paris --features road-animation --test road_impact quadruped::record_deployment -- --ignored --nocapture
node worlds/ville-paris/visit/route/record-quadruped.mjs "$MANIFEST" "$out/side.json" "$out/frames"
ffmpeg -framerate 30 -i "$out/frames/%04d.jpg" -c:v libx264 -crf 17 -pix_fmt yuv420p -movflags +faststart "$out/crawl.mp4"
```

The [side trial](quadruped-side.md#rolling-continuation) runs
the positive X approach at 4 m/s, starting 100 mm above the
road. Export the chassis and nine world transforms at 60 Hz
with a consecutive tick check. Keep one copy of each transition.
Drive each mesh from its part transform. Check the part centres
against the camera frustum. Render even samples in SwiftShader
at 960 by 540 without slowing down the motion.

In the D-448 recording the first rise sample is at index 222,
the first walking sample at 372, and the final standing pose
at 963. The movie contains 482 frames. It skips odd ticks,
including the final tick of the standing transfer. Inspect
the impact, flank roll, foot order and joins. The shell is
illustrative. Collision and pressure checks use the underlying
capsules. Visible overlaps and toe material travel are outside
the numerical acceptance test.
