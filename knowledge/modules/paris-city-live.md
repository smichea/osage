---
type: Module
title: Paris live municipal camera
description: Drive a first-person municipal view from controlled walker poses in a shared Paris region.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-live.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: shared
    title: Shared visit session adapter
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/shared.js
  - id: check
    title: Browser movement and context recovery
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-live.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-20T04:33:42Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Follow a player on the [shared ground visit](paris-world.md) in
the [municipal renderer](paris-city-replay.md).

# Concepts

The live host supplies the inventory without a trace directory.
The gateway supplies the controlled actor, manifest digest and
content base through the shared session adapter[^shared].

# Architecture

Bind the atlas to the visit using the [walker frame](../algorithms/paris-walker-frame.md).
Start facing the first route segment. Project the accepted feet
and a point one metre ahead to orient a level camera at eye height
1.65 m. Coalesce SDK updates before animation callbacks. The atlas
uses the same three camera views and pending page logic as replay.

For a visit with doorAcoustics, match the acoustic door ID and
digest against the published door before adding its boxes to the
visit group. Keep the hinge under the yawed frame. Apply the
replicated panel angle only to the moving parts. Hide the assembly
on loss of the matching state. A change requests a repaint and
invalidates cached water reflections even with stationary feet.
The historic moulding kit is disabled for this assembly.

With a connected recipe and an inventory courtyard page, [passage daylight](../algorithms/paris-city-passage-light.md) follows the same panel state on the two textured surfaces.

Set `exposure=passage` to enable [camera adaptation](../algorithms/paris-city-exposure.md) for this combination. It requests frames until the gain settles.

With `walkers=1`, attach the detailed district rigs to the same group.
For the connected passage, apply [visitor daylight](../algorithms/paris-passage-skin.md)
to their skinned materials after the clothing shader.
Anchor the group at the accepted feet. The one-metre sight line
gives the local Lambert grid rotation and horizontal scale. The
animation eye stays in the visit frame so that detail selection,
joint poses and contact shadows share coordinates. D-731 adds
[remote shoe contacts](../algorithms/local-shoe-contacts.md#municipal-paving)
to the textured courtyard paving when walkers are enabled. A remote
update requests a paint even while the local player stands still.
Moving rigs invalidate the stationary river reflection on each paint.

# Interfaces

With a matching Passy route digest, P at Bir-Hakeim selects the
shop walk. A direct link can use `guide=passy`. R at the shops
reverses the stops. The initial grant can be within 0.9 m of the
bridge anchor. Subsequent stops use 0.45 m. Shift-click requests a
running batch. Set `OSAGE_CITY_PASSY=1` for the live browser oracle
and add `OSAGE_CITY_SHOPS=1` to compare the display shader at arrival.
The matched visit supplies [pavement colour](../algorithms/passy-paving.md)
on demand. A page abort cancels the file read independently of the
visit lifetime. The latest regional wetness applies to both pages.
A [separate rain projection](../algorithms/passy-rain-shadow.md)
uses peak regional wind at the route datum through drying.
A [separate daylight projection](../algorithms/passy-block-sun.md)
binds to the visible Passy block page. The street, buildings and
lit convoy materials share its depth texture. A context loss drops
the target so the next paint refits it.
The [upper floor trial](../oracles/paris-city-passy.md#upper-floors)
uses the stationary convoy camera and two additional views.

[Confirmed footfalls](../algorithms/paris-city-footsteps.md) show
local stride cues after joining. Pass the original pending inputs
alongside the acknowledged position for the stride calculation.
Retiring a prefix replaces the array before feedback runs.
When present, the [regional count](../algorithms/paris-stride-evidence.md)
also lets the listener follow confirmed reversals. Use Activer les pas to start
optional audio. Muting retains the visual indicator. Grant loss,
hidden pages and graphics suspension clear pending feedback.

Use `serve-visit.py --city-live INVENTORY --content-dir STORE` with
a built SDK and a matching fixed-walk Paris gateway with the shared
door enabled. Pass the gateway WebSocket URL as the `world` parameter
of `/city.html`. Rejoindre joins anonymously by default. On the dressed
inventory, the visitor can supply a player credential for the displayed
WSS or loopback gateway. The field clears before joining. Within two
metres of the entrance and 75 cm of its elevation, the accepted feet
trigger a door status cue. A writable visitor can click or press E
on the canvas. Pending requests and a scene behind its receipt block
another toggle. The adapter can offer an explicit retry. The server
determines authorization independently of this cue. At either
approach to a closed door the guide keeps its arrow and switches
to “Ouvrez la porte (E)” when opening is available. For observers,
pending receipts and disabled controls it shows “Porte fermée”.
The shared state callback refreshes this instruction even when
the player stands still.

Avancer sends 24
numbered walking inputs. With the canvas focused, left and right
turn by 15 degrees and up restores the starting bearing.

With a connected courtyard and the normal bridge start, append
`&guide=courtyard` to the live URL. The ordered guide shows the
distance and direction to the next turn. Press C on the canvas or
click the orientation button to face it without moving. Each new
walk grant restarts the guide. It follows accepted poses between
paints. Crossing the open door from the street unlocks the final
leg through the covered passage. Crossing back to the street before
arrival restores the doorway cue. The reverse crossing check uses
the same consecutive feet in reverse order even if the latest door
state is missing. Re-entry requires the matching open state again.
Only a position within 0.45 m of the courtyard arrival in the ground
plane completes the guide. Walking away from the itinerary does
not compute a detour. After arrival, press R on the canvas or click
Retour au pont within 0.9 m of the goal to face the passage and
begin the return. The guide retraces the corners to within 0.45 m
of the bridge start using the same walker.
The doorway test start is already beyond the bridge turns.

D-694 adds [continuous input](../algorithms/paris-city-steps.md)
with ZQSD or WASD while the canvas has focus. Hold Shift to run.
Losing focus or graphics clears the held direction.

With the combined S6 inventory, `traffic=passy` enables the
[regional convoy](paris-road-view.md) in walking mode. Start the
pinned region with `--visit-fixed-walk --visit-passy-convoy`.
The [municipal signal trial](../oracles/paris-city-passy.md)
uses `OSAGE_CITY_CONVOY=1` to stop at the kerb. Combine it with
`OSAGE_CITY_PASSY=1` to walk to the shops and back with traffic.
For a [moving encounter](../oracles/paris-city-passy.md#moving-encounter)
also set `OSAGE_CITY_ENCOUNTER=1`. This selects the separate
`--visit-passy-encounter` server plan.
The live [water film](../algorithms/passy-avenue-film.md) follows
the shared visit's onWetness callback even without a convoy. The
callback reports the current sample at registration and subsequent
changes. It requests a paint while a wettable street page is visible.
A second listener requests a paint for each new rainy tick and
the transition to dry weather while the block is visible, unless
motion is reduced. The [shower](../algorithms/passy-shower.md)
binds to the same projection as the paving. On inventories with
[overcast light](../algorithms/paris-overcast.md), a third listener
requests a paint when cloud fraction changes anywhere on the route.
On each traffic draw, pack the [wet road reflection](../algorithms/passy-car-reflections.md)
from the same model transforms and brake colours as the instances.
The [vehicle sun test](../algorithms/passy-car-sun.md) reads these
poses on both wet and dry asphalt without refreshing the block map.
At either kerb the guide reads the indication from the same paint
and asks the visitor to wait if the signal is missing or stale.
Once the accepted disc reaches the lane, the guide points to
the opposite kerb through a phase change. The [regional gate](../algorithms/road-patrol-crossing.md)
decides entry. The municipal adapter uses the visible
avenue for tyre shadows and the optional daylight dome for
[window reflections](../algorithms/road-glass.md). The sound button also enables
[two regional motors](../algorithms/passy-motor.md) in this mode.

# Invariants

Only send another button batch after acknowledgment. Clear the outstanding
cursor on actor replacement. Keep receiving poses during WebGL loss
and disable the controls until the restored draw. Check the existing
WebGL context before drawing, publishing the drawn pose and feeding
a walk update to the local listener. The loss event may still be
queued when a frame or acknowledgement arrives. During the c531a951
loss test the displayed input must stay at 24 as the region reaches
48. The next loss with silent audio enabled must add no cue or attack.
Release the session
and outstanding animation callback on page teardown.

# Knowledge

The [bridge colour comparison](../oracles/paris-road-codecs.md)
uses the initial live camera with the full and colour-only finishes.
All three smaller encodings exceeded the near-field error budget.

From worlds/ville-paris run the isolated Chromium check[^check].

```sh
python3 check-city-walker.py --browser "$SERVER" "$INVENTORY" "$MANIFEST"
```

The test double-clicks, requires exactly 24 inputs applied, compares
canvas captures and loses the context immediately after the next
batch. The displayed cursor stays at 24 while the received cursor
reaches 48. Restoration must display 48 with the same actor and
a rebuilt shadow. Also sample the settled positions after release,
focus loss, graphics loss and a run. Compare all seven poses with
the Python cooker.

Set `OSAGE_CITY_WALKERS=1` for the optional crowd check. With
`measure-frames=1` the browser records skinned draws and compares
the transformed roots to per-point projection. Require a calf
rotation change above 0.001 radians and a populated frame after
WebGL restoration with root errors below one centimetre.

D-697 holds the live eye, animation, contact shadows and mirrored
image fixed while hiding all district roots for a single render.
Require direct pixel changes and exact recovery of the original
RGBA buffer. The optional `OSAGE_CITY_CAPTURE` path saves the restored
frame synchronously before the next SDK update. D-698 checks that the session
loads no Rapier module until a separate local walk starts.

Use `OSAGE_CITY_SHADE=1` for static shadow reception or
`OSAGE_CITY_SHADE=project` on a populated bridge with the
asphalt material for reception and projection. The
[bridge shadow](../algorithms/paris-bridge-shadow.md) keeps
one depth pass per context. The browser check toggles reception
on skinned surfaces, then clears the road casters separately.
D-705 repeats the latter comparison with bridge reception
temporarily disabled on the deck. Check a frozen view with
visible actors in shade and room for projected shadows.
An empty or fully shaded view cannot show both contributions.

With walkers=1 and walker-shadows=project the Passy street and
shop batches share up to sixteen [walker projections](../algorithms/recovery-sun.md).
The [presentation radii](../algorithms/municipal-walker-sun.md)
are selected by the ranked actor's body mesh and applied to
a copy after sampling the bones. The final city eye and world
sun select [offscreen shadows](../algorithms/municipal-walker-sun.md#camera-coverage)
for any slots left after visible rigs.
The street can operate without bridge-shadow or bridge
asphalt. Each selected rig supplies one pose per paint across all
receivers. Release the shared texture on abort. See the [Passy receiver test](../oracles/paris-city-passy.md#municipal-walker-shadows).

Set `OSAGE_CITY_PEER=1` for two independent SDK joins and a
rear-to-front listener turn. Use `OSAGE_CITY_PEER=stereo` for
a right-to-left turn with the independent PCM tap. The latter
checks the sum of squared samples per channel over 9,600 frames
starting at each accepted remote ground command. Both modes
enable the silent local audio check. Muting keeps nearby
indications active until the user disables the checkbox.

# Reuse

The playback host remains available independently. Only the live
host registers the session adapter entry point for the city view.

The optional `--browser --door-peer` check uses a separate arrival
fixture and two WebSocket memberships in one headless tab. Follow the
[footstep recipe](../algorithms/paris-city-footsteps.md) to reproduce
the street listener and court operator. Run the bridge check separately.
The D-712 check turns with the arrow controls and waits for a main
camera repaint after each change. At the same pose it reads the
framebuffer twice with and without the leaf. Require visible coverage
in each phase and greater coverage when closed. Repeat with
`OSAGE_CITY_WALKERS=1` for the shared group. On the dressed inventory,
`OSAGE_CITY_LIGHT_WALK=1` adds a [paired actor rendering check](../algorithms/paris-passage-skin.md#oracle)
at both ends of the passage. Set `OSAGE_CITY_EYE_WALK=1` for the
controlled visitor to walk the route after the peer disconnects.
Add `OSAGE_CITY_DOOR_UI=1` to operate the door from the city page
with the peer observing. Check duplicate clicks, key repeats, the
three confirmed revisions and cue visibility along the walk.
The [exposure test](../algorithms/paris-city-exposure.md#oracle)
compares both exterior views with the covered midpoint.

For D-721 and D-722 use the original connected manifest with the bridge
spawn and a matching inventory cooked with `--courtyard`. Run
`OSAGE_CITY_COURTYARD=1 OSAGE_CITY_GUIDE=1 OSAGE_CITY_DOOR_UI=1 python3 check-city-walker.py --browser --door-peer SERVER INVENTORY_JSON MANIFEST`
from the Paris world directory. This variant uses one member with
the temporary credential. It turns away twice, checks both ways to
face the route, advances through the page, opens the door and stops
at the courtyard arrival. Python checks the sampled feet against
the original waypoints in order, compares the door cue with the
crossing of the closed leaf segment, checks the exit segment and
requires the first batch within 0.45 m of the published arrival.
The projected track length sums the horizontal chords between
batches. Add `OSAGE_CITY_BACKTRACK=1` for D-723 to turn around
in the passage, walk back to the street, close and reopen the door
and re-enter. The test compares cue changes with all three observed
crossings of the finite panel segment.

For D-732 add `OSAGE_CITY_RETURN=1` to the guided walk. The local
test allows a twelve-minute grant for the round trip. It clicks
the return button and checks the same actor, both openings in
reverse order, the return corners and the bridge finish radius.
Add `OSAGE_CITY_RECLOSE=1` to this round trip for D-733. A second
local writer walks from its own spawn to within two metres of the
door and closes it from the street once the first walker reaches
the courtyard. The test checks the peer's receipt, the closed
revision on the city page, the opening instruction, the local
reopening receipt and the restored crossing instruction before
the return crossing.

# Limits

The pilot displays authoritative feet without client prediction.
The group approximation is local. Draw callbacks include reflected
and occluded meshes. Individual visibility, tests with human players, live district
labels, internet hosting and device frame budgets remain open.

[^shared]: The same SDK adapter controls the detailed ground visit.
[^check]: The check runs on SwiftShader with a temporary local region.
