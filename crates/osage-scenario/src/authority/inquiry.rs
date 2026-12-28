// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! A question is an addressed request. It can enable a reply, but
//! contributes no claim to either participant's beliefs.

use super::*;
use crate::build::invalid;

mod confirmation;
pub(crate) use confirmation::{Consultations, consultations};

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub enum ContactError {
    NoContact,
    UncertainRange,
}

/// The actor chooses a person to ask, not a private reply channel.
/// A commitment restricts the question to one of this actor's goals.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Ask {
    pub actor: u64,
    pub recipient: u64,
    pub topic: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commitment: Option<u64>,
}

pub(super) struct Intent {
    ask: Ask,
    reason: Option<WaitReason>,
    prior: Vec<u64>,
}

impl Receipt {
    /// A valid attempt looks the same even with no matching opportunity.
    pub fn ask_result(&self, tick: u64, actor: u64) -> Result<(), Refusal> {
        self.supports.contains_key(&Cause::Ask { tick, actor }).then_some(()).ok_or(Refusal::UnsupportedQuestion)
    }
}

/// An author's view of the reason to ask and the actual contact test.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Asking {
    pub signal: u64,
    pub reason: WaitReason,
    pub result: Result<(), ContactError>,
}

/// Outcome of a question that travelled to the designated speaker.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Question {
    pub signal: u64,
    pub asker: u64,
    pub recipient: u64,
    pub topic: u64,
    pub delivered: u64,
    pub heard: bool,
}

type Key = (u64, u64);
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Opportunity {
    pub(crate) signal: Key,
    last: u64,
}
pub(crate) type Calendar = BTreeMap<u64, Vec<Opportunity>>;

/// The last useful question must precede the end of the reply
/// window by at least the question delay. A personal estimate can
/// tighten this limit. No adjustment of a future frame is visible.
pub(crate) fn schedule(
    signal: &Signal,
    q: &Inquiry,
    asker: &Member,
    calendar: &mut Calendar,
    path: &str,
) -> Result<(), BuildError> {
    if q.wait && q.goal.is_none() {
        return Err(invalid(path, "waiting for an answer requires a personal goal"));
    }
    let mut last_reply = signal.last_dispatch().expect("checked reply window");
    let Some(earliest) = signal.first_dispatch().filter(|t| q.delay > 0 && *t <= last_reply) else {
        return Err(invalid(path, "require a positive question delay and time to arrive within the reply window"));
    };
    let mut first = q.opens;
    if let Some(id) = q.goal {
        let goal = asker
            .goals
            .iter()
            .find(|g| g.id == id && g.topic == signal.topic)
            .ok_or_else(|| invalid(path, "require an asker's goal about the requested topic"))?;
        let limit = goal
            .before
            .checked_sub(1)
            .and_then(|end| end.checked_sub(goal.estimated_ticks))
            .and_then(|end| end.checked_sub(signal.delay));
        let Some(latest) = limit.filter(|t| *t >= earliest) else {
            return Ok(());
        };
        first = first.max(goal.opens);
        last_reply = last_reply.min(latest);
    }
    let last = last_reply - q.delay;
    if first <= last {
        calendar.entry(first).or_default().push(Opportunity { signal: (signal.dispatch, signal.id), last });
    }
    Ok(())
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(super) struct Conversations {
    /// Signal key → last useful tick, previous unsuccessful attempt.
    open: BTreeMap<Key, (u64, Option<u64>)>,
    /// Delivery tick and question ID → prospective reply.
    pending: BTreeMap<Key, Key>,
    pub(super) received: BTreeSet<u64>,
    reviews: Reviews,
}

struct Candidate {
    key: Key,
    last: u64,
    tried: Option<u64>,
    reason: WaitReason,
}

impl Candidate {
    fn rank(&self) -> (Option<u64>, u64, u64) {
        (self.tried, self.last, self.key.1)
    }
}

impl Package {
    pub(super) fn receive_questions(&self, state: &mut State, receipt: &mut Receipt) {
        Conversations::review_due(state);
        let tick = state.next_tick;
        while state.inquiries.pending.first_key_value().is_some_and(|(&(due, _), _)| due == tick) {
            let conversations = Arc::make_mut(&mut state.inquiries);
            let (_, key) = conversations.pending.pop_first().expect("due question");
            let s = &self.signals[&key];
            let heard = self.program.space.people()[&s.source].present(tick);
            if heard {
                conversations.received.insert(s.id);
                receipt.record(Cause::QuestionHeard(s.id), tick, vec![Cause::Question(s.id)], &[]);
            }
            receipt.questions.push(Question {
                signal: s.id,
                asker: s.recipient,
                recipient: s.source,
                topic: s.topic,
                delivered: tick,
                heard,
            });
        }
    }

    /// Only the asker's last committed information enters admission.
    pub fn can_ask(&self, state: &State, ask: Ask) -> bool {
        self.reason_to_ask(state, ask, state.next_tick.saturating_sub(1)).is_some()
    }

    fn reason_to_ask(&self, state: &State, ask: Ask, now: u64) -> Option<WaitReason> {
        if !self.playable(ask.actor, now) || !state.manual.contains(&ask.actor) {
            return None;
        }
        self.information_need(state, ask.actor, ask.topic, ask.commitment, now)
    }

    pub(super) fn prepare_asks(&self, state: &State, input: &Frame) -> Result<BTreeMap<u64, Intent>, String> {
        let mut asks = BTreeMap::new();
        if input.asks.is_empty() {
            return Ok(asks);
        }
        let prior_tick = state.next_tick.saturating_sub(1);
        for &ask in &input.asks {
            let actor = ask.actor;
            if !state.manual.contains(&actor) || asks.contains_key(&actor) {
                return Err(format!("unauthorized or duplicate player question for {actor}"));
            }
            let reason = self.reason_to_ask(state, ask, prior_tick);
            let prior =
                if reason.is_some() { state.people[&actor].mind.accounts(ask.topic, prior_tick) } else { Vec::new() };
            asks.insert(actor, Intent { ask, reason, prior });
        }
        let mut others = input
            .orders
            .iter()
            .map(|o| o.actor)
            .chain(input.statements.iter().map(|s| s.actor))
            .chain(input.contradictions.iter().map(|c| c.actor));
        if let Some(actor) = others.find(|actor| asks.contains_key(actor)) {
            return Err(format!("multiple player actions for {actor}"));
        }
        Ok(asks)
    }

    pub(super) fn ask(&self, state: &mut State, mut asks: BTreeMap<u64, Intent>, receipt: &mut Receipt) {
        let now = state.next_tick;
        // Recheck each role once, including when there are no channels.
        // A newly delivered answer can cancel an obsolete question.
        for (&actor, intent) in &mut asks {
            intent.reason = intent.reason.and_then(|_| self.reason_to_ask(state, intent.ask, now));
            if intent.reason.is_some() {
                let parents = intent.prior.iter().copied().map(Cause::Observation).collect();
                receipt.record(Cause::Ask { tick: now, actor }, now, parents, &[]);
            }
        }
        if let Some(openings) = self.inquiries.get(&now) {
            let open = &mut Arc::make_mut(&mut state.inquiries).open;
            for opportunity in openings {
                open.insert(opportunity.signal, (opportunity.last, None));
            }
        }
        if state.inquiries.open.is_empty() {
            return;
        }
        let mut choices = BTreeMap::<u64, Candidate>::new();
        // All potential informants for one reply share its private need.
        let mut needs = BTreeMap::new();
        let mut closing = Vec::new();
        for (&key, &(last, tried)) in &state.inquiries.open {
            if now == last {
                closing.push(key);
            }
            let signal = &self.signals[&key];
            let actor = signal.recipient;
            let q = signal.inquiry.as_ref().expect("open question");
            let reason = if let Some(&parent) = self.consultations.get(&signal.id) {
                // A reserved consultation cannot be repurposed as an
                // unrelated question by this actor or its controller.
                *needs.entry(parent).or_insert_with(|| self.consultation_need(state, parent))
            } else if let Some(intent) = asks.get(&actor) {
                let ask = intent.ask;
                if ask.recipient != signal.source
                    || ask.topic != signal.topic
                    || ask.commitment != q.goal
                    || self.stationary(state, actor).is_none()
                {
                    continue;
                }
                intent.reason
            } else {
                self.seeking(state, actor, signal.topic, q.goal)
            };
            if let Some(reason) = reason {
                let choice = Candidate { key, last, tried, reason };
                if choices.get(&actor).is_none_or(|prior| choice.rank() < prior.rank()) {
                    choices.insert(actor, choice);
                }
            }
        }
        // Selection is complete. A failed contact consumes the turn
        // without granting the asker an explanation of what went wrong.
        for (actor, choice) in choices {
            let signal = &self.signals[&choice.key];
            let id = signal.id;
            let q = signal.inquiry.as_ref().expect("selected question");
            let contact = self.contact(state, actor, signal.source, q.medium);
            receipt.asking.push(Asking { signal: id, reason: choice.reason, result: contact.map(|_| ()) });
            let conversations = Arc::make_mut(&mut state.inquiries);
            if q.wait && choice.tried.is_none() {
                // Both delays and the dispatch window are checked at
                // assembly. Contact failure cannot extend this deadline.
                let due = signal.dispatch.max(now + q.delay) + signal.delay;
                let goal = q.goal.expect("waiting requires a goal");
                conversations.reviews.expect(actor, Expectation { signal: id, goal, due });
            }
            let Ok((from, to)) = contact else {
                conversations.open.insert(choice.key, (choice.last, Some(now)));
                continue;
            };
            conversations.open.remove(&choice.key);
            conversations.pending.insert((now + q.delay, id), choice.key);
            let mut evidence = q.evidence.clone();
            if let Some(goal) = q.goal {
                let goal = self.cast[&actor].goals.iter().find(|g| g.id == goal).expect("checked inquiry goal");
                evidence.extend(&goal.evidence);
            }
            if matches!(q.medium, Medium::Radius { .. }) {
                self.program.cite_points(from, to, &mut evidence);
            }
            let accounts = state.people[&actor].mind.accounts(signal.topic, now);
            let mut parents = accounts.into_iter().map(Cause::Observation).collect();
            if let Some(goal) = q.goal {
                self.cast[&actor].explain_activation(goal, &mut parents, &mut evidence);
            }
            if let Some(parent) = self.consultations.get(&id) {
                let reply = &self.signals[parent];
                parents.push(Cause::QuestionHeard(reply.id));
                evidence.extend(&reply.confirmation.as_ref().expect("checked verification").evidence);
            }
            if asks.contains_key(&actor) {
                parents.push(Cause::Ask { tick: now, actor });
            }
            receipt.record(Cause::Question(id), now, parents, &evidence);
        }
        for key in closing {
            Arc::make_mut(&mut state.inquiries).open.remove(&key);
        }
    }
}

/// Private record of an available response set aside for an answer.
/// Neither the expected time nor the choice presumes successful contact.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Deferral {
    pub actor: u64,
    pub signal: u64,
    pub preferred: u64,
    pub fallback: u64,
    pub target: u64,
    pub until: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct Expectation {
    signal: u64,
    goal: u64,
    due: u64,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
struct Reviews {
    expected: BTreeMap<u64, Vec<Expectation>>,
    due: BTreeMap<u64, BTreeSet<u64>>,
    waiting: BTreeMap<u64, u64>,
}

impl Reviews {
    fn expect(&mut self, actor: u64, answer: Expectation) {
        self.due.entry(answer.due).or_default().insert(actor);
        self.expected.entry(actor).or_default().push(answer);
    }
}

impl Conversations {
    /// Control transfer and earlier decisions disarm their timer. The
    /// expectation itself remains relevant until the estimated reply.
    pub(super) fn disarm(queue: &mut Arc<Self>, actor: u64) {
        if queue.reviews.waiting.contains_key(&actor) {
            Arc::make_mut(queue).reviews.waiting.remove(&actor);
        }
    }

    fn review_due(state: &mut State) {
        let now = state.next_tick;
        if !state.inquiries.reviews.due.contains_key(&now) {
            return;
        }
        let reviews = &mut Arc::make_mut(&mut state.inquiries).reviews;
        for actor in reviews.due.remove(&now).expect("review time") {
            let group = reviews.expected.get_mut(&actor).expect("pending estimate");
            group.retain(|entry| entry.due > now);
            if group.is_empty() {
                reviews.expected.remove(&actor);
            }
            if reviews.waiting.get(&actor) == Some(&now) {
                reviews.waiting.remove(&actor);
                state.people.get_mut(&actor).unwrap().wake = true;
                state.ready.push(actor);
            }
        }
    }

    pub(super) fn consider(
        queue: &mut Arc<Self>,
        actor: u64,
        person: &Resident,
        rule: Option<&minds::Corroboration>,
        decision: &minds::Decision,
        now: u64,
    ) -> Option<Deferral> {
        Self::disarm(queue, actor);
        let (fallback, proposal) = decision.chosen.as_ref()?;
        let pending = queue.reviews.expected.get(&actor)?;
        let agenda = person.agenda.as_ref()?;
        let &expected = pending
            .iter()
            .filter(|e| agenda.can_wait_for(now, &person.mind, rule, decision, e.goal, e.due))
            .min_by_key(|e| (e.due, e.signal))?;
        Arc::make_mut(queue).reviews.waiting.insert(actor, expected.due);
        Some(Deferral {
            actor,
            signal: expected.signal,
            preferred: expected.goal,
            fallback: *fallback,
            target: proposal.target,
            until: expected.due,
        })
    }
}
