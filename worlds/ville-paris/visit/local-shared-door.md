<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Try a shared door from a clean checkout

Run these commands from the repository root. The procedural Bir-Hakeim visit lets two people at one computer open and close a visible door. A separate WebSocket test exercises the Paris region's authority over a door. Both ran from a clean checkout of `07c80d8` using locally cached dependencies.

## Open the door in two browser tabs

Use Python 3, a WebGL 2 browser and the locked Three.js package (0.187.0). On a fresh checkout with a populated npm cache, prepare the browser dependency with `npm ci --offline --ignore-scripts --no-audit --no-fund`. If the workspace dependencies are already installed, go straight to the launcher.

```sh
visit_state=$(mktemp -d)
python3 worlds/ville-paris/serve-visit.py --port 8765 --state-file "$visit_state/door.json"
```

1. Open `http://127.0.0.1:8765/?t=60` in two tabs. The time parameter takes each visitor directly to the Grenelle façade. Both tabs should show **Porte fermée · révision 0**.
2. Click **Ouvrir la porte** in the first tab. Switch to the second tab and wait for **Porte ouverte · révision 1**. Each tab polls the Python host.
3. Click **Fermer la porte** in the second tab. Both tabs should show **Porte fermée · révision 2**. To check persistence, stop the host with Ctrl+C and rerun the same Python command with the same state file. Reload either tab.

Two Chromium 155 tabs running with software rendering loaded the 259,316-byte model from the checkout and displayed all three revisions. A newly started host read revision 2 from the saved file. This page shares the door through HTTP and keeps each tab's camera local. [Scene](../fixtures/bir-hakeim.glb) · [Page](visit.js) · [Host](../serve-visit.py)

## Exercise the regional authority with SDK clients

Use a Rust build environment with the workspace's locked Cargo dependencies cached and loopback sockets available. The test creates its own flat 12 × 12 walking grid, door definition, content store and credentials. Leave `OSAGE_ID_TEST_MANIFEST` unset to select that fixture.

```sh
unset OSAGE_ID_TEST_MANIFEST
cargo test --locked --offline -p osage-paris-server --test visit_region_ids \
  door_transfer::ownership_transfers_fence_two_live_writers_and_old_requests_after_return \
  -- --exact --nocapture
```

Two regions accept WebSocket connections from SDK readers and writers. The readers see the same entity open at revision 1, keep its identity as ownership passes from A to B and back to A, and see it close at revision 2. The test also submits old and competing requests. The clean-checkout run printed `Both SDK readers retained door 1002 through A@1 -> B@2 -> A@3` and `1 passed`. [Fixture](../../paris/server/tests/visit_region_ids.rs) · [Ownership assertions](../../paris/server/tests/support/door_transfer.rs)

## Replaying the mapped Grenelle courtyard

The mapped courtyard on `/route.html` uses a separate content store. At `07c80d8`, the following command prints no tracked files for the store used by the courtyard browser test.

```sh
git ls-tree -r --name-only 07c80d8 -- bench/out/agent-roadmap/grenelle-door-acoustics/store
```

For that exact visit, supply manifest `2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432` and its referenced objects. Rebuilding the acoustic variant requires the earlier 53-role dressed manifest and its objects. The upstream courtyard recipe takes the populated bridge visit and local building and road data. Git includes the authoring tools and geographic references. The cooked store must be supplied or rebuilt before using the courtyard launcher. [Acoustic recipe](courtyard-door-authoring.md) · [Upstream inputs](courtyard-route.md) · [Regional browser visit](courtyard-door.md)
