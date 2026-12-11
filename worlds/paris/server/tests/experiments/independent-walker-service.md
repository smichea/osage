<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Independent Paris door service with a suspended walker owner

Build the Rust SDK integration test and run its Linux fault controller. The invocation uses an empty output directory and the server at Cargo's build-time `CARGO_BIN_EXE_paris-server` path.

```sh
cargo test --offline -p osage-paris-server --test visit_region_ids --no-run
python3 worlds/paris/server/tests/experiments/check-independent-walker-service.py \
  /absolute/path/to/target/debug/deps/visit_region_ids-HASH /absolute/path/to/new-run
```

For the before/after comparison, use the same SDK executable both times. In a private mount namespace bind each saved server over its Cargo executable path. Add `--expect-stalled` for the older server. The controller verifies the actual executable SHA-256 from both operating regions. Only loopback, an ordinary user account, Linux pidfds, readable kernel lock data and a C compiler are required.

The test admits two identified players on B and a separate SDK observer before the fault. A third player arrives home on A after a complete A→B→A handoff. At completed tick 107 the resident and traveller have fresh numbered walk inputs queued. B owns a shared door on a separate journal. A visitor's first ordinary door action has already advanced the door to revision 1. The controller arms the real walker transaction inode for the next successful exclusive acquisition by A and releases tick 108. B is briefly paused at the preceding completed tick to order acquisition, then resumes as soon as A holds the lock. Before the SDK issues the measured requests, the controller requires A in stopped state, a matching holder record on its descriptor and in the kernel lock table, both B and the administrative status process waiting on this inode, and an explicit busy reply to the nonblocking status command.

The resident submits a fresh walk envelope and sends the same door-close request twice. With the independent service enabled, both receipts acknowledge revision 2 and must match field for field. A second player on the same regional gateway then opens the door at revision 3 using the same request number under a different principal. The receipt records cumulative times from the first SDK send. The older server must return no receipt during the 1.2-second window. Its still-pending requests are read after resumption, closed-loop in the same revision order. On both servers the observer checks for a premature contested pose or completed tick, the kernel evidence is checked again and the durable walker checkpoint must be byte-identical across the hold.

After resumption the test examines all ten successive ticks on the traveller's original socket and B's observer, comparing the traveller and resident against their respective single-region movement references. It also checks both original player sessions on B, their stable actor IDs, a fourth door revision through an ordinary action, convergence of all three door projections, and confirmation of tick 117 in the walker journal. Artifacts include the SDK log, per-phase observations, pre/post checkpoint copies and a JSON receipt. Timings include SDK, local socket and OS scheduling. This is a flat, clock-controlled local fixture.
