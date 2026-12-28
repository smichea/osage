// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! In-process host for an authored scenario inside a single region.
//!
//! The world installs [ScenarioHost] as a resource. In
//! [crate::world::RegionSet::World], process membership, authorize and
//! decode world actions, then call [ScenarioHost::step] exactly once.
//! Worlds can also register [channel::ACTIONS] and use
//! [ScenarioHost::exchange] in place of a direct step.

mod body;
pub use body::BodyTrack;
pub mod channel;
use channel::PlayerCommand;

use crate::world::{Joined, Left, SessionKind, Tick, WorldAction};
use bevy::prelude::Resource;
use osage_proto::v0::Role;
use osage_scenario::{
    Control, Frame, Order, Package, Perception, PerceptionOffset, Refusal, RoleView, Statement,
    minds::{Belief, Briefing},
    role_view,
    run::{Run, RunError},
};
use std::collections::BTreeMap;
use std::num::NonZeroUsize;
use std::sync::Arc;

/// Private to the world adapter. A cursor has no authority of its own.
/// Retain it only after accepting all events from the previous page.
#[derive(Clone)]
pub struct PerceptionCursor {
    assignment: Arc<usize>,
    next: usize,
}

/// Private to the world adapter. This cursor can also be inside
/// a committed tick, so it cannot be used with complete-tick reads.
#[derive(Clone)]
pub struct PerceptionBatchCursor {
    position: PerceptionCursor,
    within: Option<PerceptionOffset>,
}

/// Events for one authorized role only. Never forward the cursor.
pub struct PerceptionBatch {
    pub events: Vec<Perception>,
    pub next: PerceptionBatchCursor,
    /// Another batch can advance within the current committed prefix.
    pub more: bool,
}

impl PerceptionBatch {
    /// If true the last returned tick has more inputs for this player.
    /// Buffer its unfinished suffix before presenting it as simultaneous.
    pub fn partial_tick(&self) -> bool {
        self.next.within.is_some()
    }
}

pub struct PerceptionPage {
    pub events: Vec<Perception>,
    pub next: PerceptionCursor,
    /// There were more committed ticks at the time of this read.
    pub more: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Resolution {
    pub session: u64,
    pub request_id: u64,
    /// The instruction was admitted. Arrival, contact, understanding
    /// and acceptance remain separate world events.
    pub result: Result<(), Refusal>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Admission {
    Queued,
    Resolved(Resolution),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Rejection {
    Ineligible,
    Unavailable,
    AlreadyAssigned,
    Busy,
    ConflictingRequest,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum HostError {
    UnsupportedRate,
    ReplayOnly,
    DiscontinuousClock,
    Simulation(RunError<String>),
}

struct Seat {
    actor: u64,
    active: bool,
    /// The first permitted journal offset. Allocation identity distinguishes
    /// even two simultaneous assignments at the same cut on different runs.
    first: Arc<usize>,
    delivery: Option<channel::Delivery>,
    pending: Option<(u64, PlayerCommand)>,
    completed: BTreeMap<u64, (PlayerCommand, Resolution)>,
}

impl Seat {
    fn statement(&self, claim: channel::Tell) -> Statement {
        let channel::Tell { recipient, topic, value } = claim;
        Statement { actor: self.actor, recipient, topic, value }
    }

    fn contradiction(&self, claim: channel::Contradict) -> osage_scenario::Contradiction {
        let channel::Contradict { recipient, topic, believed, said } = claim;
        osage_scenario::Contradiction { actor: self.actor, recipient, topic, believed, said }
    }

    fn question(&self, request: channel::Ask) -> osage_scenario::Ask {
        let channel::Ask { recipient, topic, commitment } = request;
        osage_scenario::Ask { actor: self.actor, recipient, topic, commitment }
    }
}

#[derive(Resource)]
pub struct ScenarioHost {
    run: Run<Package>,
    region_hz: u64,
    phase: u64,
    previous: Option<u64>,
    body_origin: Arc<()>,
    seats: BTreeMap<u64, Seat>,
    watches: BTreeMap<u64, channel::Watch>,
}

impl ScenarioHost {
    /// The first region update runs the next scenario tick. The region
    /// must run at least as fast as the scenario. Neither rate depends on
    /// wall time, render cadence or the joining device.
    pub fn new(run: Run<Package>, region_hz: u32) -> Result<Self, HostError> {
        if run.is_replay() {
            return Err(HostError::ReplayOnly);
        }
        let local = run.model().ticks_per_second();
        let phase = region_hz.checked_sub(local).ok_or(HostError::UnsupportedRate)?;
        Ok(Self {
            run,
            region_hz: u64::from(region_hz),
            phase: u64::from(phase),
            previous: None,
            body_origin: Arc::new(()),
            seats: BTreeMap::new(),
            watches: BTreeMap::new(),
        })
    }

    /// Privileged, includes hidden state. Never publish this as a view.
    pub fn run(&self) -> &Run<Package> {
        &self.run
    }

    /// The world chooses and authorizes the role. The session can neither
    /// claim another actor by ID nor borrow an internal policy's authority.
    pub fn assign_player(&mut self, joined: &Joined, actor: u64) -> Result<(), Rejection> {
        if joined.kind != SessionKind::Human || joined.role != Role::Player {
            return Err(Rejection::Ineligible);
        }
        if self.run.state().next_tick() >= self.run.model().duration()
            || !self.run.model().playable(actor, self.run.state().next_tick())
        {
            return Err(Rejection::Unavailable);
        }
        if self.seats.contains_key(&joined.session) || self.seats.values().any(|s| s.actor == actor) {
            return Err(Rejection::AlreadyAssigned);
        }
        self.watches.remove(&joined.session);
        self.seats.insert(
            joined.session,
            Seat {
                actor,
                active: false,
                first: Arc::new(self.run.cut()),
                delivery: None,
                pending: None,
                completed: BTreeMap::new(),
            },
        );
        Ok(())
    }

    /// Delivery and the next control transition use the live roster.
    /// No pending order or request ID passes to the next occupant.
    pub fn leave(&mut self, left: &Left) {
        self.seats.remove(&left.session);
        self.watches.remove(&left.session);
    }

    /// Submit an authorized destination decoded by the world. The world
    /// owns its wire format. Reusing the request key requires an identical
    /// destination and purpose. The cache lasts for the session's assignment.
    pub fn order(&mut self, action: &WorldAction, destination: u64) -> Result<Admission, Rejection> {
        self.admit(action, destination, None, None)
    }

    /// Deliberately pursue a response from this player's current briefing.
    /// New evidence may still invalidate the choice before execution.
    pub fn pursue(&mut self, action: &WorldAction, destination: u64, goal: u64) -> Result<Admission, Rejection> {
        self.admit(action, destination, Some(goal), None)
    }

    /// Replace only this role's current wait. Selecting the origin
    /// means staying. Never disclose a route or a future departure.
    pub fn change_wait(
        &mut self,
        action: &WorldAction,
        began: u64,
        destination: u64,
        goal: Option<u64>,
    ) -> Result<Admission, Rejection> {
        self.admit(action, destination, goal, Some(began))
    }

    /// Try to convey a claim authorized by the world. The speaker
    /// comes only from the assignment. Shares the movement request slot.
    pub fn tell(&mut self, action: &WorldAction, claim: channel::Tell) -> Result<Admission, Rejection> {
        self.submit(action, PlayerCommand::Tell(claim))
    }

    /// Attempt a world-authorized alternative on the same instruction slot.
    pub fn contradict(&mut self, action: &WorldAction, claim: channel::Contradict) -> Result<Admission, Rejection> {
        self.submit(action, PlayerCommand::Contradict(claim))
    }

    /// Try once to ask about missing information. The world must have
    /// authorized the addressee and topic for the assigned role.
    pub fn ask(&mut self, action: &WorldAction, request: channel::Ask) -> Result<Admission, Rejection> {
        self.submit(action, PlayerCommand::Ask(request))
    }

    fn admit(
        &mut self,
        action: &WorldAction,
        destination: u64,
        pursue: Option<u64>,
        replace_wait: Option<u64>,
    ) -> Result<Admission, Rejection> {
        self.submit(
            action,
            PlayerCommand::Choose(channel::Choice { destination, commitment: pursue, replace_since: replace_wait }),
        )
    }

    fn submit(&mut self, action: &WorldAction, instruction: PlayerCommand) -> Result<Admission, Rejection> {
        if action.kind != SessionKind::Human || action.role != Role::Player {
            return Err(Rejection::Ineligible);
        }
        let seat = self.seats.get_mut(&action.session).ok_or(Rejection::Ineligible)?;
        let now = self.run.state().next_tick();
        // Expiry during play revokes the seat. At the end of the run the
        // final seat remains available for reads and completed retries.
        if now < self.run.model().duration() && !self.run.model().playable(seat.actor, now) {
            return Err(Rejection::Unavailable);
        }
        let key = action.request.request_id;
        if let Some(&(previous, result)) = seat.completed.get(&key) {
            return if previous == instruction {
                Ok(Admission::Resolved(result))
            } else {
                Err(Rejection::ConflictingRequest)
            };
        }
        if now >= self.run.model().duration() {
            return Err(Rejection::Unavailable);
        }
        if let Some((id, previous)) = seat.pending {
            if id != key {
                return Err(Rejection::Busy);
            }
            if previous != instruction {
                return Err(Rejection::ConflictingRequest);
            }
            return Ok(Admission::Queued);
        }
        match instruction {
            PlayerCommand::Choose(order) => {
                if let Some(began) = order.replace_since
                    && (!seat.active || role_view(&self.run, seat.actor).and_then(|v| v.waiting_since) != Some(began))
                {
                    return Err(Rejection::Unavailable);
                }
                if let Some(goal) = order.commitment
                    && (!seat.active || !osage_scenario::can_pursue(&self.run, seat.actor, order.destination, goal))
                {
                    return Err(Rejection::Unavailable);
                }
            }
            PlayerCommand::Tell(claim) => {
                if !seat.active || !seat.statement(claim).supported_by(self.run.state()) {
                    return Err(Rejection::Unavailable);
                }
            }
            PlayerCommand::Contradict(claim) => {
                if !seat.active || !seat.contradiction(claim).supported_by(self.run.state()) {
                    return Err(Rejection::Unavailable);
                }
            }
            PlayerCommand::Ask(request) => {
                if !seat.active || !self.run.model().can_ask(self.run.state(), seat.question(request)) {
                    return Err(Rejection::Unavailable);
                }
            }
        }
        seat.pending = Some((key, instruction));
        Ok(Admission::Queued)
    }

    /// A role projection is available only after control commits.
    pub fn view(&self, session: u64) -> Option<RoleView> {
        let seat = self.seats.get(&session)?;
        if !seat.active {
            return None;
        }
        role_view(&self.run, seat.actor)
    }

    /// Return the assigned role's present understanding only. None means
    /// no active assignment. An active but uninformed role gets Unknown.
    pub fn belief(&self, session: u64, topic: u64) -> Option<Belief> {
        let seat = self.seats.get(&session).filter(|s| s.active)?;
        self.run.state().belief(seat.actor, topic)
    }

    /// Ask for the role's own current accounts and open commitments.
    /// Never accept an actor ID from a viewer or send this to other seats.
    pub fn briefing(&self, session: u64) -> Option<Briefing> {
        let seat = self.seats.get(&session).filter(|s| s.active)?;
        osage_scenario::role_briefing(&self.run, seat.actor)
    }

    /// Read up to a world-selected number of complete scenario ticks.
    /// None as input starts at this assignment. None as output means the
    /// session is inactive or the cursor belongs to a different assignment.
    /// A page can be empty even while there are more ticks to inspect.
    pub fn perceptions(
        &self,
        session: u64,
        cursor: Option<&PerceptionCursor>,
        ticks: NonZeroUsize,
    ) -> Option<PerceptionPage> {
        let (actor, window, mut page) = self.perception_window(session, cursor, ticks)?;
        for entry in self.run.commits().skip(window.start).take(window.len()) {
            entry.receipt.append_perceptions(actor, &mut page.events);
        }
        Some(page)
    }

    /// Limit both touched ticks and addressed perceptions. A partial tick
    /// counts toward the tick limit on each read. A full batch stops at
    /// its last tick. Silent intervals may produce empty batches.
    /// Retain the cursor only after accepting the batch. The same
    /// assignment checks as in [Self::perceptions] apply on every read.
    pub fn perception_batch(
        &self,
        session: u64,
        cursor: Option<&PerceptionBatchCursor>,
        ticks: NonZeroUsize,
        events: NonZeroUsize,
    ) -> Option<PerceptionBatch> {
        let (actor, window, page) = self.perception_window(session, cursor.map(|c| &c.position), ticks)?;
        let mut within = cursor.and_then(|c| c.within);
        let mut position = page.next;
        let mut out = page.events;
        for entry in self.run.commits().skip(window.start).take(window.len()) {
            let room = NonZeroUsize::new(events.get() - out.len()).expect("stop on a full batch");
            within = entry.receipt.append_perception_batch(actor, within, room, &mut out);
            if out.len() == events.get() {
                position.next = entry.sequence - usize::from(within.is_some());
                break;
            }
        }
        let more = position.next < self.run.cut();
        Some(PerceptionBatch { events: out, next: PerceptionBatchCursor { position, within }, more })
    }

    /// Share the receipt scan across asynchronous readers. Ineligible
    /// sessions and stale cursors are absent from the result. Deliver
    /// only the addressed page to each session, never the whole map.
    pub fn perception_pages(
        &self,
        cursors: &BTreeMap<u64, Option<PerceptionCursor>>,
        ticks: NonZeroUsize,
    ) -> BTreeMap<u64, PerceptionPage> {
        if cursors.len() == 1
            && let Some((&session, cursor)) = cursors.first_key_value()
        {
            return self
                .perceptions(session, cursor.as_ref(), ticks)
                .map(|page| BTreeMap::from([(session, page)]))
                .unwrap_or_default();
        }
        let mut windows = BTreeMap::new();
        let mut replies = BTreeMap::new();
        for (&session, cursor) in cursors {
            if let Some((actor, window, page)) = self.perception_window(session, cursor.as_ref(), ticks) {
                windows.insert(actor, window);
                replies.insert(session, page);
            }
        }
        let mut events = osage_scenario::project_perceptions(&self.run, &windows)
            .expect("all authorized windows are within this committed prefix");
        for (session, page) in &mut replies {
            page.events = events.remove(&self.seats[session].actor).expect("one seat per role");
        }
        replies
    }

    fn perception_window(
        &self,
        session: u64,
        cursor: Option<&PerceptionCursor>,
        ticks: NonZeroUsize,
    ) -> Option<(u64, std::ops::Range<usize>, PerceptionPage)> {
        let seat = self.seats.get(&session).filter(|s| s.active)?;
        let start = match cursor {
            None => *seat.first,
            Some(c) if Arc::ptr_eq(&c.assignment, &seat.first) => c.next,
            Some(_) => return None,
        };
        let end = start.saturating_add(ticks.get()).min(self.run.cut());
        let next = PerceptionCursor { assignment: seat.first.clone(), next: end };
        let page = PerceptionPage { events: Vec::new(), next, more: end < self.run.cut() };
        Some((seat.actor, start..end, page))
    }

    /// How many distinct origins were disclosed for this role's current
    /// belief. No future, ignored or private author attribution is returned.
    pub fn stated_origins(&self, session: u64, topic: u64) -> Option<usize> {
        let seat = self.seats.get(&session).filter(|s| s.active)?;
        osage_scenario::stated_origins(&self.run, seat.actor, topic)
    }

    fn check_tick(&self, tick: &Tick) -> Result<(), HostError> {
        if self.previous.is_some_and(|last| last.checked_add(1) != Some(tick.0)) {
            return Err(HostError::DiscontinuousClock);
        }
        Ok(())
    }

    /// Return the replies due on this update in stable session order.
    /// An empty result can mean that the slower scenario clock is waiting.
    pub fn step(&mut self, tick: &Tick) -> Result<Vec<Resolution>, HostError> {
        self.check_tick(tick)?;
        let phase = self.phase + u64::from(self.run.model().ticks_per_second());
        // Let the final presentation interval finish exactly once.
        if self.run.state().next_tick() >= self.run.model().duration() {
            self.phase = phase.min(self.region_hz);
            self.previous = Some(tick.0);
            return Ok(Vec::new());
        }
        let replies = if phase >= self.region_hz { self.commit()? } else { Vec::new() };
        self.phase = phase % self.region_hz;
        self.previous = Some(tick.0);
        Ok(replies)
    }

    fn commit(&mut self) -> Result<Vec<Resolution>, HostError> {
        let now = self.run.state().next_tick();
        let mut frame = Frame::default();
        let mut controls: BTreeMap<_, _> = self.run.state().manual_roles().map(|actor| (actor, false)).collect();
        for seat in self.seats.values() {
            if !self.run.model().playable(seat.actor, now) {
                continue;
            }
            if seat.active {
                controls.remove(&seat.actor);
            } else {
                controls.insert(seat.actor, true);
            }
            match seat.pending {
                Some((_, PlayerCommand::Choose(c))) => frame.orders.push(Order {
                    actor: seat.actor,
                    target: c.destination,
                    pursue: c.commitment,
                    replace_wait: c.replace_since,
                }),
                Some((_, PlayerCommand::Tell(claim))) => frame.statements.push(seat.statement(claim)),
                Some((_, PlayerCommand::Contradict(c))) => frame.contradictions.push(seat.contradiction(c)),
                Some((_, PlayerCommand::Ask(request))) => frame.asks.push(seat.question(request)),
                None => {}
            }
        }
        frame.control = controls.into_iter().map(|(actor, manual)| Control { actor, manual }).collect();
        frame.orders.sort_unstable_by_key(|order| order.actor);
        frame.contradictions.sort_unstable_by_key(|claim| claim.actor);
        frame.statements.sort_unstable_by_key(|claim| claim.actor);
        frame.asks.sort_unstable_by_key(|request| request.actor);
        self.run.advance(frame).map_err(HostError::Simulation)?;
        let receipt = &self.run.commits().next_back().expect("just advanced").receipt;
        let results: BTreeMap<_, _> = receipt
            .attempts
            .iter()
            .filter_map(|attempt| attempt.player_result().map(|result| (attempt.order.actor, result)))
            .collect();
        let mut replies = Vec::new();
        for (&session, seat) in &mut self.seats {
            seat.active = self.run.model().playable(seat.actor, now);
            let Some((request_id, instruction)) = seat.pending.take() else { continue };
            let result = match instruction {
                _ if !seat.active => Err(Refusal::Absent),
                PlayerCommand::Choose(_) => results.get(&seat.actor).copied().unwrap_or(Err(Refusal::Absent)),
                PlayerCommand::Tell(_) | PlayerCommand::Contradict(_) => receipt.statement_result(now, seat.actor),
                PlayerCommand::Ask(_) => receipt.ask_result(now, seat.actor),
            };
            let reply = Resolution { session, request_id, result };
            seat.completed.insert(request_id, (instruction, reply));
            replies.push(reply);
        }
        // A session can take another role after its character leaves.
        // Neither the previous role's view nor request IDs survive it.
        self.seats.retain(|_, seat| seat.active);
        Ok(replies)
    }
}

#[cfg(test)]
mod tests;
