<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Pinewood through a native Blood rasterizer

This [rendering control](../../../research/21-blood.md) asks whether Osage
can consume a visible snapshot without running the world or building
Bevy meshes every frame. The reusable part is the camera-space triangle
path in [pixels.blood](pixels.blood). The bend is a fixture.

## Boundaries

* Offline Rust exports read the existing Pinewood track and the assembled
  Kart model. [track.rs](track.rs) uses the game's road samples including
  crest subdivisions. [kart.rs](kart.rs) flattens the model at rest with
  a red livery, number 7 and a yellow helmet. Transparent decals are omitted.
  Only use trusted finite local exports. These files have no schema negotiation.
* [scene.blood](scene.blood) drives the camera, poses three instances
  at fixed offsets, colours and shades their vertices and draws the scene.
  [road.blood](road.blood) builds ribbons from the centre samples and
  [woods.blood](woods.blood) supplies simplified pine silhouettes and sky.
  The lights, road grain and contact darkening are illustrative. No live
  simulation, network, input, wheel animation, generator history, hologram
  streaming, or native material equivalence is claimed.
* Python owns the buffers, checks the ABI and writes the resulting RGB24
  bytes unchanged. The native Blood library computes every pixel on CPU.
  It performs no I/O. There is no Bevy call, GPU or Bloodshot executable
  in this per-frame path. FFmpeg resizes and encodes the silent preview.

## Reproduce locally

Prepare the [isolated compiler](../README.md#prepare-the-offline-launcher)
and compatible release libraries in the local target directory. The
exporters use the existing Bevy 3D, libm and osage-kart-model libraries.
Supply OSAGE_BEVY_RLIB, OSAGE_KART_RLIB or OSAGE_LIBM_RLIB if paths differ.
Rebuild stale model libraries before comparing changes to the asset.
All commands run from the repository root in Bash.

```sh
set -eo pipefail
export OSAGE_BEVY_RLIB="$PWD/target/release/deps/libbevy-6b8a7f1f7cb5c6f7.rlib"
dir=tools/blood-pilot/frame
out=bench/out/blood-pilot
bash "$dir/build.sh"
python3 "$dir/render.py" --start 66 --width 1920 --height 1080 |
  magick -size 1920x1080 -depth 8 rgb:- "$out/Pinewood-Blood.png"
python3 "$dir/render.py" --start 66 --end 77 --frames 96 --width 1920 --height 1080 |
  ffmpeg -hide_banner -loglevel error -f rawvideo -pix_fmt rgb24 -s 1920x1080 -framerate 24 -i - \
    -an -vf scale=1280:720:flags=lanczos -threads 3 -c:v libx264 -preset fast -crf 15 \
    -pix_fmt yuv420p -movflags +faststart "$out/Pinewood-Blood.mp4"
```

The phase is a fractional sample index on a flat stretch of Pinewood.
Only 66 through 77 are accepted. Sample distances vary. Interpolation
suggests motion and does not reproduce a recorded driving speed.
The renderer rejects a short destination and an invalid phase. Two Blood
tests check near clipping and opaque occlusion in both drawing orders.
The host checks that the first image repeats exactly after an untimed draw.

## Local observations, 28 December 2026

Linux x86-64, Intel Core i5-1335U, Blood 0.0.25 release. The following
SHA-256 digests are observations for this build, before any PNG or video
encoding. Recheck the fixture when a library, compiler or source changes.

| Input or output | Layout | SHA-256 |
|---|---|---|
| track.bin | 238 rows of little-endian f32 (x, height, z, half width) | `ed88199374ca8bf40ad897341f934e1ecb627a29ebeffe4dd4fe776b5549f6b2` |
| kart.bin | 100,736 triangles, three sets of 9 little-endian f32 (position, normal, sRGB) | `8775b6ba6cd761a49aabe2a2d651fd1ecbd94aea2a7273509b525cd185613af4` |
| First RGB24, station 66 | 1920 × 1080, 6,220,800 bytes | `3442ed17f7dafbf05fd1c5e3c34ee24df7316dc3258ddf0ea87cd3396dacc94e` |

The clip took a median 931.60 ms per frame and a maximum 1,485.15 ms over
96 timed calls. Each interval includes a Python call and trap check.
Export, output writes and encoding fall outside it. Concurrent work and
encoding can affect the timings. The 24 Hz playback rate belongs to the
encoded 1280 × 720 video. This control is too slow for interactive use.
