// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

#[cfg(test)]
mod tests;

struct Request {
    order: Order,
    proposal: Option<Proposal>,
    goal: Option<u64>,
}

impl Receipt {
    fn commit_event(
        &mut self,
        last: &mut u64,
        mut event: Event,
        parent: Cause,
        basis: &[u64],
    ) -> Result<Cause, String> {
        *last = last.checked_add(1).ok_or("event ID overflow")?;
        event.id = *last;
        let cause = Cause::Event(event.id);
        self.record(cause, event.tick, vec![parent], basis);
        self.events.push(event);
        Ok(cause)
    }
}

impl State {
    // Movement reads the calendar only when granting a request. Avoid
    // copying both indexes on each staggered arrival in the meantime.
    fn retire_completed(&mut self) -> Result<(), String> {
        let Some(traffic) = &mut self.traffic else { return Ok(()) };
        let expired = self.arrivals.range(..self.next_tick).map(|(_, actors)| actors.len()).sum::<usize>();
        if expired == 0 {
            return Ok(());
        }
        // Reconstructing 256 of 512 journeys cost more than removing
        // their predecessors. Rebuild only for a small surviving tail.
        if traffic.booked() - expired <= traffic.booked() / 4 {
            *traffic = Arc::new(traffic.pending_from(self.next_tick));
            self.arrivals =
                Arc::new(self.arrivals.range(self.next_tick..).map(|(&at, ids)| (at, ids.clone())).collect());
            return Ok(());
        }
        while self.arrivals.first_key_value().is_some_and(|(&tick, _)| tick < self.next_tick) {
            let (tick, actors) = Arc::make_mut(&mut self.arrivals).pop_first().unwrap();
            let traffic = Arc::make_mut(traffic);
            for actor in actors {
                if !traffic.finish(actor, tick) {
                    return Err(format!("missing passage booking on arrival for {actor}"));
                }
            }
        }
        Ok(())
    }
}

impl Package {
    pub(super) fn chosen_goal(
        &self,
        state: &State,
        order: Order,
        now: u64,
    ) -> (Option<Proposal>, Option<minds::TravelForecast>) {
        let actor = order.actor;
        let appraisal = order.pursue.and_then(|id| {
            let person = state.people.get(&actor)?;
            person.agenda.as_ref()?.appraise(id, &person.mind, now, self.corroboration.get(&actor))
        });
        let Some(result) = appraisal else { return (None, None) };
        (result.response.ok().filter(|p| p.target == order.target), result.forecast)
    }

    fn record_estimate(&self, receipt: &mut Receipt, now: u64, estimate: minds::TravelForecast) {
        let actor = estimate.actor;
        let goal = estimate.goal;
        let member = &self.cast[&actor];
        let policy = member.travel_memory.as_ref().expect("only enabled roles remember trips");
        let mut basis = policy.evidence.clone();
        basis.extend(&member.goals.iter().find(|g| g.id == goal).expect("pending goal").evidence);
        let mut parents: Vec<_> = estimate.reports.iter().copied().map(Cause::Observation).collect();
        if let Some(preference) = &estimate.preference {
            parents.extend(preference.other_reports.iter().copied().map(Cause::Observation));
            parents.extend(preference.checks.iter().copied().map(Cause::Assessment));
        }
        parents.extend(estimate.samples.iter().map(|t| Cause::Attempt { tick: t.began, actor }));
        member.explain_activation(goal, &mut parents, &mut basis);
        receipt.record(Cause::TravelEstimate { tick: now, actor, goal }, now, parents, &basis);
        receipt.forecasts.entry(actor).or_default().push(estimate);
    }

    // A changed target needs direct support from the new statements.
    // Re-evaluate only the actual commitment, even after a manual choice.
    fn reconsider(&self, actor: u64, person: &mut Resident, now: u64, receipt: &mut Receipt) -> Option<Request> {
        let began = person.waiting_since(now)?;
        let journey = person.journey.as_mut()?;
        let review = journey.review.as_mut()?;
        if review.reports.is_empty() {
            return None;
        }
        let reports = std::mem::take(&mut review.reports);
        let goal = journey.goal;
        let proposal = match goal {
            Some(id) => {
                let choice = person.agenda.as_ref()?.appraise(id, &person.mind, now, self.corroboration.get(&actor))?;
                if let Some(estimate) = choice.forecast {
                    self.record_estimate(receipt, now, estimate);
                }
                choice.response.ok()?
            }
            None => person.mind.propose(now)?,
        };
        if !proposal.evidence.iter().any(|id| reports.contains(id)) {
            return None;
        }
        // One response to this batch, including a decision to continue.
        // Agenda obligations have their own completion and wake rules.
        if goal.is_none() {
            person.triggers.clear();
            person.wake = false;
        }
        if proposal.target == journey.target {
            return None;
        }
        let order = Order::travel(actor, proposal.target).instead_of_wait(began);
        Some(Request { order, proposal: Some(proposal), goal })
    }

    pub(super) fn travel(&self, state: &mut State, orders: &[Order], receipt: &mut Receipt) -> Result<(), String> {
        let now = state.next_tick;
        let mut requests = BTreeMap::new();
        for &order in orders {
            let actor = order.actor;
            if !state.manual.contains(&actor) || requests.contains_key(&actor) {
                return Err(format!("unauthorized or duplicate player order for {actor}"));
            }
            let (proposal, forecast) = self.chosen_goal(state, order, now);
            if let Some(estimate) = forecast {
                self.record_estimate(receipt, now, estimate);
            }
            let goal = order.pursue.filter(|_| proposal.is_some());
            requests.insert(actor, Request { order, proposal, goal });
        }
        // All decisions see the same pre-movement world. Never ask the
        // physical graph which locations the actor should believe in.
        if let Some(due) = self.schedule.get(&now) {
            for &actor in due {
                let person = state.people.get_mut(&actor).unwrap();
                person.mind.compact_for_unique_stream(now);
                if person.agenda.is_some() {
                    person.wake = true;
                    state.ready.push(actor);
                }
            }
        }
        self.review_goals(state);
        state.review_meetings();
        state.ready.sort_unstable();
        state.ready.dedup();
        for actor in state.ready.drain(..) {
            // The default wait suspends travel entirely. A protected
            // meeting admits only the carrier's own last-chance review.
            let hold = state.priorities.hold(actor);
            if hold.is_none() && state.meetings.contains(actor) {
                continue;
            }
            let person = state.people.get_mut(&actor).unwrap();
            if state.manual.contains(&actor) {
                // A report during another controller's trip stays pending
                // until a player responds or gives the role back.
                continue;
            }
            if !self.cast[&actor].mobile || !self.program.space.people()[&actor].present(now) {
                person.wake = false;
                person.triggers.clear();
                continue;
            }
            if !person.wake {
                continue;
            }
            if person.journey.is_some() {
                if let Some(request) = self.reconsider(actor, person, now, receipt) {
                    requests.insert(actor, request);
                }
                continue;
            }
            person.wake = false;
            let (goal, proposal) = if let Some(hold) = hold {
                let agenda = person.agenda.as_ref().expect("meeting requires a goal");
                let Some(review) =
                    agenda.review_wait(hold.commitment, &person.mind, now, self.corroboration.get(&actor))
                else {
                    return Err(format!("inactive meeting commitment for {actor}"));
                };
                priority::Reviews::reschedule(&mut state.priorities, actor, hold, review.next_review);
                for estimate in review.forecasts {
                    self.record_estimate(receipt, now, estimate);
                }
                let Some(urgent) = review.urgent else { continue };
                receipt.interruptions.insert(
                    actor,
                    PriorityChange {
                        meeting: hold.meeting,
                        commitment: hold.commitment,
                        urgent: urgent.goal,
                        estimated_ticks: urgent.estimated_ticks,
                        reason: urgent.reason,
                    },
                );
                (Some(urgent.goal), urgent.proposal)
            } else if let Some(agenda) = &person.agenda {
                let (decision, forecasts) = agenda.deliberate(&person.mind, now, self.corroboration.get(&actor));
                for estimate in forecasts {
                    self.record_estimate(receipt, now, estimate);
                }
                let later = inquiry::Conversations::consider(
                    &mut state.inquiries,
                    actor,
                    person,
                    self.corroboration.get(&actor),
                    &decision,
                    now,
                );
                receipt.waiting.extend(decision.waiting.into_iter().map(|(id, why)| (actor, id, why)));
                if let Some(record) = later {
                    receipt.deferred.push(record);
                    continue;
                }
                let Some((goal, proposal)) = decision.chosen else { continue };
                (Some(goal), proposal)
            } else {
                let triggers = std::mem::take(&mut person.triggers);
                let Some(proposal) = person.mind.propose(now) else { continue };
                // A report received on a journey may be memory by the
                // first free tick. Stale or superseded reports cannot act.
                if !proposal.evidence.iter().any(|id| triggers.contains(id)) {
                    continue;
                }
                (None, proposal)
            };
            let order = Order::travel(actor, proposal.target);
            requests.insert(actor, Request { order, proposal: Some(proposal), goal });
        }
        if !requests.is_empty() {
            state.retire_completed()?;
        }
        let mut withdrawn = BTreeMap::<u64, BTreeSet<u64>>::new();
        let mut starts = Vec::new();
        // All destinations are fixed. Prior admissions stand. Resolve
        // this tick's ties in actor order, independent of input order.
        for (actor, Request { order, proposal, goal }) in requests {
            let mut conflicts = Vec::new();
            let mut encounters = Vec::new();
            let mut reserved = None;
            let person = state.people.get_mut(&actor).unwrap();
            let result = if !self.program.space.people()[&actor].present(now) {
                Err(Refusal::Absent)
            } else if order.replace_wait.is_some() && person.waiting_since(now) != order.replace_wait {
                Err(Refusal::StaleWait)
            } else if person.journey.is_some() && order.replace_wait.is_none() {
                Err(Refusal::InTransit)
            } else if order.pursue.is_some() && goal.is_none() {
                Err(Refusal::UnsupportedGoal)
            } else if let Some(traffic) = &mut state.traffic {
                let admission = Arc::make_mut(traffic).request(actor, person.at, order.target, now, order.replace_wait);
                conflicts = admission.conflicts;
                encounters = admission.encounters;
                match admission.route {
                    Some(r) if r.crossings.is_empty() => Err(Refusal::AlreadyThere),
                    Some(r) => {
                        let route = (*r).clone();
                        reserved = Some(r);
                        Ok(route)
                    }
                    None => Err(Refusal::NoPath),
                }
            } else if person.at == order.target {
                Err(Refusal::AlreadyThere)
            } else {
                self.program.space.route(actor, person.at, order.target, now).ok_or(Refusal::NoPath)
            };
            let accepted = result.is_ok() || result == Err(Refusal::AlreadyThere);
            let replaced = if accepted && order.replace_wait.is_some() {
                let prior = person.journey.take().expect("a validated wait has a journey");
                withdrawn.entry(prior.route.arrival).or_default().insert(actor);
                Some(prior.began)
            } else {
                None
            };
            let member = &self.cast[&actor];
            if let Ok(route) = &result {
                starts.push((route.arrival, actor));
                let review = proposal
                    .as_ref()
                    .filter(|_| member.reconsider_wait.is_some() && route.crossings[0].depart > now)
                    .map(|p| Box::new(WaitReview { topic: p.topic, reports: BTreeSet::new() }));
                person.journey = Some(Journey {
                    began: now,
                    target: order.target,
                    route: reserved.unwrap_or_else(|| Arc::new(route.clone())),
                    goal,
                    review,
                });
            }
            if (proposal.is_none() || order.pursue.is_some()) && accepted {
                person.triggers.clear();
                person.wake = false;
            }
            if result == Err(Refusal::AlreadyThere)
                && let Some(goal) = goal
                && member.offer.as_ref().and_then(|o| o.goal) != Some(goal)
                && member.finish_goal(person, goal, now, Some(Cause::Attempt { tick: now, actor }), receipt)
            {
                person.wake = true;
                state.ready.push(actor);
            }
            let mut parents: Vec<_> =
                proposal.iter().flat_map(|p| p.evidence.iter().copied()).map(Cause::Observation).collect();
            if let Some(preference) = proposal.as_ref().and_then(|p| p.preference.as_deref()) {
                parents.extend(preference.other_reports.iter().copied().map(Cause::Observation));
                parents.extend(preference.checks.iter().copied().map(Cause::Assessment));
            }
            if let Some(estimates) = receipt.forecasts.get(&actor) {
                parents.extend(estimates.iter().map(|e| Cause::TravelEstimate { tick: now, actor, goal: e.goal }));
            }
            let mut basis = member.evidence.clone();
            if let Some(change) = receipt.interruptions.get(&actor) {
                parents.push(change.meeting);
                let policy = member.offer.as_ref().and_then(|o| o.wait_for_recipient.as_ref()).expect("meeting policy");
                basis.extend(&policy.evidence);
            }
            // The original intention prompted an autonomous reconsideration
            // even if the authority could not grant the new request.
            if let Some(tick) = order.replace_wait
                && order.pursue.is_none()
                && proposal.is_some()
                && let Some(rule) = &member.reconsider_wait
            {
                basis.extend(&rule.evidence);
                parents.push(Cause::Attempt { tick, actor });
            } else if let Some(tick) = replaced {
                parents.push(Cause::Attempt { tick, actor });
            }
            if let Some(chosen) = member.goals.iter().find(|g| Some(g.id) == goal) {
                basis.extend(&chosen.evidence);
                member.explain_activation(chosen.id, &mut parents, &mut basis);
            }
            if let Ok(route) = &result {
                for step in &route.crossings {
                    basis.extend(&self.program.space.links()[&step.link].evidence);
                }
            }
            if !conflicts.is_empty() || !encounters.is_empty() {
                let mut blockers = BTreeSet::new();
                for conflict in &conflicts {
                    basis.extend(&self.program.space.links()[&conflict.link].evidence);
                    blockers.extend(
                        conflict.occupants_at_end.iter().map(|b| Cause::Attempt { tick: b.tick, actor: b.actor }),
                    );
                }
                for hit in &encounters {
                    basis.extend(&self.program.space.links()[&hit.link].evidence);
                    basis.extend(&self.program.space.links()[&hit.other_link].evidence);
                    blockers.insert(Cause::Attempt { tick: hit.booking.tick, actor: hit.booking.actor });
                }
                parents.extend(blockers);
            }
            receipt.record(Cause::Attempt { tick: now, actor }, now, parents, &basis);
            receipt.attempts.push(Attempt { order, proposal, goal, result, conflicts, encounters, replaced });
        }
        if !withdrawn.is_empty() || !starts.is_empty() {
            let arrivals = Arc::make_mut(&mut state.arrivals);
            // Remove earlier commitments first. A replacement can be due
            // on the same tick, and many actors can share the same boat.
            for (arrival, actors) in withdrawn {
                let due = arrivals.get_mut(&arrival).expect("a committed trip schedules an arrival");
                due.retain(|id| !actors.contains(id));
                if due.is_empty() {
                    arrivals.remove(&arrival);
                }
            }
            for (arrival, actor) in starts {
                arrivals.entry(arrival).or_default().push(actor);
            }
        }
        Ok(())
    }

    pub(super) fn arrivals(&self, state: &mut State, receipt: &mut Receipt) -> Result<(), String> {
        let now = state.next_tick;
        let mut due = if state.traffic.is_some() {
            let due = state.arrivals.get(&now).cloned().unwrap_or_default();
            if !due.is_empty() && state.arrivals.last_key_value().is_some_and(|(&tick, _)| tick == now) {
                state.arrivals = Arc::default();
                state.traffic = self.program.traffic().map(Arc::new);
            }
            due
        } else if state.arrivals.contains_key(&now) {
            Arc::make_mut(&mut state.arrivals).remove(&now).unwrap()
        } else {
            Vec::new()
        };
        // Different departure ticks can feed the same arrival phase.
        due.sort_unstable();
        let mut offers = BTreeMap::new();
        for attempt in &receipt.attempts {
            if let Some(goal) = attempt.goal
                && attempt.result == Err(Refusal::AlreadyThere)
                && self.cast[&attempt.order.actor].offer.as_ref().and_then(|o| o.goal) == Some(goal)
            {
                let actor = attempt.order.actor;
                offers.insert(actor, (attempt.order.target, Cause::Attempt { tick: now, actor }));
            }
        }
        let arrivals = receipt.events.len();
        for actor in due {
            let person = state.people.get_mut(&actor).unwrap();
            let role = &self.cast[&actor];
            let journey = person.journey.take().expect("only a committed journey schedules an arrival");
            debug_assert_eq!(journey.route.arrival, now);
            if let Some(memory) = &role.travel_memory {
                let trip = minds::CompletedTrip {
                    actor,
                    from: person.at,
                    to: journey.target,
                    began: journey.began,
                    arrived: now,
                };
                if !person.mind.remember_trip_live(trip, now, memory.journeys) {
                    return Err(format!("inconsistent personal travel history for {actor}"));
                }
            }
            person.at = journey.target;
            if person.agenda.is_some() {
                person.wake = true;
            }
            if person.wake {
                state.ready.push(actor);
            }
            let arrival = receipt.commit_event(
                &mut state.last_event,
                Event {
                    id: 0,
                    simultaneous_with: receipt.events.get(arrivals).map(|e| e.id),
                    tick: now,
                    verb: role.policy.verb,
                    actor,
                    recipient: None,
                    object: None,
                    place: person.at,
                },
                Cause::Attempt { tick: journey.began, actor },
                &role.evidence,
            )?;
            person.arrived = std::num::NonZeroU64::new(state.last_event);
            if let Some(goal) = journey.goal
                && role.offer.as_ref().and_then(|o| o.goal) != Some(goal)
            {
                role.finish_goal(person, goal, now, Some(arrival), receipt);
            }
            if let Some(offer) = &role.offer
                && (offer.goal.is_none() || offer.goal == journey.goal)
            {
                offers.insert(actor, (person.at, arrival));
            }
        }
        let due = state.meetings.due(now, &receipt.attempts);
        self.exchange(state, receipt, offers, due)
    }

    // Test continuous contact after movement against one custody snapshot.
    // The recipient's future availability is never an input to a proposal.
    pub(super) fn exchange(
        &self,
        state: &mut State,
        receipt: &mut Receipt,
        offers: BTreeMap<u64, (u64, Cause)>,
        mut actors: BTreeSet<u64>,
    ) -> Result<(), String> {
        let now = state.next_tick;
        if actors.is_empty() && offers.is_empty() && state.standing.is_empty() {
            return Ok(());
        }
        actors.extend(offers.keys().chain(state.standing.keys()).copied());
        let mut waiting = BTreeMap::new();
        let mut transfers = Vec::new();
        let mut protected = Vec::new();
        let first_offer = receipt.events.len();
        for from in actors {
            let member = &self.cast[&from];
            let offer = member.offer.as_ref().expect("only authored offers can be pending");
            let commitment = offer.goal.map(|id| member.goals.iter().find(|g| g.id == id).unwrap());
            if offer.wait_for_recipient.as_ref().is_some_and(|p| p.protect_higher_priority) {
                protected.push((from, offer.goal.expect("waiting requires a goal")));
            }
            let Some((place, parent)) =
                self.check_handover(state, receipt, from, offers.get(&from).copied(), offer, commitment)
            else {
                continue;
            };
            let to = offer.recipient;
            let item = offer.object;
            let previous = state.standing.get(&from);
            let offered = match previous {
                Some(standing) => standing.event,
                None => receipt.commit_event(
                    &mut state.last_event,
                    Event {
                        id: 0,
                        simultaneous_with: receipt.events.get(first_offer).map(|e| e.id),
                        tick: now,
                        verb: offer.verb,
                        actor: from,
                        recipient: Some(to),
                        object: Some(item),
                        place,
                    },
                    parent,
                    &self.program.objects[&item].evidence,
                )?,
            };
            let consent = self.agreements.get(&(to, from, item)).filter(|rule| (rule.start..rule.end).contains(&now));
            if let Some(rule) = consent {
                transfers.push((rule, place, offered, commitment));
            } else if let Some(goal) = commitment {
                if now + 1 < goal.before {
                    waiting.insert(from, StandingOffer { place, event: offered });
                } else {
                    receipt.failed_exchanges.push((from, Refusal::OfferExpired));
                }
            } else {
                receipt.failed_exchanges.push((from, Refusal::Declined));
            }
        }
        if *state.standing != waiting {
            state.standing = Arc::new(waiting);
        }
        // All consent decisions were made on the same custody snapshot.
        // Never order an acceptance ahead of a peer's simultaneous offer.
        let first_acceptance = receipt.events.len();
        for (rule, place, offered, commitment) in transfers {
            let accepted = receipt.commit_event(
                &mut state.last_event,
                Event {
                    id: 0,
                    simultaneous_with: receipt.events.get(first_acceptance).map(|e| e.id),
                    tick: now,
                    verb: rule.verb,
                    actor: rule.recipient,
                    recipient: Some(rule.from),
                    object: Some(rule.object),
                    place,
                },
                offered,
                &rule.evidence,
            )?;
            Arc::make_mut(&mut state.custody).insert(rule.object, rule.recipient);
            if let Some(goal) = commitment {
                let person = state.people.get_mut(&rule.from).unwrap();
                self.cast[&rule.from].finish_goal(person, goal.id, now, Some(accepted), receipt);
                person.wake = true;
                state.ready.push(rule.from);
            }
        }
        for (actor, goal) in protected {
            state.sync_meeting(actor, goal);
        }
        Ok(())
    }
}
