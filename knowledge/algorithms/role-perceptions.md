---
type: Algorithm
title: Perceptions between role updates
description: Recover a role's transient inputs over complete committed ticks without disclosing other sessions' histories.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/perceptions.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [communication, privacy, region, replay]
sources:
  - id: bevy
    title: Bevy 0.18.1 Messages documentation
    resource: https://docs.rs/bevy_ecs/0.18.1/bevy_ecs/message/struct.Messages.html
  - id: consumer
    title: Apache Kafka consumer position
    resource: https://kafka.apache.org/41/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A player who reads the current state after two updates may find the
latest account in the [briefing](role-briefing.md) and never hear
the earlier statement, an unfamiliar word or the correction itself.

# Idea

Short-lived message buffers[^bevy] work for readers that keep up.
Use the next unread position[^consumer] in the existing private run
for readers at independent cadences. Project only the permitted part
of the interval spent controlling the role.

# Method

A [host](../modules/scenario-host.md) assignment owns a shared
allocation containing the first permitted offset. An in-process
cursor refers to that exact allocation and to its next unread cut.
A matching tick, actor or session cannot replace the allocation.
Require a committed assignment on every read. Limit a page to a
positive number of complete scenario ticks, stop at the current cut
and return a new cursor including any silent interval.

Within a tick the sound and interpretation lists are both in delivery
order. Merge them by private signal ID. Return an audible form once
with the listener's own answer only if it was admitted. Return an
admitted direct message independently of speech. An admitted
answer can include a [name expressly cited](citing-an-account.md)
to this listener. Then append each
[heard question](asking.md) for this person with its asker and topic.
Append admitted sights in observation order. A visible but superseded report has no
observation support and supplies no new sight in this projection.

# Invariants

* No signal or report identifiers, rejected meanings, missed
  opportunities, private source material or hidden future inputs
  appear on the page. A form can be audible without an answer.
* Page reads cannot drive a role or change a decision. A retry can
  see more ticks after the writer advances. The included prefix
  remains unchanged. Advance a cursor only after accepting the page.
* Replacement, release or a new branch requires a new cursor.
  Earlier private knowledge can still inform a fresh briefing.

# Cost

A separate [author comparison](observer-comparison.md) can project
the first changed perception for each role in a pair of histories.

One shared offset per assignment. A single query scans its requested
ticks and their sounds, interpretations, questions and sight attempts. It uses
one ordered support lookup per relevant visible sight. Result space
is proportional to the number of projected inputs. There is no
duplicate event queue per seat.

# Failure modes

The tick budget cannot bound the number of inputs in one burst.
Use [partial batches](perception-batches.md) to limit the number
of addressed inputs. Adapters keep each response private and choose
a suitable payload budget before sending it. A disconnected player cannot fetch
an earlier controller's events, even with the same session ID. An
unaccepted last page can be lost when an assignment ends.

# Alternatives

[Impact snapshots](road-impact-snapshots.md) use a short history to
recover recent onsets. A delayed narrative may remain meaningful
beyond that history. For overlapping windows,
[share the scan](shared-perception-pages.md) across the readers.
A snapshot of active claims suffices for a
handover when no prior speech should be played.

# Oracle

Run `cargo test -p osage-scenario --test perceptions` for 4,096
interleavings of sounds, private messages, unknown forms and rejections.
Run `cargo test -p osage-server --lib scenario::tests::perceptions`
for 15 combinations of polling and region cadence. The five perceived
inputs and all 130 authority commits agreed across the schedules.
Other tests cover silence, late polling, retries, replacement and
parallel writers at the same tick.

# Reuse

Ask `ScenarioHost::perceptions` using the assigned session, no cursor
on its first read and a nonzero tick budget. Keep the returned cursor
on the world side. The page carries neither a transport contract nor
a promise that the client has received the data.

[^bevy]: Bevy message updates and reader retention.
[^consumer]: Kafka consumer position and the next unread record.
