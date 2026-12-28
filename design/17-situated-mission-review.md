<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Review of the situated mission prototype

On 20 December 2026 four independent, read-only Claude Code reviews
examined [authoring](14-experience-compiler.md), the dated world,
individual decisions and replay. The reviewers proposed counterexamples.
The changes below follow a separate check against the intended semantics.
A suggestion to reject an input sometimes exposed two legitimate uses
that the report or the model needed to distinguish.

## Findings and checks

The decision numbers refer to the [decision log](decisions.md).
Each check links to a regression test in the shared engine.

| Review | Counterexample | Resolution | Check |
| --- | --- | --- | --- |
| Dated world | Choosing between two accounts in one year invalidates unrelated dates. | D-917 scopes a choice to one period and precision. A common choice remains strict. | [Four periods](../crates/osage-scenario/tests/planning.rs) |
| Dated world | A wall or a moving platform loses its evidence. | D-922 requires evidence of removal to omit a wall. D-935 admits a replacement trajectory or documented absence of the whole group. Unsupported motion still blocks the reading. | [Wall](../crates/osage-scenario/tests/dated_barriers.rs) and [trajectory](../crates/osage-scenario/tests/dated_motion.rs) |
| Dated world | An arbitrary caption replaces the place and date. | D-923 reports the actual binding separately and preserves the original source expression only for its own period. | [Misleading caption](../crates/osage-scenario/tests/planning.rs) |
| Decisions | A player gives up control after receiving information in transit. | D-918 retains unhandled reports and rechecks them on release. A deliberate answer consumes the pending response. | [Controlled trip](../crates/osage-scenario/tests/authoring.rs) |
| Decisions | A person is already where the first goal requires them to be. | D-918 retires the location goal without fabricating an arrival or satisfying a delivery. | [Two goals](../crates/osage-scenario/tests/authoring.rs) |
| Decisions | An old message wakes someone even after a newer account expired. | D-921 remembers the latest revision seen from this speaker on this topic. Equal revisions may disagree. D-934 adds an explicit mode for statements that update an account in send order. | [Late statements](../crates/osage-scenario/tests/report_audit.rs) and [corrections](../crates/osage-scenario/tests/corrections.rs) |
| Decisions | Ignoring a statement creates an apparent observation. | D-921 distinguishes hearing a sound, interpreting a claim and accepting it as evidence. | [Ignored and untrusted statements](../crates/osage-scenario/tests/report_audit.rs) |
| Authoring | A previous source decision is invisible in a new proposal. | D-919 keeps the documentary decision visible alongside the rejected alternatives. It clears the choice of experience. | [Documentary choice](../crates/osage-scenario/tests/questions.rs) |
| Authoring | The deadline changes between inspection and approval. | D-919 offers a saved proposal. Approval checks its inputs again. A one-step selection only covers the current inputs. | [Changed product](../crates/osage-scenario/tests/integrity.rs) |
| Authoring | One alias stands for both commanders. | D-919 rejects a repeated normalized cue within a question. Separate questions may share it. | [Ambiguous names](../crates/osage-scenario/tests/questions.rs) |
| Replay | Numbering actors changes which arrival is strictly earlier. | D-924 groups simultaneous facts by phase. A peer cannot satisfy a prerequisite in the same group. | [Independent group scan](../crates/osage-mission/src/tests.rs) |
| Replay | An unrelated event renumbers all subsequent witnesses. | D-920 compares facts and times between branches. Changes of verdict are listed separately. | [Shifted and reused IDs](../crates/osage-scenario/tests/proof_comparison.rs) |
| Replay | Missing an interior deadline appears one tick late. | D-925 evaluates all evidence at the last admissible tick and then expires the unmet goal. | [Window boundary](../crates/osage-scenario/tests/scheduling.rs) |

A further question concerned two plans of one site under the same name.
D-933 gives the drawing its own dated claim. The [relay control](../crates/osage-scenario/tests/site_editions.rs)
isolates a change of position while identity, road, cast and message
remain fixed. A missing measurement cannot choose another plan.

## From the findings to a decision

The following exercises use the same authoring contracts. The
settings and timings are invented. The tests concern the shared
engine.

| What the author supplies | What the authority computes | Where to inspect it |
| --- | --- | --- |
| Candidate views, two courses and a limit on the watch | First usable sight and time of the listener's first report | [Lookout](15-authoring-prototype.md#when-the-lookout-chooses-to-look) |
| Directional contact, competing obligations, two independent readings and a possible delay | Whether to ask, when to wait and which errand to start | [Workshop](15-authoring-prototype.md#asking-for-another-account) |
| One ship, one moving deck and a passage with a maximum gap | Whether the person can complete the crossing and still change a decision before leaving | [Passenger](15-authoring-prototype.md#when-a-passenger-changes-plans-on-the-quay) |
| A return obligation, a decision to stay and an independently moving recipient | When the two people can meet, when custody changes and which other errand can still be done | [Late recipient](15-authoring-prototype.md#wait-for-a-late-recipient) and [priority decision](15-authoring-prototype.md#decide-when-to-stop-waiting) |
| A deadline and two alternative intentions for the same person | Whether a handover or an expired wait selects the intended errand and still leaves the controller time to act | [Personal contingencies](15-authoring-prototype.md#choose-an-errand-after-an-appointment) |
| The carrier's interpretation of a return, a channel and a reader's response table | A lost instruction at 1 changes the carrier's account at 7. The reader first sees a difference at 10 and reaches another desk at 12. | [Reporting a result](15-authoring-prototype.md#report-the-result-of-an-errand) |
| Two possible appointments, a decision time and one handover objective | Whether the person can choose correctly from the inputs received so far | [Participant strategy](15-authoring-prototype.md#can-one-participant-solve-both-versions) |
| Two input streams for the same revision and duration | First changed input per observer, first changed event, witness and verdict | [Replay comparison](../knowledge/algorithms/observer-comparison.md) |

## What the tests establish

1. **Assembly** connects six libraries. A draft can fail before play
   because of a missing source, impossible journey or unavailable
   producer. A successful build alone says little about feasibility.
2. **Private knowledge** distinguishes the observer, interpreter and
   recipient. [Personal checks](../knowledge/algorithms/personal-checks.md)
   can change an action while a report remains disputed. These are
   explicit, inspectable policies. They have no validation as models
   of named historical individuals.
3. **Replay** restores and branches private runs. The [server tests](../crates/osage-server/src/scenario/tests.rs)
   exercise role replacement, delayed information and arrival times
   in process. [Two live SDK sessions](15-authoring-prototype.md#participate-through-the-rust-sdk)
   exercise the assignment boundary through a local gateway. An observer
   repeating the player's requests receives no private page.
   [Two assigned players](15-authoring-prototype.md#ask-another-player-and-act-on-the-reply)
   can cause an arrival by asking and answering. Replaying without
   the question removes the evidence supporting that trip. The
   [same witness](15-authoring-prototype.md#let-a-witness-choose-another-account)
   can give a different account with the original belief intact.
   A listener with identical words and prior evidence receives
   the same observations and advice under either intention.
   If a speaker [asks for confirmation](15-authoring-prototype.md#check-a-report-before-answering),
   losing one private answer prevents the listener's trip. Repeating
   a stated origin has the same effect on the listener even though
   the speaker heard a second account. A [further comparison](15-authoring-prototype.md#cite-a-source-at-the-time-of-speaking)
   holds the direct sender, words and delivery tick constant.
   The listener's first changed perception is the cited name at
   tick 4. Only one version yields a trip to desk 2. A
   [seat replacement test](../crates/osage-server/src/scenario/tests/channel.rs)
   preserves the current citation for the replacement while keeping
   the previous user's messages private. The
   [512-role check](../knowledge/algorithms/player-questions.md)
   exercises delivery and duplicate suppression in one process.
   It leaves network latency and frame pacing unmeasured. Earlier
   private archives and saved proposals bound to the first two adapters
   need their original adapter or a new run and review.
4. **Transfer** uses [five questions](../crates/osage-scenario/tests/questions.rs)
   and a [station](../crates/osage-scenario/tests/connection.rs).
   Seven of ten proposed readings build. Two later landfall readings
   lack positions and a first visit has no established date.
   The remaining layouts, dialogue and policies are experimental controls.
   The [archive matrix](../crates/osage-scenario/tests/questions.rs)
   covers every resumable position in all seven builds, including
   the empty prefixes. Each of the 188 restores recovers the same
   state and ordered events. A fresh writer with identical inputs
   then reaches the original ending. All 1,128 attempts to load a
   prefix against one of the other six packages are refused.
5. **Device tiers** remain open. The [512-person CPU comparison](../knowledge/algorithms/scenario-schedule.md)
   measures the authority. [Perception tests](../crates/osage-server/src/scenario/tests/perceptions.rs)
   verify equal inputs at different polling frequencies and preserve
   privacy on handover. The [delay control](15-authoring-prototype.md#how-much-delay-can-the-player-tolerate)
   gives a maximum simulated observation delay for one finite menu.
   [Bounded batches](../knowledge/algorithms/perception-batches.md)
   cap the records a viewer receives in one call. The
   [state retention control](../knowledge/algorithms/search-state-retention.md)
   measures the author's memory and computation on two 512-person builds.
   [Addressed delivery](../knowledge/algorithms/role-delivery.md) verifies
   equal observations and all commits at two polling schedules for
   advertised tiers T1 and T4. Eight ticks of polling delay matter
   when the deadline moves earlier. A [waiting reader](15-authoring-prototype.md#react-before-the-next-routine-read)
   at T1 now receives the same cue on the same simulated tick as the
   frequent reader at T4. Both succeed in the shorter window. The
   [crowd control](../knowledge/algorithms/role-watch.md) checks
   512 assigned listeners, including a change private to one of them.
   The deterministic socket test fixes input cutoffs. A separate
   [paced run](15-authoring-prototype.md#measure-the-time-to-act-on-an-independent-clock)
   measures the time from cue to receipt, order and acknowledgement
   on loopback. A [browser participant](15-authoring-prototype.md#compare-drawing-and-control-under-load)
   keeps the command available during a long draw. The
   [worker comparison](../knowledge/algorithms/latest-frame.md)
   measures the deadline, frame intervals, scene age and memory
   with a software canvas. A [walking crowd](../knowledge/oracles/walking-crowd.md)
   adds 512 independently phased skeletons while one participant acts.
   Human interaction, scanout and different physical devices remain open.

For reproduction start with the [local guide](15-authoring-prototype.md)
and [library workflow](16-experience-library.md). The project uses no
external model calls for compilation or simulation.

## Follow-up review of the engine

On 20 December a further four read-only Claude Code reviews examined
dated plans, the decision to wait, private delivery and the browser
renderer. The first dated-world session ended before submitting a
report. Its replacement checked the specific fix and both resolvers.
The independent checks below separate code already corrected during
review from additional cases proposed by the readers.

| Area | Finding checked | Evidence and scope |
| --- | --- | --- |
| Dated plan | An active place identity could select an unqualified drawing while an explicit plan still referred to an earlier identity. | [D-967](adr/967-selected-site-edition.md) rejects the substitution. The [recipe test](../crates/osage-scenario/tests/site_editions.rs) rejects it in both the planner and explicit compiler, then repairs the link and checks the retained evidence. The error reports the selected assertion and candidate site. |
| Personal knowledge | The reviewer saw the corrected two-time forecast. No separate defect was confirmed for goals opening in the future. | [D-968](adr/968-forecast-information.md) checks the earlier implementation against histories cut at decision time. Of 240 comparisons, 79 differed before the change and none after. The test includes a future contradiction, renewal and temporary revision. |
| Private delivery | Counting events across [several pages](adr/966-simultaneous-observations.md) protects client capacity. A server with a high observation count could still produce more than 64 KiB on every attempt. | The old server test required the world to lower the count after failure. [D-969](adr/969-byte-bounded-perceptions.md) reprojects a smaller prefix and keeps the accepted receipt on failure. A single oversized situation is still indivisible. |
| Browser presentation | A non-identity binding was only rejected by the fixture. The comparison also omitted tangent-space normals and replaced a material without restoring it. | [The shared batch](../packages/client-three/src/skin-instances.ts) rejects unsupported bindings. The [comparison](../packages/client-three/bench/inspect-bodies.mjs) tests a translated binding and a non-flat normal map, then restores each material before disposal. The rendering path supplies no movement or decision evidence. |
