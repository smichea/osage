<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# What belongs in the native Kart client?

The 17,488 lines do not establish that most of the client implements shared services.
For example, the same function in [play.rs](../worlds/kart/native/src/play.rs#L257) runs a
background session, calls the existing SDK and sets the game's two-second retry interval.
Only the background adapter is a candidate for extraction there.

## Measured scope

Working tree based on `cf272fc` (17,326 lines at that commit), including local edits to
`bench.rs`, `karts.rs` and `scene.rs`. The 32 Rust files contribute 17,400 lines and one
WESL shader contributes 88. This excludes the playlist, examples, Web client and dependencies.
Filtering removes 964 blank lines and 2,208 lines starting with `//` after indentation.
The 39 tests and their gated modules and helpers occupy 792 lines, 726 after filtering.
The last column still includes benchmarks and previews. Each row groups whole files by topic.

| Topic in script order | Physical | Of which test scope | Filtered | Filtered outside tests |
|---|---:|---:|---:|---:|
| Circuit, scenery, spectators and animals | 4,857 | 41 | 3,996 | 3,959 |
| Vehicles, paddock and effects | 2,800 | 150 | 2,245 | 2,110 |
| Session, race and prediction | 1,693 | 116 | 1,411 | 1,308 |
| Interface and presentation | 3,650 | 196 | 3,020 | 2,839 |
| Scene, boundary woods and holograms | 1,671 | 233 | 1,389 | 1,169 |
| Sound, music and voice | 1,141 | 22 | 921 | 902 |
| Startup, graphics and reports | 892 | 34 | 700 | 669 |
| Benchmark and preview | 784 | 0 | 634 | 634 |
| **Total** | **17,488** | **792** | **14,316** | **13,590** |

## Candidates in priority order

1. **Graphics recovery.** [graphics.rs](../worlds/kart/native/src/graphics.rs#L43) chooses a tier,
   retries without suspect techniques and checks a frame. [OsageRenderPlugin](../crates/osage-render/src/lib.rs#L219)
   already applies the selection. Share recovery state and decisions. Keep the report path, retry
   preferences and ten-second race trigger in Kart. Replay injected failures and check the same
   tier sequence, including the T1 floor and no rejection of a uniform loading screen.
2. **Hologram placement.** [Disk and stream paths](../worlds/kart/native/src/woods_holograms.rs#L194)
   duplicate cell bookkeeping around [Framing](../crates/osage-hologram/src/lib.rs#L140) and
   [Streamed](../crates/osage-hologram/src/stream.rs#L41). Share placement and return covered cells.
   Keep track names and tree-card removal in Kart. Compare transforms and covered sets on identical
   fixtures and check that missing metadata leaves the fallback visible.
3. **Session adapter.** [connect](../crates/osage-sdk/src/session.rs#L283) and
   [Session::split](../crates/osage-sdk/src/session.rs#L547) already handle transport. Share the
   worker and event queues. Keep retry timing, controls, roster and prediction in Kart. Replay
   waiting, welcome, messages and disconnect in order and compare p95 input-to-pose latency.
4. **Render measurement.** [bench.rs](../worlds/kart/native/src/bench.rs#L213) uses
   [Waiting](../crates/osage-props/src/lib.rs#L121) to start fixed steps. Share the readiness gate,
   camera trace and benchmark-only GPU wait. Keep the race grid, route and timestep in Kart.
   Vary loading delays and require identical step counts and camera traces across runs.

These checks are proposed. Validate each boundary with a second host before counting lines
moved, and count the remaining adapters and new shared code separately.

## Reproduce from the repository root

The test-scope heuristic follows each standalone `#[cfg(test)]` through the closing brace
at the same indentation. This covers the current modules and helper. Inline comments stay.

```sh
python3 - <<'PY'
from pathlib import Path
src = Path("worlds/kart/native/src")
groups = [
    "landmarks scenery spans track crowd wildlife",
    "karts paddock effects lights marks rain",
    "play predict", "hud garage show photo settings splash theme",
    "scene boundary_woods boundary_woods.wesl woods_holograms",
    "sound music voice", "main graphics report", "bench preview",
]
def counts(path):
    lines = path.read_text().splitlines()
    tests = []
    end = None
    for i, line in enumerate(lines):
        if line.strip() == "#[cfg(test)]":
            assert end is None
            end = line.split("#")[0] + "}"
        tests.append(end is not None)
        if line == end:
            end = None
    assert end is None
    keep = [bool(s.strip()) and not s.lstrip().startswith("//") for s in lines]
    return len(lines), sum(tests), sum(keep), sum(k and not t for k, t in zip(keep, tests))
rows = {}
for path in src.iterdir():
    if path.suffix in {".rs", ".wesl"}:
        rows[path.stem if path.suffix == ".rs" else path.name] = counts(path)
names = " ".join(groups).split()
assert sorted(names) == sorted(rows)
for group in [*groups, " ".join(names)]:
    print(*map(sum, zip(*(rows[name] for name in group.split()))))

lines = [line.strip() for p in src.iterdir() if p.suffix in {".rs", ".wesl"}
         for line in p.read_text().splitlines()]
print(lines.count(""), sum(s.startswith("//") for s in lines), lines.count("#[test]"))
PY
```
