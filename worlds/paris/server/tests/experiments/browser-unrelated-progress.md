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

The control delivered both Welcomes during the stop. In both candidate runs the B observer also received the resident’s and new visitor’s moving poses during the stop. A remained suspended and its checkpoint stayed byte-identical for at least 3,540 and 3,500 ms respectively. After resumption the single-region reference matched the traveller’s first moving and final settled positions at applied inputs 7/14 (WebSocket) and 8/18 (WebTransport). A’s final checkpoint also matched.

Both initial candidate receipts record `course_finished=true` and `complete=false`. Their B observer had no traveller entity throughout either healthy window. The absent durations before/after were 2,127/4,790 ms on WebSocket and 2,704/11,036 ms on WebTransport, with zero enter or leave events inside the windows. The reference and traveller on A agreed throughout the two checked input sequences. In both control runs the observer had actor 1258 throughout both healthy windows and saw its final pose. The observer independently checked each returned entity against the original stable ID; its own actor and the two local players on B had different IDs.
