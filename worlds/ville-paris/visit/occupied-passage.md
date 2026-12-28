<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Two players and a moving pedestrian in the Grenelle passage

Run this local trial with the populated courtyard manifest, built TypeScript SDK, worker bundle, credential tool and regional server. It starts two independent Chromium processes with SwiftShader, two distinct authenticated players and a fresh region with its own ledger and bollard journal.

```sh
python3 worlds/ville-paris/check-bollard-scope.py "$BUILT_ROOT" "$PARIS_SERVER" "$POPULATED_MANIFEST" "$OUTPUT" --occupied
```

Both players see the anchor and its single authenticated detachment, then walk by ordinary keyboard input through the mapped street to the entrance. The traveller uses the worker predictor at night. The second player uses the main-thread predictor in rain. One enters the courtyard and walks back toward the other. They face each other in the covered passage. The visible `#courtyard-guidance` panel on each page must progress from the courtyard destination to the bridge return after entering the court, then to the Passy destination after both players return to the starting street. The full Passy circuit has a separate trial. [Full two-client return](bollard-two-client.md)

The page observer matches each remote player and passer to its scoped SDK transform and stable numeric entity ID. Inside the passage it reads three frames at a fixed animation pose: the original frame, a render with only the chosen entity hidden, and a render with that same entity restored. The two visible frames must match in every RGB pixel. At least eight pixels must change in the hidden render. Each observation requires the model root to agree with the SDK transform within 3 mm. A second observation of the same subject must have a later SDK tick and at least 0.40 m of horizontal travel. The receipt records the SDK and rendered positions, tick, affected bounding box, changed pixel count and screenshot hash. These checks run on ordinary pages with the normal regional replica and model loader. [Browser probe](route/check-occupied-passage.mjs) · [Regional fixture and launcher](../check-bollard-scope.py)

## Measured encounter

Manifest `ecd13b190dbf48730345e70a6d575c9355176815a7dc5cfb8e0c36b3d5e39b00` carries 32 patrol routes. The two players approached to 3.48 m in XZ. Night captures saw the two active courtyard point lights at intensity 6.5. Rain captures saw the visible precipitation line geometry. The following are consecutive accepted samples for each subject. The night and rain pages used their own camera and received transforms on different ticks.

| Page | Rendered subject | First and second SDK ticks | Horizontal displacement | Pixels attributable to that subject |
| --- | --- | --- | --- | --- |
| Night | Other player 1035 | 3563, 3598 | 1.63 m | 66, 35 |
| Rain | Other player 1036 | 3630, 3671 | 1.66 m | 279, 966 |
| Night | Pedestrian 1034 | 3874, 3899 | 1.15 m | 12,935, 5,318 |
| Rain | Pedestrian 1034 | 3762, 3787 | 1.17 m | 521, 647 |

The eight PNG files, per-image records, both players' route samples and session evidence are under `bench/out/agent-roadmap/s6-occupied-passage/ordinary-pair-1/`. For example, `rain-player-1.png` shows the oncoming player and the pedestrian in the passage. This is a software-rendered loopback run. It does not benchmark frame time or assert simultaneous rain at night.

On return, both original sessions (2 and 1) received a full `EntityEnter` for bollard 1001 at detached revision one. They had each observed one departure, and the journal bytes remained identical after the single successful action. The guides announced the bridge return in the courtyard and the Passy destination back at the bollard. The players acknowledged inputs 14,139 and 13,450, respectively. A separate CDP observation on the return shows each player still rendering the other ID. After player 1035 closed its page, the surviving page removed both the SDK entity and `district-player/1035`. The regional binary SHA-256 was `810211ce4b7e7c82f82198c3da43f358d902d9c413578f41332612b9e60dd23d`, and the worker pinned before admission had SHA-256 `d8334645148a584e1f74e7f5f703ead0dd7d186aa3c318b90164509e11ed77fd`.

A second run on `f0b7ccb` checked the source bytes actually loaded by both browsers against the integrated checkout (17 modules on the worker page, 16 on the main-thread page). The players met at 3.67 m. Their remote avatars contributed 160 and 293 pixels at night and 593 and 794 in rain. Pedestrian 1034 moved 1.40 m between night samples and 1.12 m between rain samples. Restoring the actor reproduced all eight original images exactly. Both clients recovered bollard 1001 at revision 1 and displayed the route to Passy. The worker page then observed the other player leaving. The captures and `loaded-scripts.json` are in `bench/out/agent-roadmap/s6-occupied-passage/pair-final/`. A separate run on the structural manifest retained the original 18-leg quay return.
