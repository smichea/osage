<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Content handoff for the shared Grenelle visit

Study at 3601393, 11 December 2026.

## Current join path

The default Paris server loads the Bistro walk grid from `orca/bistro/out` and advertises the Grenelle Earth frame for every street it loads. For the mapped visit the first development change should bind scene, movement data and manifest to a single configuration. The Bistro control should announce its own known metadata. [Paris startup](../worlds/paris/server/src/main.rs)

The gateway copies the URL and Earth frame from configuration to Welcome. Rust stores the decoded Welcome on Session. TypeScript generates its message types from the common schema and exposes the decoded Welcome on Session. The existing Rust test checks a configured descriptor survives the handshake. The example Paris world also publishes a reliable `paris.world/1` on its own entity with `light_port` and `horizon`. [Gateway](../crates/osage-server/src/gateway.rs) · [Rust SDK](../crates/osage-sdk/src/session.rs) · [TypeScript SDK](../packages/sdk-ts/src/session.ts) · [World entity](../worlds/paris/world/src/lib.rs) · [Handshake test](../crates/osage-server/tests/end_to_end.rs)

The visit server exposes three precomputed files. Route metadata and contact geometry both carry the GLB hash. The browser compares these two values, and verifies the GLB bytes against the expected hash before displaying it. The world descriptor carries no digest authenticating the path or contact file bytes. The prototype door also loads its model from a separate JSON file. [HTTP paths](../worlds/ville-paris/serve-visit.py) · [Walk](../worlds/ville-paris/visit/route/walker.js) · [Visual load](../worlds/ville-paris/visit/route/client.js) · [Door](../worlds/ville-paris/visit/door.json)

## Proposed exchange for the first integration

Use `WorldDescriptor.content_base_url` for a content root ending in a slash. Add a `bytes manifest_sha256 = 3` field to the Paris World component. Preserve tags 1 and 2. The empty digest means this visit is unavailable. A 32-byte value selects `manifests/<lowercase hex digest>.json` under the content root. Compute SHA-256 over the exact served manifest bytes, then the digest and size of each file over its exact served bytes. Publish this metadata only when the server actually loads the matching scene. This proposal fits Q17's world-owned manifest digest. [Paris schema](../worlds/paris/world/proto/paris/v1/paris.proto) · [Q17](07-city-scale-quality.md#q17--browser-city-client-and-remotely-hosted-content)

For example, a version 1 manifest for scene `grenelle-ground` would identify four files by logical role: `visual` (`route.glb`), `route` (`route-path.json`), `contact` (`contact.json`) and `door` (`door.json`). Each entry names its relative immutable path, byte length and SHA-256. Include the cooked frame and coordinate units. The door role describes geometry, hinge and stable identifier. Its mutable open state and revision travel through replication. The plane of the fixture's door must be located against the mapped walk before selecting a spawn pose.

## Coordinate controls

The pilot export maps longitude and latitude to local metres at 2.28755943222° E, 48.8557191467° N with a tangent-plane scale. Its X axis points east, Y up and Z south. Local height zero corresponds to the S5 quay datum, 36.78 m NGF-IGN69. Q02 specifies a Lambert-93 realization, normal heights internally, grid convergence and an ellipsoidal origin height for EarthFrame. The current server writes 36.78 straight into EarthFrame.height_m. Obtaining the actual ellipsoidal height requires the declared transformation and its data. Record those inputs before announcing that frame. [Cook](../worlds/ville-paris/visit/route/build_route.py) · [Projection](../worlds/ville-paris/visit/export-block.mjs) · [City frame requirements](07-city-scale-quality.md)

For the existing tangent-plane model, a proposed active rotation from local vectors into east/north/up maps (x,y,z) to (x,−z,y). In protocol (x,y,z,w) order the unit quaternion is (√½,0,0,√½). Apply it to the three basis vectors in both SDKs. A Lambert grid requires a separate grid-convergence correction. [Quaternion layout](../spec/proto/osage/math/v1/math.proto)

A local Node check evaluated the checked-in exporter's scale and xy function against the first two polygon vertices of bridge 75056155. At a synthetic zero local height the expected triples in metres are (−75.676558,0,−92.480912) and (69.184877,0,125.319975). These vectors test ordering and signs. Geographical accuracy requires independent control points on both banks. The clean worktree has no tracked cooked route under bench/out/grenelle-route. The numerical check used the JavaScript projection; the default Python interpreter lacked NumPy. [Bridge control input](../worlds/ville-paris/visit/reference/bridge.geojson)

## Acceptance for implementation

1. Start Bistro and Grenelle independently and verify the declared scene matches server simulation and client content.
2. Verify both SDKs decode the same manifest digest and place the two control vertices. Check basis directions and the Q02 numerical round trip within 0.10 m; keep measured geographical errors separate.
3. Reconnect with a new manifest revision. Verify old cached contact bytes and old pending visual fetches cannot become active in the new scene. Mutate one byte in each of the four files and in the manifest, and verify the client rejects that revision before using the affected file.
4. Join with a legacy v0 client, then a client receiving the old world component with an absent digest. Exercise the ordinary world join in both cases. Keep the light-port and horizon behavior covered.
