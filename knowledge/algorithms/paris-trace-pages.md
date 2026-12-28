---
type: Algorithm
title: Paris controller trace pages
description: Seek to exact controller samples with bounded playback read-ahead and overlapping camera context.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-trace.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, replay]
sources:
  - id: shuffle
    title: HDF5 shuffle filter
    resource: https://docs.h5py.org/en/stable/high/dataset.html#shuffle-filter
  - id: host
    title: Visit host directory registration
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/serve-visit.py
  - id: oracle
    title: Exact controller sample comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-trace.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-20T06:03:35Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Seeking the [municipal replay](../modules/paris-city-replay.md) used to require downloading and parsing the entire 60 Hz trajectory before the first frame.

# Idea

Group byte lanes across equal-width records before compression[^shuffle]. Each block includes the camera's three adjacent samples on either side wherever they exist.

# Method

The host[^host] validates the source and advertises a SHA-256 directory in /city.json. The walk-pages/1 directory pins the original trace digest, visit, street graph, footprint and step. Each run lists a digest and byte count per 600 ticks including tick zero. Block k contains ticks from max(0,600k−3) through min(last,600k+602) inclusive. Each record stores little-endian binary64 X, Z and foot elevation. Concatenate the 24 byte lanes in order and compress each block independently with zlib level six.

The browser checks the directory binding and digest, verifies the requested block, inflates it and reverses the lane permutation. It shares a pending read across requests for the same block, aborts superseded reads and samples the current and clamped neighbour positions from a DataView. The replay revision protects the camera from stale responses. Aborting the lifetime signal clears the resident and pending references. A late result checks the lifetime before installation. The [reader circuit](../oracles/paris-reader-circuit.md) checks the active block digest and released bytes.

D-844 scatters inflated chunks into one fixed output. For a block
of N samples, the byte at stream offset k belongs to lane floor(k/N)
of sample k mod N. Copy runs up to the next lane boundary with stride
24, preserving the offset across reads. Reject excess bytes before
copying a chunk. Wait for EOF even after filling the output so the
inflater can reject a corrupt trailer. Check exact length, cancellation
and finite coordinates before publishing a view.

# Invariants

The last tick is inclusive. A run ending at tick 600 has two pages. Context samples never cross runs. The decoded length follows from the directory and all coordinates must be finite. Window changes use the same positions and bearings as the source JSON.

# Cost

The [district annotation](paris-trace-districts.md) adds only directory bytes. The unlabelled pilot has 102 blocks totalling 479,745 bytes and an 8,225-byte directory. The first request pair costs 13,179 bytes. The demand-only reader retains one decoded block of at most 14,544 bytes plus the directory, with transient work during replacement. On five local trials the host took a median 329 ms to encode an already parsed trace. Python allocation tracing measured 835,068 peak bytes and 508,339 retained for that stage, excluding source parsing, HTTP and the renderer.

D-672 reuses [bounded read-ahead](datagram-read-ahead.md) with one
successor during playback. In the last 30 ticks, start one verified
decode. Keep the current view until demand promotes the successor.
Concurrent consumers share a promoted promise. Remember failures until
demand and retry once, including a failure racing promotion. A pause,
unrelated seek or lifetime abort releases speculation. Seeking can waste
one block. Active and staged views together retain at most 29,088 bytes,
excluding decompression, cancelled work and the directory.

For the D-671 mixed trajectory set `OSAGE_GRID_EXPORT` and
`OSAGE_CITY_INVENTORY` to the receipt and matching inventory.
Run `python3 -m unittest test_city_trace` with the trace folder
described in the [publisher](../modules/paris-trace-publisher.md).
The Node HTTP oracle checks all coordinates, bearing neighbours and
labels and simulates cancellation, a failed read, a racing failure
and two callers joining a pending read. It awaits each staged read
before advancing the synthetic clock. Of 80 blocks, four are initial
loads. Cold internal requests fell from 76 to zero with the same
455,301 bytes. Local delivery including verification and decode took
10.51 ms at p95 and 12.16 ms maximum in one run. This excludes browser
drawing, contention with scene pages and frame pacing. The short
28–26 run has no internal boundaries and uses 5,712 bytes peak either
way.

D-687 adds `cancelPending()` for a suspended playback clock.
Once promoted, a speculative read belongs to the demand slot.
Cancel that slot independently of `cancelAhead()`. All consumers
of the cancelled request return null and the resident block stays
available. Count late transport bytes but check cancellation before
inflation and again before publication. The HTTP oracle simulates
a successful late transport for cold demand and a rejected promoted
read. Each has two waiting callers and no automatic retry after
cancellation. A fresh request succeeds in each case.

This removes the application's contiguous inflated input copy
of up to 14,544 bytes per decode. The inflater can still allocate
chunks and the final output remains resident. No process memory
reduction follows directly from this allocation count.

# Failure modes

A cold seek waits for one sample request before geometry selection. Slow delivery can skip intermediate sample times during real-time playback. With raw input the host reads the original trace in full and holds every encoded block. The [prepared directory](../modules/paris-trace-publisher.md) moves this work to the cook. The browser trusts the host's mapping of the original digest to derived pages.

# Alternatives

The source occupies 3,442,397 bytes, or 1,085,759 with whole-file gzip level six. Independently deflated interleaved records occupy 708,643 bytes before the directory. All measurements exclude HTTP overhead.

# Oracle

Run `python3 -m unittest test_city_trace` from worlds/ville-paris and the browser replay check. The HTTP oracle[^oracle] compares all 60,455 ticks and both neighbouring coordinates with the original trace. It exercises superseded reads, sharing, invalid lengths and nonfinite samples. Browser capture hashes matched the previous first pose and reverse tick 180.

Run `node --test visit/route/check-trace-chunks.mjs` there to
exercise splits within and across lanes, short and excess output,
a 1 MiB expansion and corrupt trailer handling.

# Reuse

The encoder accepts walk-trace/2 through the local host. The reader requires the matching inventory, trace digest and a lifetime abort signal. Keep block width and bearing context consistent across the encoder and reader.

[^shuffle]: Grouping related bytes improves locality for a general compressor.
[^host]: The host registers prepared objects or invokes the same encoder for raw input.
[^oracle]: The reference reads the original JSON and independently encodes the unshuffled control.
