# osage protocol specification

Status: **v0, in use** — spoken by the engine's server, its native and browser clients, the SDKs, agents, bridges and the kart world; still a draft, changed only through the decision log. Design and reasons: [ADR-0002](../design/adr/0002-protocol-v0.md).

| Part | Path | Licence |
|---|---|---|
| Specification text (this folder's Markdown) | `spec/*.md` | [Community Specification License 1.0](../LICENSES/Community-Spec-1.0.txt) |
| Schemas | [`proto/osage/v0/protocol.proto`](proto/osage/v0/protocol.proto), [`proto/osage/math/v1/math.proto`](proto/osage/math/v1/math.proto), [`proto/osage/components/v1/components.proto`](proto/osage/components/v1/components.proto) | Apache-2.0 |

## v0 in one page

- **Transport:** WebTransport over HTTP/3, with WebSocket as the fallback ([D-028](../design/decisions.md#d-028--webtransport-in-v0-one-reliable-stream-datagrams-discovery-on-the-websocket-host)).
  - **WebSocket:** one binary message = one `ClientMessage` or `ServerMessage`; everything is reliable.
  - **WebTransport:** the client opens one bidirectional game stream, which carries the handshake and all default reliable traffic in both directions, each preceded by its length as a protobuf varint (protobuf's length-delimited format; frames longer than 4 MiB end the connection). `StateDatagram`s travel as datagrams — one `ServerMessage` per datagram, a tick's values cut into several datagrams of the same tick when needed — and the client's `Intent`s may too; any other message in a datagram is dropped.
  - **Discovery:** the WebSocket host answers `GET /.well-known/osage/webtransport` with `{"url": "https://host:port/", "certificateHashes": ["<hex SHA-256>", …]}` (404: WebSocket only). The hashes are present only for a self-signed development certificate (valid 14 days, ECDSA P-256), which browsers then accept through `serverCertificateHashes`; a world with a web-PKI certificate announces none.
  - **Losses and order:** datagrams may be lost or reordered. A client keeps, per entity and component type, the tick of the last value applied and ignores older ones; every second (one tick-rate's worth of ticks), a `StateDatagram` carries every volatile value, so a lost value is repaired within a second. The server keeps the latest intent sequence.
  - **Liveness:** a WebTransport peer silent for 10 s has left; both sides send keep-alives every 3 s.
- **Session:** the client sends `Hello` (versions, client info, role, capabilities, credentials, world); the gateway answers `Welcome` (chosen version, session id, identity, server time, world descriptor with `source_offer`, schema bundle).
- **Component types** are announced in the `Welcome` schema bundle: a `FileDescriptorSet` plus a table mapping compact ids to names such as `osage.transform/1` and message types such as `osage.components.v1.Transform`. A `Component` on the wire is that id plus the encoded message. Each type carries a `description` — for an intent, what sending it does — so that people and AI agents can act in a world they have never seen. The core types come first; a world module's own types (D-030) follow.
- **Replication:** `EntityEnter` (entity + all its components), `EntityLeave`, `ComponentChanged` (reliable, discrete types), `StateDatagram` (volatile types, latest value wins).
- **Client input:** `Intent` for controlled entities, `ActionRequest` → `ActionResult` (never replayed automatically; may be `PENDING_APPROVAL`).
- **Core component types (v1):** `osage.transform/1` (volatile), `osage.content_ref/1` (built-in shapes `osage:builtin/cube` and `osage:builtin/avatar`, glTF, 3D Tiles, splats), `osage.controller/1` (human, agent or system).
- **Avatars:** a `player` session gets an avatar entity whose `osage.controller/1` carries the session's `per_world_id`; the client moves it with `Intent` messages of type `osage.move_intent/1` (a direction; the server clamps it and stops the avatar when intents stop arriving for 0.5 s). Other sessions see it enter, move and leave.
- **Identity defaults in State.** A reader may set `Hello.capabilities.state_identity_defaults`. Only for that reader, the sender may omit exact identity rotation and unit scale independently in an `osage.transform/1` value inside State. Translation must be present. The reader fills absent rotation with (0, 0, 0, 1) and absent scale with (1, 1, 1) before applying the value. Each sample is absolute, including after a prior non-unit scale or a lost packet. An explicitly present zero vector stays zero. Full values always remain valid. No Welcome acknowledgement is required. This offer leaves snapshots, reliable component changes and TimedTransform unchanged.
- **Reliable snapshots.** A client sets `Hello.capabilities.snapshot_tick_floor` when it supports an inclusive per-entity simulation tick on `EntityEnter`. A capable region stamps the complete snapshot with the latest tick whose world step it includes. A join during tick N receives existing entities through N−1. Entities first announced after the world step carry N. The gateway includes the optional field only for a client that offered it. Presence on the snapshot confirms support end to end. A present zero is a valid floor. Missing fields retain v0 behavior.
- While the entity is in scope, discard state at or below the snapshot floor, including values for types missing from that snapshot. A subsequent reliable snapshot drops older values and retains per-component data already received from later ticks. Ignore snapshots older than the current floor. Leaving scope clears the entity's clocks. A new session starts with an empty replica.
- **Version string:** `"0.1"`.

## Credentials (v0)

**Identity** (`Credentials.verifiable_presentation`, D-013): a W3C Verifiable Credential 2.0 secured as a compact JWS with ES256 (`typ: vc+jwt`, `kid` naming the issuer's key). Required claims: `iss` (an issuer the world trusts), `aud` (the world name), `exp` (at most one hour after `iat`), `sub` and `credentialSubject.id` (the **per-world identifier** — a pairwise pseudonym, never a civil identity), `credentialSubject.assuranceLevel` (`A1`, `A2` or `A3`). Each world lists the issuers and public keys it trusts.

*Known limit of v0:* the credential is a short-lived bearer token bound to one world; holder binding (a presentation signed with the holder's key, OpenID4VP) comes next.

**Agents** (`Credentials.delegation`, design/01 §3): a human session whose privileges include `run_agents` sends `ActionRequest { action: "osage.delegate_agent" }`; the `ActionResult.result` is a delegation token the world signed, naming the responsible human and an expiry. The agent joins with role `agent` and that token. Its entities carry `osage.controller/1` with kind `agent` and the responsible human's `per_world_id`. The world limits agents per responsible human.

**Gateway refusals:** `UNAUTHENTICATED` (credential invalid, expired, wrong world or untrusted issuer), `DUPLICATE_SESSION` (the identity is already connected), `SANCTIONED` (the identity, or an agent's responsible human, is sanctioned in this world), `QUOTA` (e.g. too many agents for one human).

**Bridges** (`Credentials.bridge`, design/02): a human with an account (A1) sends `ActionRequest { action: "osage.delegate_bridge" }` and gives the token to a bridge, which joins with role `bridge`. Only bridges send `DeviceState`; the world accepts only `osage.device/1`, `osage.measurements/1` (provisional, opendevicedb#33), `osage.transform/1` and `osage.content_ref/1` on devices, records the **authenticated** owner and bridge in `osage.device/1` whatever the bridge claims, and removes the devices when their bridge leaves. Every function is `READ_ONLY` in phase 1 (D-009).

**Acting on devices** (design/02 M2–M4, D-009): a participant sends `ActionRequest { action: "osage.device.set", target: <device entity>, arguments: osage.components.v1.DeviceSet { function, value } }`. The world reads the function's risk class in the device's `osage.device/1`: `PRE_APPROVED` → relayed to the bridge as a `DeviceCommand`; `GATED` → `PENDING_APPROVAL` (approval receipts are not in v0); `READ_ONLY`, `FORBIDDEN`, `ON_SITE_OPERATOR` or unknown → `REJECTED`. The bridge answers with `DeviceCommandResult` after checking **locally** its own declared class and the allowed range of values (it may still refuse); the world relays it as the `ActionResult`. No answer within 5 s, or the bridge leaving, gives `UNKNOWN` — never retried automatically. When its world link ends, a bridge puts every device in its safe state.

**Privileges by level** (default policy of D-006, changeable per world): A0 `visit`; A1 adds `persist`; A2 adds `trade`, `own`, `ranked`, `run_agents`; A3 adds `withdraw`, `moderate`, `vouch`.

## Replica conformance example

The Rust and TypeScript tests read the same serialized server messages. Each step specifies the events to deliver, all visible entities and component values, and the latest datagram tick. A new Welcome starts a fresh replica. The trace covers delayed datagrams across spatial exit, re-entry, component removal and permission revocation, then reuses an entity ID in a new session. [Snapshot tick trace](examples/replica-tick-floor.json)

```sh
cargo test -p osage-sdk --test replica_trace
npm test -w @osage/sdk
```

### Optional independent reliable component stream

A WebTransport reader can request discrete component types by name in `Hello.capabilities.independent_components`. The gateway selects nonvolatile types in its advertised schema and returns their session-local IDs in `Welcome.independent_components`. On WebSocket the accepted list is empty. When a type is requested for both independent delivery and suffix encoding, independent delivery takes precedence on WebTransport. An accepted independent type always carries its complete component bytes. The game stream retains every full admission snapshot, including these components. A connection with no accepted independent types keeps its original wire format.

With a nonempty selection, the gateway opens one server-initiated unidirectional WebTransport stream on this connection. Its records are varint-length-prefixed `IndependentComponent` messages. Both application streams use the same 4 MiB maximum frame size. On this stream `change` is an ordinary absolute `ComponentChanged`, including removals, and keeps the exact authoritative component contents. For each matching change of an admitted entity, the sender emits one independent record. `enter` is the ordinal of that entity’s latest `EntityEnter` among **all** game-stream entries on this connection, starting at one. `sequence` starts at one and increments for each independent record. The sender ignores selected component changes before admission or after leave. A fresh connection starts both counters from zero.

Apply a record only after the matching game-stream snapshot has been applied and only while that admission remains current. Buffer future admissions within a finite budget. Drop retired admissions and duplicate sequence numbers. A skipped sequence, unnegotiated type, conflicting entry identity, selected change received on the game stream or exhausted backlog invalidates the connection. A full replacement snapshot creates a fresh admission even for an already visible entity. Application score revisions and ownership epochs remain inside their world-defined values. There is no cross-stream order relative to unrelated updates or action replies. Both streams still share QUIC congestion control. [Decision D-268](../design/decisions.md#d-268--negotiate-an-independent-webtransport-stream-for-selected-reliable-components)

### Optional mirror Transform projection

A client implementing `osage.components.v1.TimedTransform` can offer one reliable source type name in `Hello.capabilities.projected_transform_source`, together with snapshot tick floors. A compatible gateway returns its schema ID in `Welcome.projected_transform_source`. Zero retains the ordinary stream. Suffix or independent delivery of this same type takes precedence. Negotiation applies to one connection and starts again on reconnect.

A reliable, absolute `ComponentChanged` with `projects_transform=true` supplies both the source component and the generic Transform on that entity at the tick encoded in its value. Decode the complete timed pose with finite translation, quaternion and scale, expanding absent scale to (1, 1, 1). Apply Transform using the same per-entity snapshot and per-component tick floors as a state datagram. A missing or malformed pose supplies no Transform. An unmarked change, removal, or snapshot never synthesizes one. Every entry/re-entry snapshot retains its full components. The State tick still travels if its final value was omitted.

The source world marks presentation-only mirrors. The region certifies each change against the authoritative Transform bytes and the recipient's ordinary selected State set at that exact tick. The gateway suppresses only the corresponding value after matching its entity, type, tick and bytes. Selection still charges the ordinary budget. Controlled movement acknowledgments and other volatile state retain their ordinary lanes. Paris enables this for remote sporting walkers, excluding local walkers, gates and world markers.

### Optional reliable component suffixes

A receiver can list reliable component names in `Hello.capabilities.suffix_components`. The gateway returns the chosen reliable type IDs in `Welcome.suffix_components` for that connection. An empty list in either direction retains absolute messages. The regional simulation continues to emit absolute component values.

Each connection starts with an empty dictionary keyed by entity and negotiated type. Before every reliable `EntityEnter`, clear that entity’s dictionary, then remember eligible snapshot values in their transmitted order. Every snapshot stays absolute. Clear all entries for an `EntityLeave`, or the affected entry for a component removal. Only ordered reliable deliveries update the dictionary. A scoped gateway applies its output purges before computing suffixes. Volatile datagrams never establish a base.

A `ComponentSuffix` stands for one ordinary component change. Append its positive `suffix_bytes` count of trailing bytes from the previous value to its literal `prefix` and store the reconstructed bytes. Readers process this on receipt, before frame selection or rendering. The sender uses this encoding only when its complete protobuf envelope is shorter. Differences anywhere in the current authoritative value, including a changed epoch, remain exact.

Both endpoints retain at most 1,024 keys of up to 1,024 bytes each. Receiving a larger absolute value removes that key. With a full dictionary, update existing keys and skip new keys until space is available. A missing base, zero or excessive suffix size, or reconstructed size above 1,024 bytes ends the usable stream. A new connection negotiates and builds its own dictionary.
