// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

fn mapping(id: u64) -> OutcomeMemory {
    OutcomeMemory { id, goal: 5, topic: 52, revision: 1, met: 71, missed: 72, evidence: vec![15] }
}

#[test]
fn three_shifts_match_independent_accounts_before_and_after_a_lost_message() {
    let mut group = data();
    group.populations[1].data.cohorts[0].member.outcome_memories.push(mapping(101));
    let mut manual = individually_authored(data());
    for (actor, id) in [(40, 101), (41, 102), (42, 103)] {
        let role = manual.populations[1].data.cast.iter_mut().find(|r| r.policy.actor == actor).unwrap();
        role.outcome_memories.push(mapping(id));
    }
    let package = compile_shifts(group).unwrap();
    let explicit = compile_shifts(manual).unwrap();
    assert_eq!(package, explicit);
    let mut generated = Run::new(1, package);
    let mut reference = Run::new(1, explicit);
    for role in [40, 41, 42] {
        assert_eq!(generated.state().belief(role, 52), Some(Belief::Unknown));
    }
    for run in [&mut generated, &mut reference] {
        simulate_until(run, 24).unwrap();
    }
    let lose = |r: &Run<Package>| {
        let frame = Frame { changes: vec![Change { signal: 3, adjustment: Adjustment::Miss }], ..Frame::default() };
        branch_at(r, 2, 2, "one missed report", frame, Continuation::Autonomous).unwrap()
    };
    let missed = lose(&generated);
    for (actual, expected, middle) in [(&generated, &reference, 71), (&missed, &lose(&reference), 72)] {
        assert_eq!(first_difference(actual.commits(), expected.commits()), None);
        assert_eq!(actual.state(), expected.state());
        let mut results = Vec::new();
        for f in actual.commits().flat_map(|c| &c.receipt.feedback) {
            let o = &f.observation;
            assert_eq!(o.recipient, o.source);
            assert_eq!(f.reception, Reception::Admitted);
            results.push((o.recipient, o.id, o.observed, o.value));
        }
        let tick = if middle == 71 { 7 } else { 14 };
        assert_eq!(results, [(40, 101, 7, 71), (41, 102, tick, middle), (42, 103, 16, 72)]);
        assert_eq!(actual.state().belief(41, 52), Some(Belief::Known(middle)));
    }
    assert_eq!(compare(&generated, &missed).unwrap().changed_objectives, [6]);
}

#[test]
fn a_single_rule_preserves_512_private_outcomes_through_the_last_possible_id() {
    let (mut population, slots) = repeated(512);
    let first = u64::MAX - 511;
    population.cohorts[0].member.outcome_memories.push(mapping(first));
    let compact = serde_json::to_vec(&population).unwrap().len();
    let expanded = population.clone().expand_cohorts(&slots, 24).unwrap();
    let bytes = serde_json::to_vec(&expanded).unwrap().len();
    assert!(bytes > compact * 100);
    let mut c = data();
    c.settings[1].data.slots = slots;
    c.populations[1].data = population;
    let mut r = Run::new(1, compile_shifts(c).unwrap());
    simulate_until(&mut r, 24).unwrap();
    let mut feedback = std::collections::BTreeMap::new();
    for f in r.commits().flat_map(|c| &c.receipt.feedback) {
        let o = &f.observation;
        assert!(feedback.insert(o.recipient, (o.id, o.delivered, o.value)).is_none());
    }
    assert_eq!(feedback.len(), 512);
    for actor in 40..552 {
        let (tick, value) = if actor < 43 { (7, 71) } else { (12, 72) };
        assert_eq!(feedback[&actor], (first + (actor - 40), tick, value));
        assert_eq!(r.state().belief(actor, 52), Some(Belief::Known(value)));
    }
    println!("512 distinct memories · {compact} bytes from one profile · {bytes} bytes expanded");
}

#[test]
fn check_observation_ranges_before_expansion_and_keep_other_linker_checks() {
    let (mut p, slots) = repeated(4);
    let mut g = p.cohorts[0].clone();
    p.cohorts[0].count = 2;
    p.cohorts[0].member.outcome_memories.push(mapping(501));
    g.count = 2;
    g.position.id = 80;
    g.member.policy.actor = 80;
    g.member.policy.trusted = vec![10, 80];
    g.member.outcome_memories.push(mapping(502));
    p.cohorts.push(g);
    for first in [500, 501, 502, u64::MAX] {
        p.cohorts[1].member.outcome_memories[0].id = first;
        let err = p.clone().expand_cohorts(&slots, 24).unwrap_err();
        assert!(matches!(err, BuildError::Invalid { ref path, .. } if path.starts_with("cohorts")));
    }
    p.cohorts[1].member.outcome_memories[0].id = 503;
    let forward = p.clone().expand_cohorts(&slots, 24).unwrap();
    p.cohorts.reverse();
    assert_eq!(p.expand_cohorts(&slots, 24).unwrap(), forward);
    let mut c = data();
    c.populations[1].data.cohorts[0].member.outcome_memories.push(mapping(2));
    assert!(compile_shifts(c).unwrap_err().to_string().contains("duplicate observation ID"));
}
