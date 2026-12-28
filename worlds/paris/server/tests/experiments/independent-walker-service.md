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

## Recorded local comparison

The three receipts below are relative to `bench/out/agent-roadmap/regional-independent-service/`. All runs used SDK executable SHA-256 `7971f182207486fa98e2e857076e476b74145005481fb4319a2a42891e8a20c4`. Receipt times are cumulative from the first client's send and include both SDK clients and scheduling. The hold column bounds the interval from observation of stopped A to the final kernel checks before resume.

| Receipt | Proven hold, at least | Close / exact replay / second visitor's open | Door journal / observer revision during hold |
| --- | ---: | --- | --- |
| `stalled-2/receipt.json`, earlier server `b423cae1` | 1,453.811 ms | No first receipt within 1,200 ms | 1 / 1 |
| `service-final-1/receipt.json`, server `5ba54bba` | 1,499.616 ms | 48.510 / 65.093 / 93.193 ms | 3 / 1 |
| `service-final-2/receipt.json`, same server | 1,476.509 ms | 35.603 / 53.557 / 74.243 ms | 3 / 1 |

In every run the last confirmed walker tick during the hold was 107 with 12 applied inputs. Releasing the lock allowed both regions to publish the same actor through tick 117 with 32 applied inputs, and B's resident reached 30. All three B replicas then saw door revision 4. These are two observations on local WebSocket sessions. The first setup attempt in `stalled-1/` did not establish B as a waiter on A's inode and is excluded.

The existing routed-door integration tests also passed against this final server with the Grenelle bridge manifest `27dcb01d…922`. With `--visit-route-door-actions` on both regions, door 1002 moved A@1 → B@2 → A@3 and reached revision 3 while walkers 1003 and 1004 retained their home gateway. The reverse isolation control observed 0.140 m of walker movement to input 12 while the remote door transaction was held. The ordinary walker handoff configuration separately completed four physical crossings and compared all 12 movement ticks. The full output is in `grenelle-routed-door-sdk.log` in the same results directory.
