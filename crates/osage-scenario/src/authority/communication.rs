// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

pub(super) struct Request {
    claim: Statement,
    instead: Option<u64>,
    ready: bool,
    prior: Vec<u64>,
}

impl Contradiction {
    fn held(self) -> Statement {
        Statement { actor: self.actor, recipient: self.recipient, topic: self.topic, value: self.believed }
    }

    /// Check only the speaker's own information, never hidden opportunities.
    pub fn supported_by(self, state: &State) -> bool {
        self.believed != self.said && self.held().supported_by(state)
    }
}

impl Statement {
    /// The role's own committed belief. Never consult a listener or a
    /// channel here, even when the recipient does not exist.
    pub fn supported_by(self, state: &State) -> bool {
        state.belief(self.actor, self.topic) == Some(Belief::Known(self.value))
    }
}

pub(super) fn requests(state: &State, input: &Frame) -> Result<BTreeMap<u64, Request>, String> {
    let mut requests = BTreeMap::new();
    let statements = input.statements.iter().map(|&s| (s, None));
    let alternatives = input.contradictions.iter().map(|c| (c.held(), Some(c.said)));
    for (claim, instead) in statements.chain(alternatives) {
        let actor = claim.actor;
        if !state.manual.contains(&actor) || requests.contains_key(&actor) {
            return Err(format!("unauthorized or duplicate player statement for {actor}"));
        }
        // A later report may agree and supersede the account the player
        // chose. Capture those IDs before delivery compacts the mind.
        let ready = instead != Some(claim.value) && claim.supported_by(state);
        let prior = if ready {
            state.people[&actor].mind.support(claim.topic, state.next_tick.saturating_sub(1))
        } else {
            Vec::new()
        };
        requests.insert(actor, Request { claim, instead, ready, prior });
    }
    if let Some(order) = input.orders.iter().find(|o| requests.contains_key(&o.actor)) {
        return Err(format!("multiple player actions for {}", order.actor));
    }
    Ok(requests)
}

impl Receipt {
    /// Author-only differences at dispatch, before interpretation or loss.
    pub fn contradictions(&self) -> impl Iterator<Item = (u64, u64, u64)> + '_ {
        self.supports.keys().filter_map(|&cause| match cause {
            Cause::Contradiction { signal, believed, said } => Some((signal, believed, said)),
            _ => None,
        })
    }

    /// An acknowledgement covers the speaker's attempt only. The same
    /// result is returned for missing contact and successful transmission.
    pub fn statement_result(&self, tick: u64, actor: u64) -> Result<(), Refusal> {
        self.supports.contains_key(&Cause::Statement { tick, actor }).then_some(()).ok_or(Refusal::UnsupportedStatement)
    }
}

impl Signal {
    /// An alternative requires the exact pair the player selected or a
    /// separate belief of the autonomous speaker at the instant of dispatch.
    fn select_alternative(
        &self,
        believed: u64,
        request: Option<&Request>,
        speaker: &Mind,
        tick: u64,
        support: &mut Vec<u64>,
    ) -> Result<Option<&AlternativeReport>, Dispatch> {
        let rule = self.alternative.as_ref().filter(|r| r.believed == believed);
        if let Some(request) = request {
            // Ordinary speech is always sincere. A mismatch leaves the
            // instruction available for the next eligible channel.
            let Some(said) = request.instead else { return Ok(None) };
            return rule.filter(|r| r.said == said).map(Some).ok_or(Dispatch::UnderControl(self.id));
        }
        let Some(motive) = rule.and_then(|r| r.motive) else { return Ok(None) };
        let Some((value, ids)) = speaker.known_with_support(motive.topic, tick) else { return Ok(None) };
        if value != motive.value {
            return Ok(None);
        }
        support.extend(ids);
        Ok(rule)
    }
}

impl Reception {
    pub(super) fn cause(self, id: u64) -> Cause {
        match self {
            Self::Admitted => Cause::Observation(id),
            Self::Ignored | Self::Untrusted | Self::Superseded => Cause::Reception(id),
        }
    }
}

impl Citation {
    /// Resolve only named current support. Author order expresses the
    /// speaker's preference. Observation ID breaks ties in the proof alone.
    fn choose(
        &self,
        speaker: &Mind,
        support: &[u64],
        rules: Option<&minds::Corroboration>,
    ) -> Option<(OriginName, u64)> {
        let mut available = BTreeMap::new();
        for &id in support {
            if let Some(origin) = speaker.origin(id, rules) {
                available.entry(origin).or_insert(id);
            }
        }
        self.names.iter().find_map(|&name| Some((name, *available.get(&name.origin)?)))
    }
}

impl Package {
    pub(super) fn admit(&self, state: &mut State, report: &Observation) -> Result<Reception, String> {
        self.admit_report(state, report, None)
    }

    fn admit_report(
        &self,
        state: &mut State,
        report: &Observation,
        cited_origin: Option<u64>,
    ) -> Result<Reception, String> {
        use minds::Admission;
        let actor = report.recipient;
        let person = state.people.get_mut(&actor).unwrap();
        match person.mind.observe_live_cited(report, state.next_tick, cited_origin).map_err(|why| why.to_string())? {
            Admission::Untrusted => return Ok(Reception::Untrusted),
            Admission::Superseded => return Ok(Reception::Superseded),
            Admission::Duplicate => return Err(format!("duplicate live observation {}", report.id)),
            Admission::Admitted => {}
        }
        // Build-time validation reserves all observation IDs. Earlier
        // decisions are inspected on a restored run, never on this mind.
        person.mind.compact_for_unique_stream(state.next_tick);
        if person.waiting_since(state.next_tick).is_some()
            && let Some(review) = person.journey.as_mut().and_then(|j| j.review.as_mut())
            && report.topic == review.topic
        {
            review.reports.insert(report.id);
        }
        if person.agenda.is_some() {
            person.wake = true;
        } else if self.cast[&actor].policy.topic == report.topic {
            person.triggers.insert(report.id);
            person.wake = true;
        }
        if person.wake {
            state.ready.push(actor);
        }
        Ok(Reception::Admitted)
    }

    pub(super) fn sample(
        &self,
        state: &mut State,
        receipt: &mut Receipt,
        look: &Look,
        inquiry: Option<WaitReason>,
    ) -> Result<bool, String> {
        use spatial::sight::Visibility;
        let tick = state.next_tick;
        let actor = look.actor;
        let origin = self
            .stationary(state, actor)
            .filter(|_| look.subject.is_none_or(|subject| self.stationary(state, subject) == Some(look.target)));
        let visibility = origin
            .map_or(Visibility::Unavailable, |from| self.program.visibility(from, look.target, tick, look.radius_cm));
        let report = if let (Some(from), Visibility::Clear) = (origin, visibility) {
            let report = Observation {
                id: look.id,
                recipient: actor,
                source: actor,
                topic: look.topic,
                value: look.target,
                revision: look.revision,
                observed: tick,
                delivered: tick,
                expires: None,
            };
            let reception = self.admit(state, &report)?;
            let mut basis = look.evidence.clone();
            let mut parents = Vec::new();
            if let Some(id) = look.search.and_then(|search| search.goal) {
                let goal = self.cast[&actor].goals.iter().find(|g| g.id == id).expect("search goal");
                basis.extend(&goal.evidence);
                self.cast[&actor].explain_activation(id, &mut parents, &mut basis);
            }
            self.program.cite_points(from, look.target, &mut basis);
            if let Some(subject) = look.subject {
                // These supports are private to the author. The report
                // contains only the observed value, never a journey.
                basis.extend(&self.program.space.people()[&subject].evidence);
                let person = &state.people[&subject];
                if let Some(journey) = &person.journey {
                    parents.push(Cause::Attempt { tick: journey.began, actor: subject });
                } else if let Some(event) = person.arrived {
                    parents.push(Cause::Event(event.get()));
                }
            }
            receipt.record(reception.cause(look.id), tick, parents, &basis);
            Some(report)
        } else {
            None
        };
        receipt.sights.push(Sight { id: look.id, visibility, inquiry, report });
        Ok(visibility == Visibility::Clear)
    }

    pub(super) fn contact(
        &self,
        state: &State,
        source: u64,
        recipient: u64,
        medium: Medium,
    ) -> Result<(u64, u64), ContactError> {
        use history::place::Range;
        let absent = ContactError::NoContact;
        let from = self.stationary(state, source).ok_or(absent)?;
        let to = self.stationary(state, recipient).ok_or(absent)?;
        let present = match medium {
            Medium::Together => from == to,
            Medium::Directed { from: a, to: b } => from == a && to == b,
            Medium::Radius { cm } if self.program.site().is_some() => {
                match self.program.range(from, to, state.next_tick, cm) {
                    Some(Range::Uncertain) => return Err(ContactError::UncertainRange),
                    Some(Range::Within) => true,
                    Some(Range::Outside) | None => false,
                }
            }
            Medium::Radius { cm } => self.program.frames.within(from, to, state.next_tick, cm),
        };
        present.then_some((from, to)).ok_or(absent)
    }

    pub(super) fn dispatch(
        &self,
        state: &mut State,
        changes: &[Change],
        mut requests: BTreeMap<u64, Request>,
        receipt: &mut Receipt,
    ) -> Result<(), String> {
        let tick = state.next_tick;
        for (&actor, request) in &mut requests {
            let Statement { topic, value, .. } = request.claim;
            let mind = &state.people[&actor].mind;
            request.ready &= self.playable(actor, tick) && mind.belief(topic, tick) == Belief::Known(value);
            if request.ready {
                let parents = request.prior.iter().copied().map(Cause::Observation).collect();
                receipt.record(Cause::Statement { tick, actor }, tick, parents, &[]);
            }
        }
        let mut edits = BTreeMap::new();
        for change in changes {
            let id = change.signal;
            let signal = self.signals.get(&(tick, id)).ok_or_else(|| format!("signal {id} is not scheduled now"))?;
            let op = match change.adjustment {
                Adjustment::Miss => Operation::Miss,
                Adjustment::Ignore => Operation::Ignore,
                Adjustment::Delay { extra } => {
                    // An accepted intervention must fit even if the speaker
                    // becomes ready only on the last eligible tick.
                    let latest = signal.last_delivery().expect("checked signal");
                    if extra == 0 || extra >= self.program.duration - latest {
                        return Err(format!("invalid delay for signal {id}"));
                    }
                    Operation::Delay
                }
            };
            if !signal.permitted.contains(&op) || edits.insert(id, change.adjustment).is_some() {
                return Err(format!("forbidden or duplicate intervention on signal {id}"));
            }
        }
        // Old opportunities precede new ones in (opening, ID) order.
        // Clone the index only on mutation, even across a long wait.
        let unsent = state.unsent.clone();
        let waiting = unsent.iter().map(|(key, &edit)| (&self.signals[key], edit));
        let opening = self.signals.range((tick, 0)..=(tick, u64::MAX)).map(|(_, s)| (s, edits.get(&s.id).copied()));
        for (signal, edit) in waiting.chain(opening) {
            let request = requests
                .get_mut(&signal.source)
                .filter(|r| r.claim.recipient == signal.recipient && r.claim.topic == signal.topic);
            let result = self.try_send(state, signal, edit, request, receipt);
            let retry = !matches!(result, Dispatch::Sent(_)) && signal.before.is_some_and(|end| tick + 1 < end);
            let key = (signal.dispatch, signal.id);
            if retry && tick == signal.dispatch {
                Arc::make_mut(&mut state.unsent).insert(key, edit);
            } else if !retry && tick != signal.dispatch {
                Arc::make_mut(&mut state.unsent).remove(&key);
            }
            if !retry && signal.inquiry.is_some() && state.inquiries.received.contains(&signal.id) {
                Arc::make_mut(&mut state.inquiries).received.remove(&signal.id);
            }
            receipt.dispatches.push(result);
        }
        Ok(())
    }

    fn try_send(
        &self,
        state: &mut State,
        signal: &Signal,
        adjustment: Option<Adjustment>,
        request: Option<&mut Request>,
        receipt: &mut Receipt,
    ) -> Dispatch {
        let id = signal.id;
        let tick = state.next_tick;
        if signal.inquiry.is_some() {
            if !state.inquiries.received.contains(&id) {
                return Dispatch::NotAsked(id);
            }
            if state.manual.contains(&signal.source)
                && (request.is_none() || receipt.supports.contains_key(&Cause::QuestionHeard(id)))
            {
                return Dispatch::UnderControl(id);
            }
        }
        // A correction must not cause a different value to be sent on
        // this address. An earlier success also consumes this tick's choice.
        let manual = state.manual.contains(&signal.source);
        if request.as_ref().is_some_and(|r| !r.ready)
            || (manual && request.is_none() && (signal.alternative.is_some() || signal.confirmation.is_some()))
        {
            return Dispatch::UnderControl(id);
        }
        let (from, to) = match self.contact(state, signal.source, signal.recipient, signal.medium) {
            Ok(pair) => pair,
            Err(ContactError::NoContact) => return Dispatch::NoContact(id),
            Err(ContactError::UncertainRange) => return Dispatch::UncertainRange(id),
        };
        let speaker = &state.people[&signal.source].mind;
        let Some((believed, mut support)) = speaker.known_with_support(signal.topic, tick) else {
            return Dispatch::UnknownOrDisputed(id);
        };
        // A scheduled opportunity cannot speak for a player about
        // their own result. An unrelated automatic announcement is unchanged.
        if request.is_none()
            && manual
            && self.cast[&signal.source].outcome_memories.iter().any(|m| support.contains(&m.id))
        {
            return Dispatch::UnderControl(id);
        }
        if let Some((known, required)) = self.missing_origins(signal, speaker, &support) {
            let mut parents: Vec<_> = support.into_iter().map(Cause::Observation).collect();
            if signal.inquiry.is_some() {
                parents.push(Cause::QuestionHeard(id));
            }
            if request.is_some() {
                parents.push(Cause::Statement { tick, actor: signal.source });
            }
            let rule = signal.confirmation.as_ref().expect("checked report");
            receipt.record(Cause::Withheld { signal: id, tick }, tick, parents, &rule.evidence);
            return Dispatch::Withheld { signal: id, known, required };
        }
        let selected = match signal.select_alternative(believed, request.as_deref(), speaker, tick, &mut support) {
            Ok(choice) => choice,
            Err(reason) => return reason,
        };
        // A motive can explain different words but cannot be quoted as
        // their source. A quoted label is frozen with the message.
        let citation = signal.citation.as_ref().filter(|_| selected.is_none()).and_then(|rule| {
            let (name, id) = rule.choose(speaker, &support, self.corroboration.get(&signal.source))?;
            Some((name, id, &rule.evidence))
        });
        let mut parents: Vec<_> = support.into_iter().map(Cause::Observation).collect();
        let said = selected.map_or(believed, |rule| rule.said);
        let (content, mut basis) = if let Some(language) = signal.language {
            let Some((utterance, evidence)) = self.vocabulary.express(signal.source, signal.topic, language, said)
            else {
                return Dispatch::Inexpressible(id);
            };
            (Content::Spoken(utterance), evidence)
        } else {
            (Content::Direct(said), Vec::new())
        };
        basis.extend(&signal.evidence);
        if let Some(rule) = &signal.confirmation {
            basis.extend(&rule.evidence);
        }
        if matches!(signal.medium, Medium::Radius { .. }) {
            self.program.cite_points(from, to, &mut basis);
        }
        let extra = if let Some(Adjustment::Delay { extra }) = adjustment { extra } else { 0 };
        let delivered = tick + signal.delay + extra;
        let cited_origin = citation.map(|(name, observation, evidence)| {
            let cause = Cause::Citation { signal: id, origin: name.origin, cited_as: name.cited_as };
            receipt.record(cause, tick, vec![Cause::Observation(observation)], evidence);
            parents.push(cause);
            name.cited_as
        });
        let pending = Pending { opening: signal.dispatch, dispatch: tick, content, cited_origin, adjustment };
        Arc::make_mut(&mut state.pending).insert((delivered, id), pending);
        let mut statement = request.map(|r| {
            r.ready = false;
            Cause::Statement { tick, actor: signal.source }
        });
        if let Some(rule) = selected {
            // The observations explain the choice. They are never evidence
            // that the selected words are true.
            let choice = Cause::Contradiction { signal: id, believed, said };
            parents.extend(statement.take());
            receipt.record(choice, tick, parents, &rule.evidence);
            parents = vec![choice];
        }
        if signal.inquiry.is_some() {
            parents.push(Cause::QuestionHeard(id));
        }
        parents.extend(statement);
        receipt.record(Cause::Dispatch(id), tick, parents, &basis);
        Dispatch::Sent(id)
    }

    pub(super) fn deliver(&self, state: &mut State, receipt: &mut Receipt) -> Result<Hearings, String> {
        let mut hearings = Hearings::new();
        let now = state.next_tick;
        // The channel is sampled at dispatch. A listener leaving the
        // scenario before delivery still cannot receive the report.
        while state.pending.first_key_value().is_some_and(|(&(tick, _), _)| tick == now) {
            let ((_, id), Pending { opening, dispatch, content, cited_origin, adjustment }) =
                Arc::make_mut(&mut state.pending).pop_first().unwrap();
            let signal = &self.signals[&(opening, id)];
            let actor = signal.recipient;
            if adjustment == Some(Adjustment::Miss) || !self.program.space.people()[&actor].present(now) {
                receipt.missed.push(id);
                continue;
            }
            let (topic, value, parents, basis) = match content {
                Content::Direct(value) => (signal.topic, value, vec![Cause::Dispatch(id)], vec![]),
                Content::Spoken(utterance) => {
                    receipt.sounds.push(Sound {
                        id,
                        source: signal.source,
                        recipient: actor,
                        delivered: now,
                        utterance,
                    });
                    receipt.record(Cause::Sound(id), now, vec![Cause::Dispatch(id)], &[]);
                    let mind = &state.people[&actor].mind;
                    if adjustment != Some(Adjustment::Ignore) && mind.learning_rule(utterance.language).is_some() {
                        hearings.entry(actor).or_default().0.push(minds::learning::Exposure {
                            id,
                            source: signal.source,
                            utterance,
                        });
                    }
                    let Some(reading) = mind.interpret(&self.vocabulary, utterance) else { continue };
                    let mut parents = vec![Cause::Sound(id)];
                    parents.extend(reading.lessons.into_iter().map(Cause::Lesson));
                    let meaning = reading.meaning;
                    (meaning.topic, meaning.value, parents, meaning.evidence)
                }
            };
            let report = Observation {
                id,
                recipient: actor,
                source: signal.source,
                topic,
                value,
                revision: signal.revision_at(dispatch).expect("checked dispatch window and revision"),
                observed: dispatch,
                delivered: now,
                expires: None,
            };
            let reception = if adjustment == Some(Adjustment::Ignore) {
                Reception::Ignored
            } else {
                self.admit_report(state, &report, cited_origin)?
            };
            receipt.record(reception.cause(id), now, parents, &basis);
            let cited_origin = cited_origin.filter(|_| reception == Reception::Admitted);
            receipt.heard.push(Heard { report, reception, cited_origin });
        }
        Ok(hearings)
    }

    /// Every delivery at this tick used the previous vocabulary. Only
    /// observations already admitted to the listener can ground a word.
    pub(super) fn learn(&self, state: &mut State, receipt: &mut Receipt, mut hearings: Hearings) -> Result<(), String> {
        if hearings.is_empty() {
            return Ok(());
        }
        for report in receipt.sights.iter().filter_map(|s| s.report.as_ref()) {
            if let Some((_, sights)) = hearings.get_mut(&report.recipient) {
                sights.push(report.id);
            }
        }
        for (actor, (sounds, sights)) in hearings {
            if sights.is_empty() {
                continue;
            }
            let mind = &mut state.people.get_mut(&actor).unwrap().mind;
            for lesson in mind.learn(&self.vocabulary, state.next_tick, &sounds, &sights)? {
                let rule = mind.learning_rule(lesson.utterance.language).expect("configured language");
                receipt.record(
                    Cause::Lesson(lesson.sounds[0]),
                    state.next_tick,
                    super::lesson_parents(&lesson),
                    &rule.evidence,
                );
                receipt.lessons.push(lesson);
            }
        }
        Ok(())
    }
}

type Hearings = BTreeMap<u64, (Vec<minds::learning::Exposure>, Vec<u64>)>;
