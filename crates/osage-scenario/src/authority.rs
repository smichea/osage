// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Reference world adapter for the authoring contracts. The host admits
//! player inputs. The world arbitrates actions. Only committed facts can
//! advance objectives. This module has no network or presentation access.

pub(crate) mod assessment;
mod communication;
mod contingency;
pub(crate) mod inquiry;
pub use inquiry::{Ask, Asking, ContactError, Deferral, Question};
mod priority;
pub use priority::PriorityChange;
mod rendezvous;
pub use rendezvous::RecipientWait;
mod residents;
pub(crate) mod search;
mod travel;

use super::*;
use minds::{Agenda, Belief, Mind, Proposal, WaitReason};
use mission::{Event, Outcome};
pub(crate) use residents::Residents;
use run::{Model, Stamp, Transition};
use spatial::Route;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

/// One atomic group of already admitted inputs for the next tick.
/// Session authentication and role assignment belong to the host.
#[derive(Clone, Debug, Default, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields, default)]
pub struct Frame {
    pub changes: Vec<Change>,
    pub control: Vec<Control>,
    pub orders: Vec<Order>,
    /// An alternative to issuing a movement order for this actor.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub statements: Vec<Statement>,
    /// One instruction per actor across movement, statements and questions.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub contradictions: Vec<Contradiction>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub asks: Vec<Ask>,
}

/// Select an explicit alternative while pinning the speaker's own account.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Contradiction {
    pub actor: u64,
    pub recipient: u64,
    pub topic: u64,
    pub believed: u64,
    pub said: u64,
}

/// An addressed claim, never a choice of private channel or evidence.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Statement {
    pub actor: u64,
    pub recipient: u64,
    pub topic: u64,
    pub value: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Control {
    pub actor: u64,
    pub manual: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Order {
    pub actor: u64,
    pub target: u64,
    /// An explicit player choice. Free movement never implies a commitment.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pursue: Option<u64>,
    /// Replace the accepted instruction of this tick, only before
    /// its first departure. A stale request never starts a fresh trip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replace_wait: Option<u64>,
}

impl Order {
    pub fn instead_of_wait(mut self, began: u64) -> Self {
        self.replace_wait = Some(began);
        self
    }

    pub fn travel(actor: u64, target: u64) -> Self {
        Self { actor, target, pursue: None, replace_wait: None }
    }

    pub fn pursue(actor: u64, target: u64, goal: u64) -> Self {
        Self { actor, target, pursue: Some(goal), replace_wait: None }
    }
}

/// Applied when a signal opens. Persists until dispatch or closure.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub signal: u64,
    pub adjustment: Adjustment,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Adjustment {
    Delay { extra: u64 },
    Miss,
    Ignore,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub enum Dispatch {
    Sent(u64),
    NoContact(u64),
    UncertainRange(u64),
    UnknownOrDisputed(u64),
    Inexpressible(u64),
    NotAsked(u64),
    UnderControl(u64),
    /// A known belief lacks enough distinct stated origins for this report.
    Withheld {
        signal: u64,
        known: u64,
        required: u64,
    },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub enum Reception {
    Admitted,
    Ignored,
    Untrusted,
    Superseded,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Heard {
    pub report: Observation,
    pub reception: Reception,
    /// Only the name actually admitted by this listener.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cited_origin: Option<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Feedback {
    pub observation: Observation,
    pub reception: Reception,
}

/// The audible form omits both the intended meaning and the speaker's
/// private evidence. A listener can hear without interpreting any claim.
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Sound {
    pub id: u64,
    pub source: u64,
    pub recipient: u64,
    pub delivered: u64,
    pub utterance: minds::language::Utterance,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Sight {
    pub id: u64,
    pub visibility: spatial::sight::Visibility,
    /// Private reason to look. Omitted on a fixed-time sample.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inquiry: Option<WaitReason>,
    pub report: Option<Observation>,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Attempt {
    pub order: Order,
    /// Private supporting evidence for autonomous or goal-directed travel.
    pub proposal: Option<Proposal>,
    /// Present only for a supported goal. The requested goal is in the order.
    pub goal: Option<u64>,
    pub result: Result<Route, Refusal>,
    /// Private booking evidence, including evaluated alternatives.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub conflicts: Vec<spatial::traffic::Conflict>,
    /// Last obstructing movement per evaluated link, for the author.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub encounters: Vec<spatial::traffic::Encounter>,
    /// The earlier accepted instruction, only on an effective change.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replaced: Option<u64>,
}

impl Attempt {
    /// Acknowledge only a player's request. Starting a commitment here
    /// requires no movement and does not imply a completed handover.
    pub fn player_result(&self) -> Option<Result<(), Refusal>> {
        if self.order.pursue.is_none() && self.proposal.is_some() {
            return None;
        }
        Some(match &self.result {
            Ok(_) => Ok(()),
            Err(Refusal::AlreadyThere) if self.goal.is_some() || self.replaced.is_some() => Ok(()),
            Err(why) => Err(*why),
        })
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub enum Refusal {
    Absent,
    UnsupportedGoal,
    UnsupportedStatement,
    UnsupportedQuestion,
    InTransit,
    StaleWait,
    AlreadyThere,
    NoPath,
    NoCustody,
    NoRecipient,
    Declined,
    Withdrawal,
    OfferExpired,
}

/// Private causal record for the author. Do not replicate the receipt.
#[derive(Clone, Debug, Default, Eq, PartialEq, serde::Serialize)]
pub struct Receipt {
    pub sights: Vec<Sight>,
    #[serde(serialize_with = "archive::serialize_supports")]
    pub(crate) supports: BTreeMap<Cause, Support>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub assessments: Vec<minds::Assessment>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub lessons: Vec<minds::learning::Lesson>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub asking: Vec<Asking>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub questions: Vec<Question>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub deferred: Vec<Deferral>,
    pub dispatches: Vec<Dispatch>,
    pub missed: Vec<u64>,
    pub sounds: Vec<Sound>,
    pub heard: Vec<Heard>,
    pub waiting: Vec<(u64, u64, WaitReason)>,
    /// Private time estimates considered per actor, including declined goals.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub forecasts: BTreeMap<u64, Vec<minds::TravelForecast>>,
    pub attempts: Vec<Attempt>,
    /// New commitments to stay at a meeting place before any offer.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub recipient_waits: Vec<RecipientWait>,
    /// A more urgent errand can prompt an attempt even when travel fails.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub interruptions: BTreeMap<u64, PriorityChange>,
    pub failed_exchanges: Vec<(u64, Refusal)>,
    pub events: Vec<Event>,
    /// One personal result per tracked goal. Omit from role replication.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub resolutions: Vec<(u64, minds::Resolution)>,
    /// Attempts to remember personal results, including superseded accounts.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub feedback: Vec<Feedback>,
    pub outcomes: Vec<Outcome>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct Resident {
    at: u64,
    /// Last completed trip, for the author's private sighting audit.
    arrived: Option<std::num::NonZeroU64>,
    pub(crate) mind: Mind,
    agenda: Option<Agenda>,
    journey: Option<Journey>,
    wake: bool,
    triggers: BTreeSet<u64>,
}

impl Resident {
    fn waiting_since(&self, tick: u64) -> Option<u64> {
        let journey = self.journey.as_ref()?;
        (tick < journey.route.crossings.first()?.depart).then_some(journey.began)
    }

    pub(crate) fn new(at: u64, mind: Mind, agenda: Option<Agenda>) -> Self {
        Self { at, arrived: None, mind, agenda, journey: None, wake: false, triggers: BTreeSet::new() }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Journey {
    began: u64,
    target: u64,
    route: std::sync::Arc<Route>,
    goal: Option<u64>,
    review: Option<Box<WaitReview>>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct WaitReview {
    topic: u64,
    reports: BTreeSet<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum Content {
    Direct(u64),
    Spoken(minds::language::Utterance),
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Pending {
    opening: u64,
    dispatch: u64,
    content: Content,
    cited_origin: Option<u64>,
    adjustment: Option<Adjustment>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct StandingOffer {
    place: u64,
    event: Cause,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct State {
    binding: [u8; 32],
    next_tick: u64,
    people: Residents,
    manual: Arc<BTreeSet<u64>>,
    ready: Vec<u64>,
    // With passage limits, keys before next_tick are retired.
    // Keep that prefix only until the next request or last arrival.
    arrivals: Arc<BTreeMap<u64, Vec<u64>>>,
    traffic: Option<Arc<spatial::traffic::Traffic>>,
    custody: Arc<BTreeMap<u64, u64>>,
    priorities: Arc<priority::Reviews>,
    meetings: Arc<rendezvous::Meetings>,
    standing: Arc<BTreeMap<u64, StandingOffer>>,
    /// Open search opportunities and the last attempted tick, if any.
    searches: search::Searches,
    inquiries: Arc<inquiry::Conversations>,
    /// Only failed opportunities still open, keyed by first tick and ID.
    unsent: Arc<BTreeMap<(u64, u64), Option<Adjustment>>>,
    pending: Arc<BTreeMap<(u64, u64), Pending>>,
    progress: ProgramProgress,
    last_event: u64,
}

impl State {
    pub fn next_tick(&self) -> u64 {
        self.next_tick
    }

    /// Authority inspection at the last committed tick. A tick-zero
    /// checkpoint already contains the approved private prelude.
    pub fn belief(&self, actor: u64, topic: u64) -> Option<Belief> {
        self.people.get(&actor).map(|p| p.mind.belief(topic, self.next_tick.saturating_sub(1)))
    }

    /// Private author inspection. A goal can remain unfinished after
    /// expiry. Being at the target is distinct from completing a delivery.
    pub fn unfinished(&self, actor: u64, goal: u64) -> Option<bool> {
        let agenda = self.people.get(&actor)?.agenda.as_ref()?;
        if let Some(result) = agenda.outcome(goal) {
            return Some(result == minds::GoalOutcome::Missed);
        }
        let pending = agenda.is_pending(goal);
        (pending || !agenda.tracks(goal)).then_some(pending)
    }

    /// The outcome of a resolved personal contingency at this cut.
    pub fn goal_outcome(&self, actor: u64, goal: u64) -> Option<minds::GoalOutcome> {
        self.people.get(&actor)?.agenda.as_ref()?.outcome(goal)
    }

    /// The offer event is inspectable by the author across checkpoints.
    pub fn outstanding(&self, actor: u64) -> Option<Cause> {
        self.standing.get(&actor).map(|offer| offer.event)
    }

    pub fn holder(&self, object: u64) -> Option<u64> {
        self.custody.get(&object).copied()
    }

    pub fn manual_roles(&self) -> impl Iterator<Item = u64> + '_ {
        self.manual.iter().copied()
    }
}

/// Only the active carrier sees the requested handover and its progress.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct MeetingView {
    pub commitment: u64,
    pub recipient: u64,
    pub object: u64,
    pub offered: bool,
}

/// A host may project this role's own state after authorizing a viewer.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoleView {
    pub actor: u64,
    pub at: Option<u64>,
    pub manual: bool,
    pub held: Vec<u64>,
    /// Current unstarted instruction only. Omit the route and destination.
    pub waiting_since: Option<u64>,
    /// Staying for someone or keeping an offer open, distinct from travel.
    pub meeting: Option<MeetingView>,
}

/// Forms audible to this actor, including those they cannot interpret.
pub fn sounds_for(run: &run::Run<Package>, actor: u64) -> impl Iterator<Item = &Sound> {
    run.commits().flat_map(|entry| &entry.receipt.sounds).filter(move |s| s.recipient == actor)
}

/// The role's own current support. The author graph, undisclosed origins
/// and all future observation slots remain private to the authority.
pub fn stated_origins(run: &run::Run<Package>, actor: u64, topic: u64) -> Option<usize> {
    let state = run.state();
    let person = state.people.get(&actor)?;
    let now = state.next_tick.saturating_sub(1);
    if !run.model().space().people()[&actor].present(now) {
        return None;
    }
    let rules = run.model().corroboration.get(&actor);
    Some(person.mind.count_origins(person.mind.support(topic, now), rules, u64::MAX) as usize)
}

/// An authorized controller may inspect this role's active claims and
/// commitments. This reads the current cut, never the unplayed journal.
pub fn role_briefing(run: &run::Run<Package>, actor: u64) -> Option<minds::Briefing> {
    run.model().briefing_at(run.state(), actor)
}

impl Package {
    pub(crate) fn briefing_at(&self, state: &State, actor: u64) -> Option<minds::Briefing> {
        let person = state.people.get(&actor)?;
        let now = state.next_tick.saturating_sub(1);
        if !self.space().people()[&actor].present(now) {
            return None;
        }
        Some(person.mind.briefing(now, person.agenda.as_ref(), self.corroboration.get(&actor)))
    }
}

/// Check a player's chosen destination against the role's own response
/// at this committed cut. Recheck at execution after all new perceptions.
pub fn can_pursue(run: &run::Run<Package>, actor: u64, target: u64, goal: u64) -> bool {
    let state = run.state();
    let Some(now) = state.next_tick.checked_sub(1) else { return false };
    state.manual.contains(&actor)
        && run.model().playable(actor, now)
        && run.model().chosen_goal(state, Order::pursue(actor, target, goal), now).0.is_some()
}

/// Project the actor's interpretations and direct semantic reports only.
pub fn heard_by(run: &run::Run<Package>, actor: u64) -> impl Iterator<Item = &Heard> {
    run.commits().flat_map(|entry| &entry.receipt.heard).filter(move |heard| heard.report.recipient == actor)
}

/// Visual position at the last committed instant, in the selected frame.
/// The trusted world must first authorize this actor for the audience.
/// At a reserved room, draw this actor's place in the shared frame.
/// The callback approves the selected door course or a straight crossing
/// on another link. A denied or unsupported crossing hides the body
/// throughout [departure, arrival). A point grants no contact or arrival.
pub fn body_position(run: &run::Run<Package>, actor: u64, visible: impl FnOnce(u64) -> bool) -> Option<[i64; 3]> {
    body_sample(run, actor, visible).map(|p| p.position_cm)
}

/// Trusted presentation data only. Keep the interpolation flag local.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct BodySample {
    pub position_cm: [i64; 3],
    /// A required point on the visible route. Skipping it may cut a corner.
    pub waypoint: bool,
}

/// Like [body_position], with an interpolation constraint for the region.
pub fn body_sample(run: &run::Run<Package>, actor: u64, visible: impl FnOnce(u64) -> bool) -> Option<BodySample> {
    let now = run.state().next_tick.checked_sub(1)?;
    let model = run.model();
    let resident = model.space().people().get(&actor)?;
    if !resident.present(now) {
        return None;
    }
    let person = run.state().people.get(&actor)?;
    let standing = model.program().standing();
    let point = |id| standing.place(actor, id).or_else(|| model.frames().position(id, now));
    let ordinary = |position_cm| BodySample { position_cm, waypoint: false };
    let Some(journey) = &person.journey else { return point(person.at).map(ordinary) };
    let Some(step) = unfinished(&journey.route, now) else { return point(journey.target).map(ordinary) };
    let link = &model.space().links()[&step.link];
    if now < step.depart {
        return point(link.from).map(ordinary);
    }
    if !visible(step.link) {
        return None;
    }
    let elapsed = now - step.depart;
    if let Some(path) = model.program().door_paths().get(&step.link) {
        if !standing.rooms().is_empty() {
            let (position_cm, waypoint) = standing.courses().get(&(actor, step.link))?.sample(elapsed)?;
            return Some(BodySample { position_cm, waypoint });
        }
        let fitted = resident.size.map(|size| path.for_size(size));
        let path = fitted.as_ref().unwrap_or(path);
        let waypoint = path.is_turn(elapsed);
        return Some(BodySample { position_cm: path.position_cm(elapsed)?, waypoint });
    }
    spatial::frames::interpolate_cm(point(link.from)?, point(link.to)?, elapsed, step.arrive - step.depart)
        .map(ordinary)
}

fn unfinished(route: &Route, tick: u64) -> Option<&spatial::Crossing> {
    let steps = &route.crossings;
    steps.get(steps.partition_point(|step| step.arrive <= tick))
}

pub fn role_view(run: &run::Run<Package>, actor: u64) -> Option<RoleView> {
    run.model().view_at(run.state(), actor)
}

impl Package {
    pub(crate) fn view_at(&self, state: &State, actor: u64) -> Option<RoleView> {
        let person = state.people.get(&actor)?;
        let now = state.next_tick.saturating_sub(1);
        if !self.space().people()[&actor].present(now) {
            return None;
        }
        Some(RoleView {
            actor,
            at: self.anchor_at(person, now),
            manual: state.manual.contains(&actor),
            waiting_since: person.waiting_since(now),
            meeting: self.meeting_view(state, actor),
            held: state.custody.iter().filter_map(|(&object, &owner)| (owner == actor).then_some(object)).collect(),
        })
    }
}

impl Model for Package {
    type State = State;
    type Input = Frame;
    type Receipt = Receipt;
    type Error = String;

    fn start(&self) -> State {
        State {
            binding: self.binding,
            next_tick: 0,
            people: self.people.clone(),
            manual: Arc::default(),
            ready: Vec::new(),
            arrivals: Arc::default(),
            traffic: self.program.traffic().map(Arc::new),
            custody: Arc::new(self.program.objects.iter().map(|(&id, object)| (id, object.held_by)).collect()),
            searches: Arc::default(),
            inquiries: Arc::default(),
            unsent: Arc::default(),
            pending: Arc::default(),
            priorities: Arc::default(),
            meetings: Arc::default(),
            standing: Arc::default(),
            progress: self.program.progress(),
            last_event: 0,
        }
    }

    fn transition(&self, mut state: State, input: &Frame) -> Result<Transition<State, Receipt>, String> {
        if self.binding != state.binding {
            return Err("state belongs to another scenario build".into());
        }
        let tick = state.next_tick;
        if tick >= self.program.duration {
            return Err("end of this package".into());
        }
        let mut receipt = Receipt::default();
        self.assign(&mut state, &input.control)?;
        let statements = communication::requests(&state, input)?;
        let asks = self.prepare_asks(&state, input)?;
        let hearings = self.deliver(&mut state, &mut receipt)?;
        self.receive_questions(&mut state, &mut receipt);
        self.look(&mut state, &mut receipt)?;
        self.learn(&mut state, &mut receipt, hearings)?;
        self.check_reports(&mut state, &mut receipt);
        self.ask(&mut state, asks, &mut receipt);
        self.dispatch(&mut state, &input.changes, statements, &mut receipt)?;
        self.travel(&mut state, &input.orders, &mut receipt)?;
        self.arrivals(&mut state, &mut receipt)?;
        self.close_goals(&mut state, &mut receipt);
        self.remember_outcomes(&mut state, &mut receipt)?;
        state.next_tick += 1;
        receipt.outcomes = state.progress.advance(&receipt.events, tick)?;
        Ok(Transition { state, stamp: Stamp { tick, phase: 0 }, receipt })
    }
}

impl Package {
    fn assign(&self, state: &mut State, control: &[Control]) -> Result<(), String> {
        let mut assigned = BTreeSet::new();
        for change in control {
            let actor = change.actor;
            if !self.cast.get(&actor).is_some_and(|m| m.playable)
                || (change.manual && !self.program.space.people()[&actor].present(state.next_tick))
                || !assigned.insert(actor)
            {
                return Err(format!("invalid control assignment for {actor}"));
            }
            if change.manual {
                inquiry::Conversations::disarm(&mut state.inquiries, actor);
                Arc::make_mut(&mut state.manual).insert(actor);
            } else {
                Arc::make_mut(&mut state.manual).remove(&actor);
                let person = &state.people[&actor];
                if person.agenda.is_some() || !person.triggers.is_empty() {
                    state.people.get_mut(&actor).unwrap().wake = true;
                    state.ready.push(actor);
                }
            }
        }
        Ok(())
    }

    /// Positions are sampled together, before this tick's movement resolution.
    fn stationary(&self, state: &State, actor: u64) -> Option<u64> {
        if !self.program.space.people()[&actor].present(state.next_tick) {
            return None;
        }
        self.anchor_at(&state.people[&actor], state.next_tick)
    }

    fn anchor_at(&self, person: &Resident, tick: u64) -> Option<u64> {
        let Some(journey) = &person.journey else { return Some(person.at) };
        self.anchor_on_route(&journey.route, journey.target, tick)
    }

    pub(crate) fn anchor_on_route(&self, route: &Route, target: u64, tick: u64) -> Option<u64> {
        match unfinished(route, tick) {
            Some(step) if tick < step.depart => Some(self.program.space.links()[&step.link].from),
            Some(_) => None,
            None => Some(target),
        }
    }
}

pub(crate) fn lesson_parents(lesson: &minds::learning::Lesson) -> Vec<Cause> {
    lesson
        .sounds
        .iter()
        .copied()
        .map(Cause::Sound)
        .chain(lesson.sights.iter().copied().map(Cause::Observation))
        .collect()
}
