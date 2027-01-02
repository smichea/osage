---
type: Module
title: osage-hologram-stream
description: Holograms sent by a server as a viewer needs them — the grid of views cut into blocks, each a short AV1 video along the viewing angle; a packer, a decoder in Rust, and a small HTTP server and client.
resource: https://github.com/smichea/osage/tree/main/crates/osage-hologram-stream
licence: MIT OR Apache-2.0
status: draft
tags: [streaming, holograms, compression, av1]
generated: { by: "OpenAI/Codex", at: "2027-01-02T12:32:50Z" }
---

# Purpose

Send a hologram's views from the server that keeps them to the client that draws them, only those the viewer needs, compressed as a video along the viewing angle (D-134, research [09](https://github.com/smichea/osage/blob/main/research/09-holographic-textures.md)).

# Concepts

- **Series:** the pictures of a hologram — colour as seen (`view`), colour without light (`albedo`) and normals for a hologram lit where drawn, depth, and the outline (`mask`).
- **Block:** a few rows and columns of the grid of views (3 × 4 unless told), one short AV1 video per series that starts with a whole picture and decodes alone; its views go back and forth along the rows, each a step of angle from the last.
- **Need:** the blocks of the views a viewer can see a hologram from before long, answered by the server from where the viewer is, in the hologram's frame, and how fast it goes.

# Architecture

`hologram-pack HOLOGRAM OUT` reads a folder of `hologram-bake` and writes one IVF file per block and series, and `stream.json` (`Packed`: framing, grid, tiling, series, each file's size). Colours go through SVT-AV1 (10-bit 4:2:0, BT.709), their ground first filled with the object's own colours spread outwards (push-pull), so that halving the chroma bleeds nothing foreign into the edges; normals through libaom (10-bit 4:4:4 RGB); depth as 12-bit grey, lossy, its ground filled the same way; the outline apart, 8-bit grey at libaom's finest quantizer, so that no texel changes side. The packer decodes every block back and reports sizes, PSNR on the object, depth error and decoding time. `decode` turns a block back into 8-bit RGBA pictures of the kind `hologram-bake` writes, with rav1d (dav1d's Rust port; its assembly on x86-64, built with nasm; on arm64 the Rust code alone, as rav1d 1.1.0 as published does not build its arm64 assembly), a row at a time; `decode::depths` joins a depth block to its outline. `http::serve` sends `/h/PATH` files and answers `/need?QUERY` as the world says; `http::Client` asks over one kept-alive connection. `light` carries tiles of light (D-136): what a probe on a block's surface sees coming in, its radiance in high dynamic range through a logarithmic curve as 10-bit colour, its distance through another as 12-bit grey, nearly exact (libaom at constant quality 1, within 7 of 4096 levels: a client reprojecting what a probe saw puts it where the distance says, and at 12 the codec moved edges by up to a metre and a half at 10 m), the sky apart, exact; `light-pack RAW OUT [CRF [DEPTH_CRF]]` packs the tiles a baker wrote and reports their sizes and how close radiance and distance come back. A light's picture decodes on four of rav1d's threads, its distance beside its colour, its colour's conversion in bands of rows side by side (a probe of 4096 × 2048 in 1.3 to 2 s, against 2.1 to 2.6). `hologram-serve ROOT` serves packed holograms and answers a viewer's need with the blocks of every direction from the photographed sphere towards a place it can reach within the horizon (2 s). `hologram-unpack PACKED OUT` decodes a packed hologram back into `hologram-bake`'s pictures and `hologram.json`, to draw what a client receives where the baked pictures were drawn.

# Interfaces

`Client::get_checked` shares the `get` parser, bounding lines to 8 KiB, the complete response head to 32 KiB and fields to 128. It checks status, framing, optional expected size and allowance before fallible allocation and exact reading into one buffer. Only stale reused connections qualify for one retry before response bytes arrive. Buffered reads may prefetch bytes. Same-server declarations cannot authenticate content or independently bound allocation. The streaming reader checks available per-file declarations. The directional page reader also supplies independent allowances and checks decoded dimensions. Neither transport check establishes the identity of a file.

`light::{Light, Drawn, encode, decode, Quality, encode_radiance, decode_radiance, encode_distance, decode_distance}` (`Quality` 22 by default, D-140; `Light::half` a light at half its size, `Light::from_drawn` a decoded light back to floats; `light-pack [--again] [--half] [--tiles[=CRF]]` packs again what is packed and the probes at half their size; D-141: `Quality::intra` makes every frame a key frame that decodes alone, `Light::tiles` cuts a light into tiles, `light-pack --tiles` packs each probe inside a cube as 16 × 8 tiles of 256 pixels at quality 16, `decode_tiles` decodes some of them, `Drawn::joined` puts them back together and `Drawn::doubled` makes a half whole), `decode::planes_of` (some frames of a file of key frames), `decode::{planes, Planes}` (`Planes::rgb_as` makes each pixel's colour into what the caller packs as it converts: a light's radiance straight into 10 bits a band), `Series`, `Block`, `Tiling` (`views`, `blocks`, `block_of`, `blocks_of`), `Grid` (`from_steps`, `direction`), `views_within`, `Packed`, `depth_to_grey`, `grey_to_depth`; `ivf::{frames, write}`; `decode::{block, depths, Picture}`; `encode::{block, pad, Quality}` (needs ffmpeg with libsvtav1 and libaom); `http::{serve, Client, Need}`; the programs `hologram-pack`, `hologram-serve` and `light-pack`.

The [directional page reader](/algorithms/wood-standins.md) uses
`decode::checked_block` to enforce the admitted picture dimensions
and frame count. A pixel limit also applies in the decoder. Use
`decode::masked` only with matching depth and coverage frames.

For a trusted local input, run `hologram-pack --level SOURCE OUT 4`
to derive an independent lit pack at a quarter of each dimension.
The output directory must be new. Factors two and eight are also
supported. Read the resulting width from the report. Place the
directory at `PLOT/w512` for width 512 and append ` level=512`
to that plot's row in `chunks.txt` once the files are available.
Keep the original directory and stream for existing readers. Each
level has the same angular indices and uses four series. The offline
pass decodes each new block before writing the final index. Another
lossy encode can affect depth and colour. Prefer the original
captures when authoring new material.

For surfaces that receive a shadow, `hologram-pack --precise-depth
SOURCE NEW_DIRECTORY` selects CRF zero and an independent keyframe for
every depth view. Inter prediction at CRF zero still changed 6,395
of 221,184 samples on a reduced test grid, by up to five 12-bit
codes. Keep the verification even with intra coding. The same option
can precede `--level`. `encode::verify_depth` checks that the
decoded coverage and every covered depth match the original mask
and the 12-bit value rounded back to 16 bits. The packer requires a
new output directory and checks every block before writing the index.
It retains the existing stream format and decoder. This increases
transfer size and cannot recover depth already lost in a source pack.
For a radius in metres, multiply an error in 16-bit codes by twice
the radius over 65535 to obtain the axial error in metres.

# Invariants

- A block's views go back and forth, each a step of angle from the last; the blocks cover the grid once. Tested.
- Depth survives its grey; nothing stays nothing. Tested.
- Smooth colours and normals come back within 38 dB; the decoder agrees with ffmpeg's (libdav1d) within 38 dB on the same file. Tested when ffmpeg is there.
- Files and needs come over one connection; a path out of the folder is refused. Tested.
- The light's curves keep about a hundred levels a doubling of brightness and millimetres of distance at a metre; light comes back through AV1 within its tolerance, the sky staying the sky. Tested.

# Knowledge

- Measured (research 09, tenth experiment): a forest plot's 102 MB of PNG become 20.8 MB of blocks; turned round, the camera was sent 51 of 105 views, 7.8 MB.
- Draws streamed holograms: [osage-hologram](/modules/osage-hologram.md)'s `stream`; lists what a viewer sees: [osage-cubes](/modules/osage-cubes.md).

# Reuse

Any program that sends many pictures of one thing seen from neighbouring directions. Permissive licence; rav1d is BSD-2-Clause; ffmpeg is needed by the packer only.

# Limits

Blocks are fixed tiles of the grid; a whole picture starts each, so small blocks compress less. Normals are costly (×2.7) and serve only holograms lit where drawn. Depth is lossy: its error is largest on the edges inside the object (between a needle and what is behind it). Decoding runs on the CPU; the views go to the GPU only once stacked.
