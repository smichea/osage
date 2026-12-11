<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Grenelle door — world interaction study

11 December 2026. Inspected revision `3601393`. This note proposes the first shared-visit action and its acceptance cases.

## Observed behavior

The HTTP fixture serializes sets under one lock, increments the revision on each state change and replaces a JSON file before updating memory. Running `python3 worlds/ville-paris/check-visit.py` passed concurrent retries, invalid input, restart and reconnect on this revision. A separate direct run of the same Door class set open, then closed, then reconstructed the service from that file and repeated the original open. It produced revisions 1, 2 and 3. The stored JSON has three fields: id, open and revision. It cannot identify an earlier request. [HTTP fixture](../worlds/ville-paris/serve-visit.py) · [Test](../worlds/ville-paris/check-visit.py)

The v0 protocol already carries a reliable action name, target, idempotency key and argument bytes, and a correlated status and result payload. The gateway authenticates the session, handles delegation locally and forwards other actions to the region. The region handles device sets and returns a rejection for unknown actions. The world interface currently exposes component type registration and receives intents on owned entities. Paris registers stroll, walker and world types. Adding a door requires a world-action registration and reply path. [Wire schema](../spec/proto/osage/v0/protocol.proto) · [Gateway](../crates/osage-server/src/gateway.rs) · [Region](../crates/osage-server/src/region.rs) · [World interface](../crates/osage-world-module-api/src/lib.rs) · [Paris](../worlds/paris/world/src/lib.rs)

Discrete components reach joining clients through EntityEnter and existing clients through reliable ComponentChanged. A public door can use that path. Paris currently admits delegated agents as walkers and enforces ownership for movement intents. A read-only door observer needs server-enforced door permissions. Restricting every agent action and movement world-wide would be a separate capability change. [Arrivals](../worlds/paris/world/src/arrivals.rs) · [Region replication](../crates/osage-server/src/region.rs) · [Agent observation](../crates/osage-agent/src/lib.rs)

## Proposed exchange

1. Spawn one ownerless replicated door in the shared-visit scene. Register the reliable component `paris.door/1` mapped to `paris.v1.DoorState` with fields `id: string`, `open: bool`, `revision: uint64`. Announce the action name and argument/result descriptors on the world's schema or capability surface. Keep existing worlds compatible through a default empty action registry.
2. The browser receives entity 73 (example) with state `{"id":"grenelle-door","open":false,"revision":"0"}`. The durable object key is the string ID; resolve the current wire entity again from the join snapshot.
3. Send `ActionRequest` with `request_id=41`, `target=73`, `action="paris.door.set/1"`. Argument bytes encode a proposed `paris.v1.DoorSet` containing `id="grenelle-door"`, `open=true`, `expected_revision=0` and a client-operation incarnation persisted across reconnect. Use explicit scalar presence for the requested boolean and expected revision. Reserve monotonically increasing request IDs within an incarnation. Store pending operations before transmission.
4. Authorize the caller from the joined member. Proposed pilot writers are authenticated human players with a stable world identity. Guest identifiers change on reconnect. Agent sessions, observers and bridges can read the public state. Check the current target against the durable ID for new operations. A session incarnation for deduplication spans reconnects; a transient session or avatar ID cannot serve as that key.
5. The authority checks the persisted operation key (world, authenticated principal, incarnation, request ID) and binds it to the semantic arguments, action and durable target. Return the original outcome for a matching duplicate. Reject a reused key with different arguments. For a new operation check expected revision, reject stale requests, and increment only for an actual transition. Atomically store the state and outcome before replying or broadcasting. With bounded retention, persist a replay floor and reject expired keys.
6. The first reply uses `ActionResult{request_id:41,status:OK,result:<DoorState>}` with `open=true, revision=1`. Native and headless receive the same state through reliable replication. A later reply for an earlier operation resolves its pending indicator; the current presentation follows the highest replicated revision. Keep the HTTP fixture as an isolated comparison, with a single authority in the shared visit.

## Acceptance cases for implementation

| Scenario | Observable result |
|---|---|
| Two authenticated clients request opposite states from the same opening revision | Once one commits a change, a later stale operation receives a rejection. A successful no-op keeps its current revision. |
| First open commits; its reply is lost; another client closes; first actor reconnects, resolves the entity and explicitly reconciles the pending open | Retried operation receives the original revision 1. The live state stays closed at revision 2 across both clients and the observer. |
| Restart after commit and before reply | Snapshot and deduplication outcome survive together. An interrupted persist exposes neither change. |
| Same key with changed desired state or target, malformed payload, write by the delegated observer | Rejected. Other viewers observe no change. Independent principals can use the same request ID. |
| Reconnect under both transports and delayed datagrams | Reliable snapshot and subsequent state agree on object ID, openness and revision. The door survives actor departure. |

Implementation owners need to select the durable store and expose authenticated guest status to the world explicitly. The region currently receives member kind, role, controller and owner. The discovery mechanism for world action descriptors also needs a concrete encoding. The study ran the HTTP oracle and replayed the stale retry locally. The proposed Osage wire exchange remains an implementation acceptance target.
