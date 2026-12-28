// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

#[path = "cohorts/outcomes.rs"]
mod outcomes;

use osage_scenario::{
    library::{Catalogue, Library, Population},
    minds::Belief,
    planning::Request,
    run::{Run, first_difference},
    spatial::placement::{Role, Slot},
    *,
};

fn data() -> Catalogue {
    serde_json::from_str(include_str!("data/library.json")).unwrap()
}
fn request() -> Request {
    serde_json::from_str(include_str!("data/shifts.json")).unwrap()
}

fn compile_shifts(c: Catalogue) -> Result<Package, BuildError> {
    let l = Library::new(c)?;
    let p = l.plan(&request())?;
    l.compile(&p.choose(1, "Test shift attendance.")?)
}

fn individually_authored(mut c: Catalogue) -> Catalogue {
    let pop = &mut c.populations[1].data;
    pop.cohorts.clear();
    for (actor, enters, leaves, deadline) in [(40, 0, 14, 13), (41, 2, 16, 15), (42, 4, 18, 17)] {
        pop.roles.push(Role {
            door_speed_cm_s: None,
            size: None,
            id: actor,
            enters,
            leaves,
            passes: vec![],
            needs: ["bank".into()].into(),
            evidence: vec![10, 15],
        });
        pop.cast.push(Member {
            role: "runner".into(),
            policy: Policy { actor, trusted: vec![10, actor], topic: 50, verb: 7 },
            learning: vec![],
            goals: vec![minds::Goal {
                id: 5,
                topic: 50,
                priority: 1,
                opens: enters,
                before: deadline,
                estimated_ticks: 4,
                targets: vec![],
                evidence: vec![10],
            }],
            playable: true,
            mobile: true,
            offer: None,
            attributions: vec![],
            reconsider_wait: None,
            travel_memory: None,
            contingencies: vec![],
            outcome_memories: vec![],
            requirements: vec![],
            evidence: vec![10, 15],
        });
    }
    c
}

#[test]
fn three_generated_shifts_match_explicit_individuals_and_keep_their_own_memories() {
    let original = compile_shifts(data()).unwrap();
    let explicit = compile_shifts(individually_authored(data())).unwrap();
    assert_eq!(original.space().assigned(), &[(40, 51), (41, 52), (42, 53)].into());
    assert_eq!(original, explicit);
    let mut reference = Run::new(1, explicit);
    let mut run = Run::new(1, original);
    simulate_until(&mut run, 2).unwrap();
    let mut missed = run
        .fork(
            2,
            "One report missed",
            Frame { changes: vec![Change { signal: 3, adjustment: Adjustment::Miss }], ..Default::default() },
        )
        .unwrap();
    for r in [&mut run, &mut missed, &mut reference] {
        simulate_until(r, 24).unwrap();
        assert_eq!(
            r.commits().nth(2).unwrap().receipt.dispatches,
            [Dispatch::Sent(2), Dispatch::Sent(3), Dispatch::NoContact(4)]
        );
        assert_eq!(r.state().belief(40, 50), Some(Belief::Known(2)));
        assert_eq!(r.state().belief(42, 50), Some(Belief::Unknown));
        assert_eq!(heard_by(r, 42).count(), 0);
    }
    assert_eq!(first_difference(run.commits(), reference.commits()), None);
    assert_eq!(run.state(), reference.state());
    assert_eq!(run.state().belief(41, 50), Some(Belief::Known(2)));
    assert_eq!(missed.state().belief(41, 50), Some(Belief::Unknown));
    assert_eq!(compare(&run, &missed).unwrap().changed_objectives, [6]);
    assert_eq!(diagnose(&run, 5).unwrap(), diagnose(&missed, 5).unwrap());
    assert_eq!(diagnose(&run, 6).unwrap().outcome.status, mission::Status::Met { tick: 7, event: 2 });
    assert_eq!(diagnose(&missed, 6).unwrap().outcome.status, mission::Status::Expired);
}

#[test]
fn changing_group_order_preserves_people_and_makes_no_personal_testimony() {
    let mut c = data();
    let pop = &mut c.populations[1].data;
    let mut other = pop.cohorts[0].clone();
    other.position.id = 100;
    other.member.policy.actor = 100;
    other.member.policy.trusted = vec![10, 100];
    other.count = 1;
    pop.cohorts.push(other);
    let slots = &mut c.settings[1].data.slots;
    let mut fourth = slots[0].clone();
    fourth.id = 54;
    slots.push(fourth);
    let a = pop.clone().expand_cohorts(slots, 24).unwrap();
    pop.cohorts.reverse();
    let b = pop.clone().expand_cohorts(slots, 24).unwrap();
    assert_eq!(a, b);
    assert_eq!(a.cast[4].policy.trusted, [10, 100]);
    assert!(a.cohorts.is_empty() && a.memories.is_empty() && a.backstory.is_none());
    assert_eq!(a.clone().expand_cohorts(slots, 24).unwrap(), a);
}

#[test]
fn reject_ranges_without_partial_expansion_and_preserve_matching_diagnostics() {
    for case in 0..10 {
        let mut c = data();
        let pop = &mut c.populations[1].data;
        let g = &mut pop.cohorts[0];
        match case {
            0 => g.count = 0,
            1 => g.count = u32::MAX,
            2 => g.stagger = u64::MAX,
            3 => {
                g.position.id = u64::MAX;
                g.member.policy.actor = u64::MAX;
            }
            4 => {
                g.position.id = 9;
                g.member.policy.actor = 9;
            }
            5 => g.member.policy.actor = 90,
            6 => g.member.attributions.push(minds::Attribution { observation: 2, stated_origin: 1 }),
            7 => g.member.goals[0].before = 15,
            8 => g.evidence.clear(),
            _ => {
                g.member.offer = Some(Offer { goal: None, wait_for_recipient: None, object: 3, recipient: 10, verb: 4 })
            }
        }
        assert!(
            matches!(compile_shifts(c),Err(BuildError::Invalid{path,..}) if path.starts_with("cohorts")),
            "case {case}"
        );
    }
    let mut c = data();
    c.settings[1].data.slots[2].tags.clear();
    let Err(BuildError::Space(spatial::BuildError::InsufficientSlots(group))) = compile_shifts(c) else {
        panic!("missing shortage report")
    };
    assert_eq!(group.people, [40, 41, 42]);
    assert_eq!(group.slots, [51, 52]);
}

fn repeated(n: u32) -> (Population, Vec<Slot>) {
    let mut c = data();
    let mut p = c.populations.pop().unwrap().data;
    p.cohorts[0].count = n;
    p.cohorts[0].stagger = 0;
    let slot = &c.settings[1].data.slots[0];
    let slots = (0..u64::from(n)).map(|id| Slot { id, ..slot.clone() }).collect();
    (p, slots)
}

#[test]
fn one_supported_profile_populates_512_distinct_posts() {
    let (p, slots) = repeated(512);
    let size = serde_json::to_vec(&p).unwrap().len();
    let mut c = data();
    c.settings[1].data.slots = slots;
    c.populations[1].data = p;
    let n = serde_json::to_vec(&c.populations[1].data.clone().expand_cohorts(&c.settings[1].data.slots, 24).unwrap())
        .unwrap()
        .len();
    assert!(n > size * 100);
    let started = std::time::Instant::now();
    let model = compile_shifts(c).unwrap();
    println!("Population source {size} bytes, explicit {n} bytes. Plan and approved build {:?}", started.elapsed());
    assert_eq!(model.space().people().len(), 513);
    assert_eq!(model.space().assigned().len(), 512);
    assert!(model.space().assigned().iter().all(|(id, slot)| id == &(slot + 40)));
    let mut r = Run::new(1, model);
    simulate_until(&mut r, 24).unwrap();
    for actor in 40..552 {
        let expected = if actor < 43 { Belief::Known(2) } else { Belief::Unknown };
        assert_eq!(r.state().belief(actor, 50), Some(expected));
    }
}

fn with_disclosures(rows: &str) -> Catalogue {
    let mut c = data();
    let group = &mut c.populations[1].data.cohorts[0];
    group.member.requirements.push(minds::Requirement { goal: 5, minimum: 1 });
    group.disclosures = serde_json::from_str(rows).unwrap();
    c
}

#[test]
fn the_same_belief_can_satisfy_one_runners_threshold_but_leave_another_waiting() {
    let c = with_disclosures(
        r#"[
        {"actor":42,"attributions":[{"observation":4,"stated_origin":8}]},
        {"actor":41,"attributions":[{"observation":3,"stated_origin":8}]}
    ]"#,
    );
    let mut explicit = individually_authored(data());
    for runner in &mut explicit.populations[1].data.cast[1..] {
        runner.requirements.push(minds::Requirement { goal: 5, minimum: 1 });
        if runner.policy.actor != 40 {
            runner.attributions.push(minds::Attribution { observation: runner.policy.actor - 38, stated_origin: 8 });
        }
    }
    let generated = compile_shifts(c).unwrap();
    let named = compile_shifts(explicit).unwrap();
    assert_eq!(generated, named);

    let mut run = Run::new(1, generated);
    simulate_until(&mut run, 2).unwrap();
    let mut missed = run
        .fork(
            2,
            "The attributed report never arrives",
            Frame { changes: vec![Change { signal: 3, adjustment: Adjustment::Miss }], ..Default::default() },
        )
        .unwrap();
    simulate_until(&mut run, 5).unwrap();
    simulate_until(&mut missed, 5).unwrap();
    for actor in [40, 41] {
        assert_eq!(run.state().belief(actor, 50), Some(Belief::Known(2)));
    }
    assert_eq!(stated_origins(&run, 40, 50), Some(0));
    assert_eq!(stated_origins(&run, 41, 50), Some(1));
    assert_eq!(stated_origins(&run, 42, 50), Some(0));
    assert_eq!(stated_origins(&missed, 41, 50), Some(0));
    let receipt = &run.commits().nth(3).unwrap().receipt;
    assert_eq!(receipt.waiting, [(40, 5, minds::WaitReason::Uncorroborated { known: 0, required: 1 })]);
    assert_eq!(receipt.attempts.len(), 1);
    assert_eq!(receipt.attempts[0].order.actor, 41);
    assert!(missed.commits().nth(3).unwrap().receipt.attempts.is_empty());
    let mut reference = Run::new(1, named);
    simulate_until(&mut run, 24).unwrap();
    simulate_until(&mut reference, 24).unwrap();
    assert_eq!(first_difference(run.commits(), reference.commits()), None);
}

#[test]
fn optional_disclosures_preserve_old_inputs_and_allow_an_unreachable_threshold() {
    let mut c = with_disclosures("[]");
    let g = &mut c.populations[1].data.cohorts[0];
    assert!(serde_json::to_value(&*g).unwrap().get("disclosures").is_none());
    g.member.requirements[0].minimum = 2;
    let mut run = Run::new(1, compile_shifts(c).unwrap());
    simulate_until(&mut run, 24).unwrap();
    assert!(run.commits().all(|commit| commit.receipt.attempts.is_empty()));
    assert_eq!(run.state().belief(41, 50), Some(Belief::Known(2)));
}

#[test]
fn reject_ambiguous_or_misaddressed_disclosures() {
    for rows in [
        r#"[{"actor":39,"attributions":[]}]"#,
        r#"[{"actor":43,"attributions":[]}]"#,
        r#"[{"actor":40,"attributions":[]},{"actor":40,"attributions":[]}]"#,
        r#"[{"actor":40,"attributions":[{"observation":2,"stated_origin":1},{"observation":2,"stated_origin":2}]}]"#,
        r#"[{"actor":40,"attributions":[{"observation":2,"stated_origin":1}]},{"actor":41,"attributions":[{"observation":2,"stated_origin":1}]}]"#,
    ] {
        assert!(
            matches!(compile_shifts(with_disclosures(rows)),Err(BuildError::Invalid{path,..}) if path.starts_with("cohorts[40].disclosures")),
            "{rows}"
        );
    }
    // Only the linked mission knows that signal 3 belongs to runner 41.
    for observation in [3, 999] {
        let c = with_disclosures(&format!(
            r#"[{{"actor":40,"attributions":[{{"observation":{observation},"stated_origin":1}}]}}]"#
        ));
        assert!(matches!(compile_shifts(c),Err(BuildError::Invalid{path,..}) if path=="cast[40].corroboration"));
    }
}
