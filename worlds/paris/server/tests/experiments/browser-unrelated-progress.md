<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Walking on B while a different walker is blocked on A

Run the ordinary Grenelle visit in an isolated Linux network namespace. The setup and prerequisites match the [stopped-owner browser trial](browser-stopped-door.md). The three initial pages are an identified traveller on A, an identified resident on B and an observer on B. A fourth identified visitor joins B while A holds the transferred walker's transaction lock. The controller advances the released tick ceiling at approximately 30 Hz throughout the hold. Each movement assertion requires a server-confirmed numbered pose received over the public socket.

```sh
for mode in control candidate; do
  for transport in websocket webtransport; do
    python3 worlds/ville-paris/visit/route/check-stopped-door-page.py \
      --unrelated-progress "$mode" --transport "$transport" \
      --server "$server" --issuer "$issuer" --manifest "$manifest" \
      --sdk-root "$built_repo" --out "$output/$mode-$transport"
  done
done
```

The control runs the coupled coordinator. The candidate passes `--visit-walker-independent-peer` to B alone. The traveller makes a full A→B→A handoff, retaining its stable ID, home gateway and session. Linux must report A stopped with a successful exclusive flock on the correct device/inode; the ordinary nonblocking operator status must report the transaction busy before and after observation. In the control, Linux must also list the waiting B process. The independent peer can retry a nonblocking lock without a kernel wait queue entry. On either side of the hold, the observer records the traveller’s EntityEnter and EntityLeave events over an observation window spanning 60 timed releases and the synchronization at its boundaries. The evidence preserves each transition and whether the actor was present at both ends of the window.

The resident and the traveller both press a real movement key during the hold. In the control, the fourth page must receive a Welcome, then receive no entity or confirmed own pose for 1.5 seconds while A remains stopped. In the candidate, this page must receive its initial entity and own pose, render the scene, and translate by more than 5 mm following a trusted keypress. The resident must likewise move on B. Its public observer must receive both displaced poses with the associated input sequence acknowledged. The traveller on A must retain its confirmed pre-stop pose; B may temporarily withdraw the traveller. The operator requires the complete durable walker journal and checkpoint to stay byte-identical until release.

After SIGCONT the traveller's original connection must receive a changed authoritative pose including the numbered input sent during the stop. The observer on B must recover its final pose. A separate Paris process on the same manifest has no walker coordinator or shared ID ledger. Its independent SDK client replays the traveller's actual numbered controls from step 1 at the same spawn; packet batching may differ. It checks the first moving acknowledgement and the final settled position at matching applied sequences. The final position is also compared with the transform in A's durable checkpoint. This records a per-input simulation comparison; the isolated reference has its own entity ID and does not reproduce browser frame timing.

Timing uses the new document's monotonic clock immediately before join submission, on Welcome, on the first EntityEnter, on the first WalkPose for its controller, and on receipt of the first numbered pose showing actual displacement. Capture includes local Chromium scheduling. All servers, client SDKs, credentials and city content are local.

## Control and initial candidate on Grenelle

The four matched trials used server `1640190959611d4c84f6d0ba7b6f9d74cba4513f06f2b19b4f718f70152ea477`, route manifest `27dcb01d…922` and SDK session module `7d6f86f6…3812`. Only the option on B differs. Each row is one observation in an isolated loopback namespace. Times below are milliseconds. The two input columns start when the visit sent the numbered moving step and end on arrival of the first authoritative sequence at or beyond that step with at least 5 mm displacement.

| Receipt directory under `bench/out/agent-roadmap/regional-unrelated-progress/` | Phase of newcomer scene and motion | Join → Welcome | Join → first entity | Join → own pose | Join → moving pose | New input → motion | Resident input → motion |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `control-websocket-2` | After resume | 119.4 | 1,795.6 | 2,621.0 | 3,232.0 | 41.3 | 3,735.9 |
| `control-webtransport-2` | After resume | 217.9 | 2,025.7 | 3,135.7 | 3,844.8 | 625.7 | 3,132.1 |
| `candidate-websocket-2` | During stop | 93.4 | 96.2 | 745.0 | 1,197.9 | 28.7 | 101.7 |
| `candidate-webtransport-2` | During stop | 141.4 | 143.3 | 837.1 | 1,366.0 | 40.0 | 42.3 |

The control delivered both Welcomes during the stop. In both candidate runs the B observer also received the resident’s and new visitor’s moving poses during the stop. A remained suspended and its checkpoint stayed byte-identical for at least 3,539.649 and 3,500.302 ms respectively. After resumption the single-region reference matched the traveller’s first moving and final settled positions at applied inputs 7/14 (WebSocket) and 8/18 (WebTransport). A’s final checkpoint also matched.

Both initial candidate receipts record `course_finished=true` and `complete=false`. Their B observer had no traveller entity throughout either healthy window. The absent durations before/after were 2,127/4,790 ms on WebSocket and 2,704/11,036 ms on WebTransport, with zero enter or leave events inside the windows. The reference and traveller on A agreed throughout the two checked input sequences. In both control runs the observer had actor 1258 throughout both healthy windows and saw its final pose. The observer independently checked each returned entity against the original stable ID; its own actor and the two local players on B had different IDs.

An additional WebSocket diagnostic (`diagnostic-websocket-1`, binary `f707725e…a211`) enabled `RUST_LOG=info,osage_walker_peer=debug`. For each requested world tick in `(healthy_*['clock']['first'], healthy_*['clock']['last']]`, `region-B.log` has both the worker checkpoint tick and the projection decision. B omitted the actor on all 60 requested ticks before and all 60 after the stop. The worker was one tick behind on 52/56 requests respectively, two ticks behind on 8/4. The projection waited 10.05–12.17 ms before the stop and 10.08–13.81 ms after. For example, B omitted actor 1258 at tick 568 after waiting 10.118 ms, then logged completion of checkpoint 568 roughly 20.5 ms later. These decisions match the independent SDK observer’s missing entity.

## Restored projection on the same course

The repaired server is `dba192892996ed2bd8b647bde71ca074aa7088859bb76f0447fc8202c01c27cc`. Its build also includes the change to replication when a different ECS entity takes over a stable ID (region.rs blob `5e1e1bbee…`). The earlier on/off pair retains its original server hash. Both repaired runs enabled the peer debug trace. These are individual observations from local Chromium, including synchronization and rendering time.

| Receipt directory | Verified lock hold, at least | Join → Welcome / first entity / own pose / moving pose (ms) | New / resident input → confirmed motion (ms) | Traveller's reference inputs: first motion / settled |
| --- | ---: | --- | --- | --- |
| `healthy-websocket-1` | 3,012.302 ms | 94.0 / 95.3 / 1,080.9 / 1,430.8 | 26.6 / 29.6 | 11 / 16 |
| `healthy-webtransport-1` | 2,903.088 ms | 150.4 / 152.1 / 1,089.9 / 1,436.2 | 254.8 / 34.2 | 8 / 13 |

On both transports the B resident and the newly admitted B visitor moved during A’s confirmed hold. The third B client saw both independent poses. The traveller kept its original ID 1258 and A session 1. After release its numbered input was accepted, and the single-region reference reproduced the first moving and final settled poses. The latter also matched B’s observer and A’s persisted checkpoint.

The trace contains the requested checkpoint at **240 of 240 timed ticks** across the two before/after windows on each transport. Before each stop the observer reported the traveller continuously. During each stop it recorded a departure. The observer was still missing the traveller when the after-window handshake began, then recorded a single entry after 2,664.3 ms on WebSocket and 1,617.0 ms on WebTransport, with no further departure before the sample ended. The corresponding entry occurred 2,664.3–5,778.3 ms and 1,617.0–3,898.8 ms after SIGCONT, bounded on the observer's own clock by its last held sample and the start of the post-release observation. The interval between those observation windows does not have a continuous browser event record. The coupled controls kept the traveller visible throughout their healthy windows.

Recreate the trace reduction on the diagnostic run or either repaired run. It checks the stable actor, requires a decision at every requested tick, verifies the checkpoint tick and retains the browser’s membership events independently. Each `peer-projection.json` records the hashes of its two inputs.

```sh
python3 worlds/paris/server/tests/experiments/check-peer-projection.py "$output/healthy-websocket-1"
```

The [continuous re-entry clock trial](walker-reentry-clock.md) measures the complete stream of membership changes and bounds the first return against the SIGCONT syscall on one monotonic clock.
