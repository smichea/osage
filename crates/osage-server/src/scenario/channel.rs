// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Opt-in reliable world actions for the Rust participant binding.
//! Keep role assignment, the destination policy and all journal access here
//! on the server. No cursor, private fact ID or mission table goes on the wire.

use super::{
    Admission, Perception, PerceptionBatch, PerceptionBatchCursor, Resolution, Role, ScenarioHost, SessionKind, Tick,
    WorldAction,
};
use crate::world::WorldActionReply;
use osage_proto::v0::{ActionResult, ActionStatus};
use osage_scenario::{Answer, Refusal, minds::WaitReason};
use osage_scenario_client::{
    self as client, Account, Advice, Commitment, Comparison, Input, Meaning, Observation, Situation,
    wire::{Page, Poll, Stamp, Submission},
};
pub use osage_scenario_client::{ACTIONS, Ask, Choice, Contradict, Tell};
use std::num::NonZeroUsize;

/// Inputs a world may authorize for the session's current role. No
/// variant lets a client select the actor or an internal signal.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PlayerCommand {
    Choose(Choice),
    Tell(Tell),
    Contradict(Contradict),
    Ask(Ask),
}

mod watch;

#[derive(Clone, Copy, Eq, PartialEq)]
struct Read {
    session: u64,
    id: u64,
    after: Option<Stamp>,
    watch: bool,
    meetings: bool,
    citations: bool,
}

impl Read {
    fn respond(self, page: Result<Vec<u8>, PageError>) -> WorldActionReply {
        let Self { session, id, .. } = self;
        match page {
            Ok(bytes) => reply(session, id, ActionStatus::Ok, "", bytes),
            Err(PageError::Invalid) => rejected(session, id),
            Err(PageError::TooLarge) => reply(session, id, ActionStatus::Failed, "page too large", Vec::new()),
            Err(PageError::Unavailable) => reply(session, id, ActionStatus::Failed, "page unavailable", Vec::new()),
        }
    }
}

pub(super) struct Watch {
    read: Read,
    checked: usize,
    until: usize,
}

/// Chosen by the world. The client cannot request a larger page.
#[derive(Clone, Copy)]
pub struct Limits {
    /// Also the maximum number of silent scenario ticks per watch.
    pub ticks: NonZeroUsize,
    pub observations: NonZeroUsize,
}

/// Discarded with the seat, including on an immediate reassignment.
pub(super) struct Delivery {
    after: Option<Stamp>,
    meetings: bool,
    citations: bool,
    sent: Stamp,
    next: PerceptionBatchCursor,
    bytes: Vec<u8>,
    current: Option<Box<Situation>>,
}

impl ScenarioHost {
    /// Call once per region tick after assigning and releasing seats. Use this
    /// in place of [Self::step] when the channel owns all player orders.
    /// Other action names pass through untouched. Send the returned messages
    /// via the region's `WorldActionReply` writer.
    ///
    /// The world must authorize every destination, including retries. The
    /// policy receives the assigned actor and the authenticated action.
    /// Orders enter before the tick. Reads see only the committed result.
    /// Call even on empty input so pending watches can resolve. A watch
    /// leaves the order slot free. Its reply can follow an order result.
    /// For communication use [Self::exchange_with_policy].
    pub fn exchange<'a>(
        &mut self,
        tick: &Tick,
        actions: impl IntoIterator<Item = &'a WorldAction>,
        limits: Limits,
        permit: impl FnMut(u64, &WorldAction, Choice) -> bool,
    ) -> Result<Vec<WorldActionReply>, super::HostError> {
        self.exchange_with_speech(tick, actions, limits, permit, |_, _, _| false)
    }

    fn command(&self, action: &WorldAction) -> Option<(u64, PlayerCommand)> {
        fn decode<T: serde::de::DeserializeOwned>(bytes: &[u8], assignment: [u8; 16]) -> Option<T> {
            let input: Submission<T> = serde_json::from_slice(bytes).ok()?;
            (input.assignment == assignment).then_some(input.choice)
        }
        let seat = self.seats.get(&action.session).filter(|s| s.active)?;
        let assignment = seat.delivery.as_ref()?.sent.assignment;
        let bytes = &action.request.arguments;
        let command = match action.request.action.as_str() {
            client::CHOOSE => PlayerCommand::Choose(decode(bytes, assignment)?),
            client::CONTRADICT => PlayerCommand::Contradict(decode(bytes, assignment)?),
            client::TELL => PlayerCommand::Tell(decode(bytes, assignment)?),
            client::ASK => PlayerCommand::Ask(decode(bytes, assignment)?),
            _ => return None,
        };
        Some((seat.actor, command))
    }

    /// As [Self::exchange], with an independent world rule for addressed
    /// claims. Questions and alternatives require [Self::exchange_with_policy].
    pub fn exchange_with_speech<'a>(
        &mut self,
        tick: &Tick,
        actions: impl IntoIterator<Item = &'a WorldAction>,
        limits: Limits,
        mut permit: impl FnMut(u64, &WorldAction, Choice) -> bool,
        mut speech: impl FnMut(u64, &WorldAction, Tell) -> bool,
    ) -> Result<Vec<WorldActionReply>, super::HostError> {
        self.exchange_with_policy(tick, actions, limits, |actor, action, command| match command {
            PlayerCommand::Choose(c) => permit(actor, action, c),
            PlayerCommand::Tell(c) => speech(actor, action, c),
            PlayerCommand::Ask(_) | PlayerCommand::Contradict(_) => false,
        })
    }

    /// Use one rule for all instruction types, including retries.
    /// Authorize from information available to the assigned role.
    /// Never condition permissions on hidden contact or recipient state.
    pub fn exchange_with_policy<'a>(
        &mut self,
        tick: &Tick,
        actions: impl IntoIterator<Item = &'a WorldAction>,
        limits: Limits,
        mut permit: impl FnMut(u64, &WorldAction, PlayerCommand) -> bool,
    ) -> Result<Vec<WorldActionReply>, super::HostError> {
        self.check_tick(tick)?;
        let mut replies = Vec::new();
        let mut reads = Vec::new();
        for action in actions {
            let req = &action.request;
            if !ACTIONS.contains(&req.action.as_str()) {
                continue;
            }
            if action.kind == SessionKind::Human
                && action.role == Role::Player
                && req.target == 0
                && req.arguments.len() <= client::MAX_ARGUMENT_BYTES
            {
                if req.action == client::READ || req.action == client::WATCH {
                    if let Ok(poll) = serde_json::from_slice::<Poll>(&req.arguments) {
                        reads.push(Read {
                            session: action.session,
                            id: req.request_id,
                            after: poll.after,
                            meetings: poll.meetings,
                            citations: poll.citations,
                            watch: req.action == client::WATCH,
                        });
                        continue;
                    }
                } else if let Some((actor, command)) = self.command(action)
                    && permit(actor, action, command)
                    && let Ok(admitted) = self.submit(action, command)
                {
                    if let Admission::Resolved(done) = admitted {
                        replies.push(resolution(done));
                    }
                    continue;
                }
            }
            replies.push(rejected(action.session, req.request_id));
        }
        let before = self.run.cut();
        replies.extend(self.step(tick)?.into_iter().map(resolution));
        for read in reads {
            if let Some(result) = self.start_read(read, before, limits) {
                replies.push(result);
            }
        }
        if !self.watches.is_empty() && (self.run.cut() != before || self.ended()) {
            self.wake_readers(limits, &mut replies);
        }
        Ok(replies)
    }

    fn ended(&self) -> bool {
        self.run.state().next_tick() >= self.run.model().duration()
    }

    fn read_batch(&self, read: Read, limits: Limits) -> Result<PerceptionBatch, PageError> {
        let seat = self.seats.get(&read.session).filter(|s| s.active).ok_or(PageError::Invalid)?;
        let cursor = match &seat.delivery {
            Some(d) if read.after == Some(d.sent) => Some(&d.next),
            None if read.after.is_none() => None,
            _ => return Err(PageError::Invalid),
        };
        self.perception_batch(read.session, cursor, limits.ticks, limits.observations).ok_or(PageError::Invalid)
    }

    fn read_now(&mut self, read: Read, limits: Limits) -> Result<Vec<u8>, PageError> {
        let batch = self.read_batch(read, limits)?;
        let current = if batch.more { None } else { Some(self.situation(read).ok_or(PageError::Invalid)?) };
        self.publish(read, batch, current, limits)
    }

    fn publish(
        &mut self,
        read: Read,
        batch: PerceptionBatch,
        current: Option<Situation>,
        limits: Limits,
    ) -> Result<Vec<u8>, PageError> {
        let stamp = match read.after {
            Some(previous) => Stamp { page: previous.page.checked_add(1).ok_or(PageError::Unavailable)?, ..previous },
            None => {
                let mut assignment = [0; 16];
                getrandom::fill(&mut assignment).map_err(|_| PageError::Unavailable)?;
                Stamp { assignment, page: 1 }
            }
        };
        let mut page = Page {
            stamp,
            unfinished: batch.partial_tick(),
            observations: batch.events.into_iter().map(|p| observation(p, read.citations)).collect(),
            finished: read.watch && current.is_some() && self.ended(),
            current,
        };
        let mut next = batch.next;
        let bytes = loop {
            match encode(&page) {
                Ok(bytes) => break bytes,
                Err(PageError::TooLarge) if !page.observations.is_empty() => {}
                Err(error) => return Err(error),
            }
            let events = std::mem::take(&mut page.observations);
            if page.current.is_some() {
                // Refuse an indivisible situation before publishing a prefix.
                // With one last event, the situation needs the following stamp.
                if events.len() == 1 {
                    page.stamp.page = stamp.page.checked_add(1).ok_or(PageError::Unavailable)?;
                }
                encode(&page)?;
                page.current = None;
                page.finished = false;
                if events.len() == 1 {
                    page.stamp = stamp;
                    page.observations = events;
                    break encode(&page)?;
                }
            }
            // The shared watch head has no cursor for a shorter prefix.
            // Reproject from the last receipt, preserving the world's tick window.
            let observations = NonZeroUsize::new(events.len() / 2).ok_or(PageError::TooLarge)?;
            drop(events);
            let retry = self.read_batch(read, Limits { observations, ..limits })?;
            debug_assert!(retry.more);
            page.unfinished = retry.partial_tick();
            page.observations = retry.events.into_iter().map(|p| observation(p, read.citations)).collect();
            next = retry.next;
        };
        self.seats.get_mut(&read.session).expect("active seat").delivery = Some(Delivery {
            after: read.after,
            meetings: read.meetings,
            citations: read.citations,
            sent: stamp,
            next,
            bytes: bytes.clone(),
            current: page.current.map(Box::new),
        });
        Ok(bytes)
    }

    fn situation(&self, read: Read) -> Option<Situation> {
        let session = read.session;
        let view = self.view(session)?;
        let briefing = self.briefing(session)?;
        let mut accounts: Vec<_> = briefing
            .claims
            .into_iter()
            .map(|c| Account {
                from: c.source,
                content: Meaning {
                    topic: c.topic,
                    value: c.value,
                    cited_origin: c.cited_origin.filter(|_| read.citations),
                },
            })
            .collect();
        // Claims are sorted by topic, sender, value and finally citation.
        // Old readers must not learn how many names distinguished identical claims.
        if !read.citations {
            accounts.dedup();
        }
        let commitments = briefing
            .goals
            .into_iter()
            .map(|g| Commitment {
                key: g.id,
                topic: g.topic,
                deadline: g.before,
                expected_duration: g.estimated_ticks,
                comparisons: g
                    .tallies
                    .into_iter()
                    .map(|t| Comparison { speaker: t.source, agreements: t.matches, checks: t.trials })
                    .collect(),
                advice: match g.response {
                    Ok(target) => Advice::Destination(target),
                    Err(WaitReason::NotOpen) => Advice::Early,
                    Err(WaitReason::TooLate) => Advice::Late,
                    Err(WaitReason::Unknown) => Advice::NeedInformation,
                    Err(WaitReason::Conflict) => Advice::Disputed,
                    Err(WaitReason::Unmapped) => Advice::NoResponse,
                    Err(WaitReason::Uncorroborated { known, required }) => {
                        Advice::NeedSources { stated: known, minimum: required }
                    }
                },
            })
            .collect();
        Some(Situation {
            tick: self.run.state().next_tick().checked_sub(1)?,
            person: view.actor,
            place: view.at,
            possessions: view.held,
            waiting_since: view.waiting_since,
            meeting: view.meeting.filter(|_| read.meetings).map(|m| client::Meeting {
                commitment: m.commitment,
                recipient: m.recipient,
                object: m.object,
                offered: m.offered,
            }),
            accounts,
            commitments,
        })
    }
}

enum PageError {
    Invalid,
    Unavailable,
    TooLarge,
}

fn encode(page: &Page) -> Result<Vec<u8>, PageError> {
    struct Bounded(Vec<u8>);
    impl std::io::Write for Bounded {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            if bytes.len() > client::MAX_PAGE_BYTES - self.0.len() {
                return Err(std::io::ErrorKind::WriteZero.into());
            }
            self.0.extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut out = Bounded(Vec::new());
    serde_json::to_writer(&mut out, page).map_err(|error| {
        if error.io_error_kind() == Some(std::io::ErrorKind::WriteZero) {
            PageError::TooLarge
        } else {
            PageError::Unavailable
        }
    })?;
    Ok(out.0)
}

fn observation(p: Perception, citations: bool) -> Observation {
    let meaning =
        |a: Answer| Meaning { topic: a.topic, value: a.value, cited_origin: a.cited_origin.filter(|_| citations) };
    let (tick, input) = match p {
        Perception::Speech { tick, speaker, utterance, admitted } => (
            tick,
            Input::Heard {
                from: speaker,
                language: utterance.language,
                form: utterance.form,
                understood: admitted.map(meaning),
            },
        ),
        Perception::Message { tick, speaker, admitted } => {
            (tick, Input::Received { from: speaker, content: meaning(admitted) })
        }
        Perception::Question { tick, asker, topic } => (tick, Input::Asked { by: asker, about: topic }),
        Perception::Sight { tick, admitted } => (tick, Input::Saw(meaning(admitted))),
    };
    Observation { tick, input }
}

fn resolution(done: Resolution) -> WorldActionReply {
    let why = match done.result {
        Ok(()) => return reply(done.session, done.request_id, ActionStatus::Ok, "", Vec::new()),
        Err(Refusal::Absent) => "absent",
        Err(Refusal::UnsupportedGoal) => "unsupported goal",
        Err(Refusal::UnsupportedStatement | Refusal::UnsupportedQuestion) => "unavailable",
        Err(Refusal::InTransit) => "in transit",
        Err(Refusal::StaleWait) => "stale wait",
        Err(Refusal::AlreadyThere) => "already there",
        Err(Refusal::NoPath) => "no path",
        Err(Refusal::NoCustody) => "no custody",
        Err(Refusal::NoRecipient) => "no recipient",
        Err(Refusal::Declined) => "declined",
        Err(Refusal::Withdrawal) => "withdrawal",
        Err(Refusal::OfferExpired) => "offer expired",
    };
    reply(done.session, done.request_id, ActionStatus::Rejected, why, Vec::new())
}

fn rejected(session: u64, id: u64) -> WorldActionReply {
    reply(session, id, ActionStatus::Rejected, "unavailable", Vec::new())
}

fn reply(session: u64, request_id: u64, status: ActionStatus, why: &str, result: Vec<u8>) -> WorldActionReply {
    let result = ActionResult { request_id, status: status.into(), reason: why.into(), result, ..Default::default() };
    WorldActionReply { session, result }
}
