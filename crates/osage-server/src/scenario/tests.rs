// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::world::{Harness, RegionSet, WorldModule};
use bevy::prelude::*;
use osage_proto::v0::{ActionRequest, client_message::Message as Input};
use osage_scenario::{Draft, compile, minds::Belief, run::first_difference, simulate_until};

#[path = "../../../osage-scenario/tests/support/appointments.rs"]
mod appointments;
mod body;
mod channel;
mod perceptions;
mod socket;
mod strategy;
mod watch;

fn package() -> Package {
    let draft = Draft::from_json(include_str!("../../../osage-scenario/tests/data/score.json")).unwrap();
    compile(&draft).unwrap()
}

#[test]
fn integer_and_fractional_rates_preserve_the_same_authority_history() {
    for (local, region) in [(1, 1), (1, 30), (7, 30), (29, 60), (30, 30)] {
        let mut d = Draft::from_json(include_str!("../../../osage-scenario/tests/data/score.json")).unwrap();
        d.ticks_per_second = local;
        let model = compile(&d).unwrap();
        let mut direct = Run::new(1, model.clone());
        simulate_until(&mut direct, d.duration).unwrap();
        let mut host = ScenarioHost::new(Run::new(2, model), region).unwrap();
        for elapsed in 0..=d.duration * u64::from(region) / u64::from(local) + 1 {
            assert!(host.step(&Tick(19 + elapsed)).unwrap().is_empty());
            let expected = 1 + elapsed * u64::from(local) / u64::from(region);
            assert_eq!(host.run().state().next_tick(), expected.min(d.duration));
        }
        assert_eq!(host.run().state(), direct.state());
        assert_eq!(first_difference(host.run().commits(), direct.commits()), None);
    }
}

#[test]
fn refuse_an_unsupported_rate_and_a_missing_or_repeated_tick() {
    assert!(matches!(ScenarioHost::new(Run::new(1, package()), 0), Err(HostError::UnsupportedRate)));
    let mut host = ScenarioHost::new(Run::new(1, package()), 1).unwrap();
    host.step(&Tick(12)).unwrap();
    assert_eq!(host.step(&Tick(12)), Err(HostError::DiscontinuousClock));
    assert_eq!(host.step(&Tick(14)), Err(HostError::DiscontinuousClock));
    assert_eq!(host.run().cut(), 1);
    host.step(&Tick(13)).unwrap();
    assert_eq!(host.run().cut(), 2);
}

#[derive(Resource, Default)]
struct Audit {
    joins: Vec<Result<(), Rejection>>,
    inputs: Vec<Result<Admission, Rejection>>,
    results: Vec<Resolution>,
}

struct Probe(u32);

impl Plugin for Probe {
    fn build(&self, app: &mut App) {
        app.insert_resource(ScenarioHost::new(Run::new(1, package()), self.0).unwrap())
            .init_resource::<Audit>()
            .add_systems(Update, drive.in_set(RegionSet::World));
    }
}

impl WorldModule for Probe {
    fn actions(&self) -> &'static [&'static str] {
        &["test.walk"]
    }
}

// This test world offers one role. Production worlds choose their own
// authorization, permitted locations, replies and role projections.
fn drive(
    mut host: ResMut<ScenarioHost>,
    mut audit: ResMut<Audit>,
    tick: Res<Tick>,
    mut joins: MessageReader<Joined>,
    mut leaves: MessageReader<Left>,
    mut actions: MessageReader<WorldAction>,
) {
    for join in joins.read() {
        audit.joins.push(host.assign_player(join, 10));
    }
    for left in leaves.read() {
        host.leave(left);
    }
    for action in actions.read() {
        if action.request.action == "test.walk" {
            audit.inputs.push(host.order(action, action.request.target));
        }
    }
    audit.results.extend(host.step(&tick).unwrap());
}

fn travel(id: u64, place: u64) -> Input {
    Input::ActionRequest(ActionRequest { request_id: id, target: place, action: "test.walk".into(), ..default() })
}

fn host(h: &Harness) -> &ScenarioHost {
    h.app.world().resource()
}
fn audit(h: &Harness) -> &Audit {
    h.app.world().resource()
}

#[test]
fn a_real_region_delivers_input_only_to_an_assigned_role_and_deduplicates_it() {
    let mut h = Harness::new(Probe(3), 3);
    let (player, _player_out) = h.join(SessionKind::Human, Role::Player, "p");
    let (observer, _observer_out) = h.join(SessionKind::Human, Role::Observer, "o");
    let (other, _other_out) = h.join(SessionKind::Human, Role::Player, "q");
    h.run(1);
    assert_eq!(audit(&h).joins, [Ok(()), Err(Rejection::Ineligible), Err(Rejection::AlreadyAssigned)]);
    assert!(host(&h).view(observer).is_none());
    assert_eq!(host(&h).belief(observer, 50), None);
    assert_eq!(host(&h).belief(other, 50), None);
    assert_eq!(host(&h).belief(player, 50), Some(Belief::Known(2)));
    assert!(host(&h).view(other).is_none());
    assert_eq!(host(&h).view(player).unwrap().held, [77]);
    h.send(observer, travel(1, 3));
    h.send(other, travel(1, 3));
    h.send(player, travel(1, 2));
    h.send(player, travel(1, 2));
    h.send(player, travel(1, 3));
    h.send(player, travel(2, 3));
    h.run(1);
    assert_eq!(
        audit(&h).inputs,
        [
            Err(Rejection::Ineligible),
            Err(Rejection::Ineligible),
            Ok(Admission::Queued),
            Ok(Admission::Queued),
            Err(Rejection::ConflictingRequest),
            Err(Rejection::Busy)
        ]
    );
    assert!(audit(&h).results.is_empty());
    h.run(2);
    let reply = Resolution { session: player, request_id: 1, result: Ok(()) };
    assert_eq!(audit(&h).results, [reply]);
    h.send(player, travel(1, 2));
    h.run(1);
    assert_eq!(audit(&h).inputs.last(), Some(&Ok(Admission::Resolved(reply))));
    h.run(44);
    assert_eq!(host(&h).view(player).unwrap().at, Some(2));
    assert_eq!(host(&h).run().commits().map(|c| c.receipt.attempts.len()).sum::<usize>(), 1);
}

#[test]
fn release_cancels_pending_input_and_keeps_custody_and_private_memory() {
    let mut h = Harness::new(Probe(2), 2);
    let (p, _out) = h.join(SessionKind::Human, Role::Player, "p");
    h.run(1);
    h.send(p, travel(1, 2));
    h.run(1);
    h.leave(p);
    h.run(1);
    assert!(host(&h).view(p).is_none());
    assert!(audit(&h).results.is_empty());
    let run = host(&h).run();
    assert_eq!(run.cut(), 2);
    assert_eq!(run.state().manual_roles().count(), 0);
    assert_eq!(run.state().holder(77), Some(10));
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(2)));
    h.run(220);
    assert_eq!(host(&h).run().state().holder(77), Some(30));
    assert!(audit(&h).inputs.len() == 1);
    assert!(host(&h).run().commits().flat_map(|c| &c.receipt.attempts).all(|a| a.proposal.is_some()));
}

#[test]
fn the_replacement_controls_the_first_uncommitted_decision_with_the_roles_own_memory() {
    let mut original = Run::new(1, package());
    simulate_until(&mut original, 40).unwrap();
    let saved = original.checkpoint();
    simulate_until(&mut original, 130).unwrap();
    let cursor = original.restore(&saved, 40).unwrap();
    let writer = cursor.fork_writer(2, "copyist takes another route").unwrap();
    assert!(matches!(ScenarioHost::new(cursor, 1), Err(HostError::ReplayOnly)));
    let mut host = ScenarioHost::new(writer, 1).unwrap();
    assert_eq!(host.run().cut(), 40);

    let mut seat = Joined { session: 11, kind: SessionKind::Human, role: Role::Player, controller: default() };
    host.assign_player(&seat, 10).unwrap();
    assert!(host.belief(11, 50).is_none());
    let action = WorldAction {
        session: 11,
        kind: SessionKind::Human,
        role: Role::Player,
        principal: "player".into(),
        persistent_identity: false,
        request: ActionRequest { request_id: 7, target: 2, action: "test.walk".into(), ..default() },
    };
    assert_eq!(host.order(&action, 2), Ok(Admission::Queued));
    assert_eq!(host.step(&Tick(750)).unwrap(), [Resolution { session: 11, request_id: 7, result: Ok(()) }]);
    assert_eq!(host.run().cut(), 41);
    assert_eq!(host.belief(11, 50), Some(Belief::Known(3)));
    assert_eq!(host.belief(11, 42), Some(Belief::Unknown));
    assert_eq!(host.belief(12, 50), None);
    let attempt = &host.run().commits().next_back().unwrap().receipt.attempts[0];
    assert!(attempt.proposal.is_none());
    assert_eq!(attempt.order.target, 2);
    assert_eq!(first_difference(host.run().commits(), original.commits()).unwrap().index, 40);

    host.leave(&Left { session: 11 });
    assert_eq!(host.belief(11, 50), None);
    seat.session = 12;
    host.assign_player(&seat, 10).unwrap();
    assert_eq!(host.belief(12, 50), None);
    host.step(&Tick(751)).unwrap();
    assert_eq!(host.belief(12, 50), Some(Belief::Known(3)));
    for t in 752..840 {
        host.step(&Tick(t)).unwrap();
    }
    assert_eq!(host.run().cut(), 130);
    assert_eq!(host.run().state().holder(77), Some(10));
    assert_eq!(original.state().holder(77), Some(30));
    assert_eq!(host.view(12).unwrap().at, Some(2));
    assert!(host.view(11).is_none());
    assert_eq!(host.belief(11, 50), None);
}

#[test]
fn an_expired_character_releases_the_assignment_and_request_ids() {
    let mut d = Draft::from_json(include_str!("../../../osage-scenario/tests/data/score.json")).unwrap();
    d.space.people[0].leaves = 121;
    d.cast[1].mobile = true;
    d.cast[1].playable = true;
    let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), 1).unwrap();
    let seat = Joined { session: 11, kind: SessionKind::Human, role: Role::Player, controller: default() };
    let mut action = WorldAction {
        session: 11,
        kind: SessionKind::Human,
        role: Role::Player,
        principal: "player".into(),
        persistent_identity: false,
        request: ActionRequest { request_id: 1, target: 2, action: "test.walk".into(), ..default() },
    };
    host.assign_player(&seat, 10).unwrap();
    assert_eq!(host.order(&action, 2), Ok(Admission::Queued));
    for t in 0..121 {
        host.step(&Tick(t)).unwrap();
    }
    assert_eq!(host.order(&action, 2), Err(Rejection::Unavailable));
    host.step(&Tick(121)).unwrap();
    assert!(host.view(11).is_none());
    assert_eq!(host.order(&action, 2), Err(Rejection::Ineligible));
    host.assign_player(&seat, 20).unwrap();
    action.request.target = 3;
    assert_eq!(host.order(&action, 3), Ok(Admission::Queued));
    host.step(&Tick(122)).unwrap();
    assert_eq!(host.view(11).unwrap().actor, 20);
}

#[test]
fn the_active_listener_can_distinguish_disclosed_origins_only_after_delivery() {
    use osage_scenario::minds::{Attribution, Requirement};
    for (second, expected) in [(80, 1), (81, 2)] {
        let mut d = Draft::from_json(include_str!("../../../osage-scenario/tests/data/verse.json")).unwrap();
        d.cast[0].playable = true;
        d.cast[0].requirements = vec![Requirement { goal: 1, minimum: 2 }];
        d.cast[0].attributions = vec![
            Attribution { observation: 4, stated_origin: 80 },
            Attribution { observation: 5, stated_origin: second },
        ];
        d.memories[1].observation.value = 701;
        let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), d.ticks_per_second).unwrap();
        let seat = Joined { session: 11, kind: SessionKind::Human, role: Role::Player, controller: default() };
        host.assign_player(&seat, 10).unwrap();
        assert_eq!(host.stated_origins(11, 50), None);
        for tick in 0..=3 {
            host.step(&Tick(tick)).unwrap();
            assert_eq!(host.stated_origins(12, 50), None);
            assert_eq!(host.stated_origins(11, 51), Some(0));
            let observed = d.signals.iter().filter(|s| s.recipient == 10 && s.dispatch + s.delay <= tick).count();
            assert_eq!(host.stated_origins(11, 50), Some(expected.min(observed)));
        }
        assert_eq!(host.belief(11, 50), Some(Belief::Known(701)));
        host.leave(&Left { session: 11 });
        assert_eq!(host.stated_origins(11, 50), None);
    }
}

#[test]
fn the_traveller_can_change_a_couriers_choice_without_receiving_their_evidence() {
    let d = Draft::from_json(include_str!("../../../osage-scenario/tests/data/directions.json")).unwrap();
    let model = compile(&d).unwrap();
    for target in [2, 3] {
        let mut direct = Run::new(1, model.clone());
        direct
            .advance(Frame {
                control: vec![Control { actor: 40, manual: true }],
                orders: vec![Order::travel(40, target)],
                ..default()
            })
            .unwrap();
        simulate_until(&mut direct, d.duration).unwrap();
        let courier = &direct.commits().nth(13).unwrap().receipt.attempts[0];
        assert_eq!(courier.order.actor, 10);
        assert_eq!(courier.order.target, if target == 2 { 3 } else { 2 });
        for (rate, read_period) in [(1, 1), (30, 1), (30, 11), (60, 31)] {
            let mut host = ScenarioHost::new(Run::new(2, model.clone()), rate).unwrap();
            let seat = Joined { session: 11, kind: SessionKind::Human, role: Role::Player, controller: default() };
            host.assign_player(&seat, 40).unwrap();
            let action = WorldAction {
                session: 11,
                kind: SessionKind::Human,
                role: Role::Player,
                principal: "player".into(),
                persistent_identity: false,
                request: ActionRequest { request_id: 1, target, action: "test.walk".into(), ..default() },
            };
            assert_eq!(host.order(&action, target), Ok(Admission::Queued));
            assert_eq!(host.belief(11, 50), None);
            let mut replies = vec![];
            for t in 0..=(d.duration - 1) * u64::from(rate) {
                replies.extend(host.step(&Tick(t)).unwrap());
                if t % read_period == 0 {
                    assert_eq!(host.view(11).unwrap().actor, 40);
                    assert_eq!(host.belief(11, 50), Some(Belief::Unknown));
                    assert_eq!(host.belief(11, 40), Some(Belief::Unknown));
                    assert_eq!(host.belief(12, 50), None);
                }
            }
            assert_eq!(replies, [Resolution { session: 11, request_id: 1, result: Ok(()) }]);
            assert_eq!(host.run().state().belief(10, 50), Some(Belief::Conflict));
            assert_eq!(host.run().state(), direct.state());
            assert_eq!(first_difference(host.run().commits(), direct.commits()), None);
        }
    }
}

#[test]
fn a_new_player_can_inherit_only_their_own_current_accounts_and_open_commitments() {
    use osage_scenario::minds::{Claim, WaitReason};
    let mut d = Draft::from_json(include_str!("../../../osage-scenario/tests/data/verse.json")).unwrap();
    for actor in [10, 40] {
        let member = d.cast.iter_mut().find(|m| m.policy.actor == actor).unwrap();
        member.playable = true;
        member.mobile = true;
    }
    let mut original = Run::new(1, compile(&d).unwrap());
    let start = original.checkpoint();
    simulate_until(&mut original, d.duration).unwrap();
    let cursor = original.restore(&start, 3).unwrap();
    assert!(osage_scenario::role_briefing(&cursor, 40).is_none());
    let before = osage_scenario::role_briefing(&cursor, 10).unwrap();
    assert!(before.goals.is_empty());
    assert_eq!(
        before.claims,
        [
            Claim { topic: 50, source: 20, value: 701, cited_origin: None },
            Claim { topic: 50, source: 30, value: 702, cited_origin: None },
            Claim { topic: 51, source: 10, value: 4, cited_origin: None },
        ]
    );
    for rate in [1, 30, 60] {
        let mut host = ScenarioHost::new(cursor.fork_writer(2, "Replace both roles").unwrap(), rate).unwrap();
        let mut seat = Joined { session: 11, kind: SessionKind::Human, role: Role::Player, controller: default() };
        host.assign_player(&seat, 10).unwrap();
        assert_eq!(host.briefing(11), None);
        seat.session = 12;
        host.assign_player(&seat, 40).unwrap();
        host.step(&Tick(0)).unwrap();
        let view = host.briefing(11).unwrap();
        assert_eq!(view.claims, before.claims);
        assert_eq!(view.goals.len(), 2);
        assert_eq!(view.goals[0].response, Err(WaitReason::Conflict));
        assert_eq!(view.goals[1].response, Ok(4));
        assert_eq!(host.briefing(12), Some(Briefing::default()));
        host.leave(&Left { session: 11 });
        assert_eq!(host.briefing(11), None);
        seat.session = 13;
        host.assign_player(&seat, 10).unwrap();
        for t in 1..=u64::from(rate) {
            assert_eq!(host.briefing(13), None);
            host.step(&Tick(t)).unwrap();
        }
        assert_eq!(host.briefing(13), Some(view));
        assert_eq!(host.briefing(12), Some(Briefing::default()));
        assert_eq!(host.briefing(11), None);
    }
}

fn role_request() -> WorldAction {
    WorldAction {
        session: 11,
        kind: SessionKind::Human,
        role: Role::Player,
        principal: "player".into(),
        persistent_identity: false,
        request: ActionRequest { request_id: 51, target: 4, action: "test.pursue".into(), ..default() },
    }
}

fn return_book(d: &Draft, rate: u32) -> ScenarioHost {
    let mut host = ScenarioHost::new(Run::new(1, compile(d).unwrap()), rate).unwrap();
    let seat = Joined { session: 11, kind: SessionKind::Human, role: Role::Player, controller: default() };
    host.assign_player(&seat, 10).unwrap();
    assert_eq!(host.pursue(&role_request(), 4, 2), Err(Rejection::Unavailable));
    for elapsed in 0..=u64::from(rate) * 3 {
        assert!(host.step(&Tick(elapsed)).unwrap().is_empty());
    }
    host
}

#[test]
fn a_player_selects_a_commitment_without_leaking_or_repeating_a_handover() {
    for (rate, here) in [(1, false), (30, false), (60, true)] {
        let mut d = Draft::from_json(include_str!("../../../osage-scenario/tests/data/verse.json")).unwrap();
        d.cast[0].playable = true;
        d.agreements[0].start = 6;
        if here {
            d.space.people[0].at = 4;
            d.cast[0].goals[1].estimated_ticks = 0;
        }
        let mut host = return_book(&d, rate);
        let mut request = role_request();
        let reply = Resolution { session: 11, request_id: 51, result: Ok(()) };
        assert_eq!(host.briefing(11).unwrap().goals[1].response, Ok(4));
        request.role = Role::Observer;
        assert_eq!(host.pursue(&request, 4, 2), Err(Rejection::Ineligible));
        request.role = Role::Player;
        for (target, goal) in [(4, 1), (3, 2), (4, 500)] {
            assert_eq!(host.pursue(&request, target, goal), Err(Rejection::Unavailable));
        }
        for _ in 0..2 {
            assert_eq!(host.pursue(&request, 4, 2), Ok(Admission::Queued));
        }
        assert_eq!(host.order(&request, 4), Err(Rejection::ConflictingRequest));
        assert_eq!(host.pursue(&request, 4, 1), Err(Rejection::ConflictingRequest));
        let mut responses = Vec::new();
        for elapsed in (u64::from(rate) * 3 + 1)..=u64::from(rate) * 6 {
            responses.extend(host.step(&Tick(elapsed)).unwrap());
            if elapsed < u64::from(rate) * 6 {
                assert_eq!(host.run().state().holder(77), Some(10));
            }
        }
        assert_eq!(responses, [reply]);
        assert_eq!(host.run().state().holder(77), Some(50));
        assert_eq!(host.pursue(&request, 4, 2), Ok(Admission::Resolved(reply)));
        assert_eq!(host.order(&request, 4), Err(Rejection::ConflictingRequest));
        assert_eq!(host.pursue(&request, 4, 1), Err(Rejection::ConflictingRequest));
        request.request.request_id += 1;
        assert_eq!(host.pursue(&request, 4, 2), Err(Rejection::Unavailable));
        let events: Vec<_> = host.run().commits().flat_map(|c| c.receipt.events.iter().map(|e| e.verb)).collect();
        assert_eq!(events, if here { vec![2, 3] } else { vec![1, 2, 3] });
        host.leave(&Left { session: 11 });
        assert_eq!(host.pursue(&role_request(), 4, 2), Err(Rejection::Ineligible));
    }
}

#[test]
fn a_decision_is_checked_again_after_new_mail_even_for_an_already_queued_player() {
    for agrees in [false, true] {
        let mut d = Draft::from_json(include_str!("../../../osage-scenario/tests/data/verse.json")).unwrap();
        d.cast[0].playable = true;
        // The second reader speaks at tick 1 but the listener receives it at 4.
        d.signals[1].delay = 3;
        if agrees {
            d.memories[1].observation.value = 701;
        }
        let mut host = return_book(&d, 1);
        let mut request = role_request();
        request.request.target = 2;
        assert_eq!(host.briefing(11).unwrap().goals[0].response, Ok(2));
        assert_eq!(host.pursue(&request, 2, 1), Ok(Admission::Queued));
        let result = if agrees { Ok(()) } else { Err(Refusal::UnsupportedGoal) };
        let reply = Resolution { session: 11, request_id: 51, result };
        assert_eq!(host.step(&Tick(4)).unwrap(), [reply]);
        assert_eq!(host.pursue(&request, 2, 1), Ok(Admission::Resolved(reply)));
        let submitted = &host.run().commits().next_back().unwrap().receipt;
        assert_eq!(submitted.heard.len(), 1);
        assert_eq!(submitted.attempts.len(), 1);
        let accepted = &submitted.attempts[0].proposal;
        if agrees {
            assert_eq!(accepted.as_ref().unwrap().evidence, [4, 5]);
        } else {
            assert!(accepted.is_none());
            assert_eq!(host.belief(11, 50), Some(Belief::Conflict));
        }
        for t in 5..=7 {
            assert!(host.step(&Tick(t)).unwrap().is_empty());
        }
        assert_eq!(host.view(11).unwrap().at, Some(if agrees { 2 } else { 1 }));
        assert_eq!(host.run().state().unfinished(10, 1), Some(!agrees));
    }
}

#[test]
fn an_explicit_change_of_wait_is_deduplicated_and_checked_again_at_departure() {
    let d = Draft::from_json(include_str!("../../../osage-scenario/tests/data/ferry.json")).unwrap();
    for (rate, at) in [(1, 1), (10, 9), (30, 10)] {
        let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), rate).unwrap();
        let seat = Joined { session: 11, kind: SessionKind::Human, role: Role::Player, controller: default() };
        host.assign_player(&seat, 10).unwrap();
        let mut action = role_request();
        assert_eq!(host.change_wait(&action, 0, 1, None), Err(Rejection::Unavailable));
        assert_eq!(host.order(&action, 2), Ok(Admission::Queued));
        assert_eq!(host.step(&Tick(0)).unwrap()[0].result, Ok(()));
        assert_eq!(host.view(11).unwrap().waiting_since, Some(0));
        assert!(host.view(12).is_none());
        let next = at * u64::from(rate);
        for tick in 1..next {
            assert!(host.step(&Tick(tick)).unwrap().is_empty());
        }
        action.request.request_id = 52;
        assert_eq!(host.change_wait(&action, 1, 1, None), Err(Rejection::Unavailable));
        assert_eq!(host.change_wait(&action, 0, 1, Some(55)), Err(Rejection::Unavailable));
        for _ in 0..2 {
            assert_eq!(host.change_wait(&action, 0, 1, None), Ok(Admission::Queued));
        }
        assert_eq!(host.order(&action, 1), Err(Rejection::ConflictingRequest));
        assert_eq!(host.change_wait(&action, 3, 1, None), Err(Rejection::ConflictingRequest));
        let reply =
            Resolution { session: 11, request_id: 52, result: if at < 10 { Ok(()) } else { Err(Refusal::StaleWait) } };
        assert_eq!(host.step(&Tick(next)).unwrap(), [reply]);
        assert_eq!(host.change_wait(&action, 0, 1, None), Ok(Admission::Resolved(reply)));
        assert_eq!(host.change_wait(&action, 0, 2, None), Err(Rejection::ConflictingRequest));
        assert_eq!(host.view(11).unwrap().waiting_since, None);
        for t in next + 1..=15 * u64::from(rate) {
            host.step(&Tick(t)).unwrap();
        }
        assert_eq!(host.view(11).unwrap().at, Some(if at < 10 { 1 } else { 2 }));
        assert_eq!(host.run().commits().flat_map(|c| &c.receipt.events).count(), usize::from(at == 10));
    }
}

#[test]
fn a_pending_change_does_not_follow_the_next_controller_onto_the_quay() {
    let d = Draft::from_json(include_str!("../../../osage-scenario/tests/data/ferry.json")).unwrap();
    let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), 1).unwrap();
    let mut seat = Joined { session: 11, kind: SessionKind::Human, role: Role::Player, controller: default() };
    host.assign_player(&seat, 10).unwrap();
    let mut action = role_request();
    host.order(&action, 2).unwrap();
    host.step(&Tick(0)).unwrap();
    action.request.request_id = 52;
    host.change_wait(&action, 0, 1, None).unwrap();
    host.leave(&Left { session: 11 });
    assert_eq!(host.change_wait(&action, 0, 1, None), Err(Rejection::Ineligible));
    seat.session = 12;
    host.assign_player(&seat, 10).unwrap();
    assert!(host.view(12).is_none());
    assert!(host.step(&Tick(1)).unwrap().is_empty());
    assert_eq!(host.view(12).unwrap().waiting_since, Some(0));
    for t in 2..=13 {
        assert!(host.step(&Tick(t)).unwrap().is_empty());
    }
    assert_eq!(host.view(12).unwrap().at, Some(2));
}

#[test]
fn the_controller_sees_only_the_activated_goal_in_time_for_a_single_remaining_tick() {
    use osage_scenario::minds::{
        Contingency,
        GoalOutcome::{Met, Missed},
    };

    for rate in [1, 30, 60] {
        for accepts in [true, false] {
            let mut d = Draft::from_json(include_str!("../../../osage-scenario/tests/data/verse.json")).unwrap();
            d.signals.clear();
            d.agreements[0].end = 8;
            d.agreements[0].start = if accepts { 6 } else { 7 };
            let person = &mut d.cast[0];
            person.playable = true;
            let mut child = person.goals[1].clone();
            child.id = 1;
            child.before = 8;
            child.estimated_ticks = 0;
            person.goals[0] = child.clone();
            child.id = 3;
            person.goals.push(child);
            person.contingencies = vec![
                Contingency { goal: 1, after: 2, when: Met, evidence: vec![10] },
                Contingency { goal: 3, after: 2, when: Missed, evidence: vec![10] },
            ];
            let mut host = return_book(&d, rate);
            let mut request = role_request();
            assert_eq!(host.briefing(11).unwrap().goals.len(), 1);
            for id in [1, 3] {
                assert_eq!(host.pursue(&request, 4, id), Err(Rejection::Unavailable));
            }
            assert_eq!(host.pursue(&request, 4, 2), Ok(Admission::Queued));
            let rate = u64::from(rate);
            for t in (3 * rate + 1)..=6 * rate {
                host.step(&Tick(t)).unwrap();
            }
            let active = if accepts { 1 } else { 3 };
            let view = host.briefing(11).unwrap();
            assert_eq!(view.goals.len(), 1);
            assert_eq!(view.goals[0].id, active);
            assert_eq!(view.goals[0].response, Ok(4));
            assert_eq!(host.briefing(12), None);
            request.request.request_id += 1;
            assert_eq!(host.pursue(&request, 4, 4 - active), Err(Rejection::Unavailable));
            assert_eq!(host.pursue(&request, 4, active), Ok(Admission::Queued));
            for t in (6 * rate + 1)..=7 * rate {
                host.step(&Tick(t)).unwrap();
            }
            assert_eq!(host.run().state().goal_outcome(10, active), Some(Met));
            assert_eq!(host.run().state().goal_outcome(10, 4 - active), None);
        }
    }
}
