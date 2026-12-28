// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Error as ArchiveError, Limits, load, save},
    history::{Period, Presence, Transition},
    library::{Catalogue, Library, ProductKeys, Recipe},
    minds::Belief,
    mission::Status,
    planning::{PeriodDecisions, Request},
    run::{Run, first_difference},
    spatial::placement::{Role, Slot},
    *,
};

const LIMITS: Limits = Limits { bytes: 1 << 20, ticks: 30 };

fn data() -> Catalogue {
    serde_json::from_str(include_str!("data/library.json")).unwrap()
}

fn play(package: Package) -> Run<Package> {
    let ticks = package.duration();
    let mut run = Run::new(1, package);
    simulate_until(&mut run, ticks).unwrap();
    run
}

fn visit(old: bool) -> Request {
    let mut q: Request = serde_json::from_str(include_str!("data/request.json")).unwrap();
    let period = Period { year: 1902, month: Some(7), day: Some(15) };
    q.dates = vec![period];
    q.decisions.push(PeriodDecisions {
        period,
        choices: vec![],
        clock: None,
        relative: None,
        presence: vec![Presence {
            assertion: 90,
            period,
            present: old,
            approved: true,
            rationale: "Test the date of the qualification".into(),
        }],
    });
    q
}

fn word_memory(value: u64, evidence: Vec<u64>) -> Memory {
    Memory {
        observation: Observation {
            id: 70,
            recipient: 20,
            source: 10,
            topic: 55,
            value,
            revision: 1,
            observed: 0,
            delivered: 0,
            expires: None,
        },
        evidence,
    }
}

fn assigned(evidence: Vec<u64>) -> Role {
    Role {
        id: 20,
        enters: 0,
        leaves: 24,
        needs: ["desk".into()].into(),
        passes: vec![],
        size: None,
        door_speed_cm_s: None,
        evidence,
    }
}

fn school() -> Catalogue {
    let mut c = data();
    let setting = &mut c.settings[1].data;
    let h = &mut setting.history;
    let july = Period { year: 1902, month: Some(7), day: None };
    for (id, label) in [(90, "learner"), (91, "qualified")] {
        let mut a = h.assertions.iter().find(|a| a.id == 10).unwrap().clone();
        a.id = id;
        a.subject = 20;
        a.property = "training".into();
        a.value = label.into();
        if id == 90 {
            a.valid_until = Some(july);
        } else {
            a.valid_from = july;
        }
        h.assertions.push(a);
    }
    h.transitions.push(Transition {
        id: 80,
        known_from: 1,
        known_until: None,
        starts: vec![91],
        ends: vec![90],
        approved: true,
        rationale: "One fictional qualification".into(),
    });
    setting.slots.push(Slot { id: 64, at: 1, opens: 0, closes: 24, tags: ["desk".into()].into(), evidence: vec![10] });
    c
}

fn dated() -> Catalogue {
    let mut c = school();
    let p = &mut c.populations[0].data;
    let first = p.people.remove(1);
    let interpreter = p.cast.remove(1);
    let words: Vec<_> = p.vocabulary.iter().filter(|e| e.actor == 20).cloned().collect();
    p.vocabulary.retain(|e| e.actor != 20);
    for id in [1, 2] {
        let mut member = interpreter.clone();
        let mut vocabulary = words.clone();
        let start = if id == 1 {
            member.role = "learner".into();
            vocabulary.retain(|e| e.language != 1);
            ActorStart::Fixed(first.clone())
        } else {
            ActorStart::Assigned(assigned(vec![10]))
        };
        p.actor_editions.push(ActorEdition {
            actor: 20,
            id,
            evidence: vec![89 + id],
            state: Attendance::Present(Box::new(ActorProfile {
                earlier: vec![],
                start,
                member,
                vocabulary,
                memories: vec![word_memory(id, vec![10])],
            })),
        });
    }
    c
}

// Keep the original, fully authored population. Choose the contents by
// hand instead of using any dated expansion or its evidence helpers.
fn manual(old: bool) -> Catalogue {
    let mut c = school();
    let p = &mut c.populations[0].data;
    let proof = vec![10, if old { 90 } else { 91 }];
    if old {
        p.people[1].evidence = proof.clone();
        p.cast[1].role = "learner".into();
        p.vocabulary.retain(|v| v.actor != 20 || v.language != 1);
    } else {
        p.people.remove(1);
        p.roles.push(assigned(proof.clone()));
    }
    p.cast[1].evidence = proof.clone();
    for row in &mut p.vocabulary {
        if row.actor == 20 {
            row.evidence = proof.clone();
        }
    }
    p.memories.push(word_memory(if old { 1 } else { 2 }, proof));
    c
}

fn choice(c: Catalogue, old: bool) -> Result<Package, BuildError> {
    let l = Library::new(c)?;
    let plan = l.plan(&visit(old))?;
    l.compile(&plan.choose(1, "Test this reading")?)
}

#[test]
fn one_visit_two_private_histories_match_independent_casts() {
    let c = dated();
    let library = Library::new(serde_json::from_slice(&serde_json::to_vec(&c).unwrap()).unwrap()).unwrap();
    let mut prior = None;
    let mut saved: Option<Vec<u8>> = None;
    for (old, id) in [(true, 1), (false, 2)] {
        let plan = library.plan(&visit(old)).unwrap();
        let proposal: Recipe = serde_json::from_slice(&serde_json::to_vec(plan.proposal()).unwrap()).unwrap();
        let recipe = library.choose(&proposal, 1, "Test this reading").unwrap();
        let review = library.review(&recipe, 1).unwrap();
        let preview = library.preview(&recipe, 1).unwrap();
        let program = library.link(&recipe, &[Producer { actor: 30, verb: 7, recipient: None, object: None }]).unwrap();
        let selected = SelectedActor { edition: id, present: true, evidence: vec![89 + id] };
        assert_eq!(review.map.actor_editions[&20], selected);
        assert_eq!(preview.actor_editions[&20], selected);
        assert_eq!(program.actor_editions()[&20], selected);
        assert_eq!(program.space(), &review.map.space);
        assert!(preview.resolved_context().contains(&format!("Actor 20 · edition {id} · present")));
        let support = [10, 89 + id];
        for path in ["people[20]", "cast[20]", "memories[70]"] {
            assert_eq!(review.map.dependencies[path], support);
        }
        assert_eq!(review.map.dependencies[&format!("actor_editions[20][{id}]")], [89 + id]);
        assert_eq!(review.initial_belief(20, 55), Some(Belief::Known(id)));
        assert_eq!(review.initial_belief(30, 55), Some(Belief::Unknown));
        assert_eq!(review.initial_belief(20, 50), Some(Belief::Unknown));
        assert_eq!(preview.space.assigned().get(&20).copied(), (!old).then_some(64));
        let package = library.compile(&recipe).unwrap();
        let control = play(choice(manual(old), old).unwrap());
        let run = play(package.clone());
        assert_eq!(control.model().space(), run.model().space());
        assert_eq!(first_difference(control.commits(), run.commits()), None);
        let windows = [10, 20, 30].map(|actor| (actor, 0..run.cut())).into();
        assert_eq!(project_perceptions(&run, &windows).unwrap(), project_perceptions(&control, &windows).unwrap());
        assert_eq!(run.state().belief(10, 50), Some(Belief::Known(2)));
        let belief = run.state().belief(30, 50);
        let status = diagnose(&run, 5).unwrap().outcome.status;
        println!("Edition {id} · runner {belief:?} · {status:?}");
        if old {
            assert_eq!(belief, Some(Belief::Unknown));
            assert_eq!(status, Status::Expired);
        } else {
            assert_eq!(belief, Some(Belief::Known(2)));
            assert_eq!(status, Status::Met { tick: 8, event: 1 });
        }
        let bytes = save(&run).unwrap();
        let restored = load(package.clone(), &bytes, LIMITS).unwrap();
        assert_eq!(first_difference(restored.commits(), run.commits()), None);
        if let Some(first) = &saved {
            assert!(matches!(load(package, first, LIMITS), Err(ArchiveError::WrongBuild)));
        }
        saved = Some(bytes);
        if let Some(first) = prior {
            let diff = review.changes_to(&first).unwrap();
            assert_eq!(diff.actor_editions.modified, [20].into());
            assert_eq!(diff.minds.modified, [20].into());
            assert!(diff.vocabulary && !diff.site && diff.signals.is_empty() && diff.objectives.is_empty());
        }
        prior = Some(review);
        let mut reverse = c.clone();
        reverse.populations[0].data.actor_editions.reverse();
        assert_eq!(first_difference(run.commits(), play(choice(reverse, old).unwrap()).commits()), None);
        let mut edited = c.clone();
        edited.populations[0].data.actor_editions[0].id = 12;
        let edited = Library::new(edited).unwrap();
        assert!(
            matches!(edited.choose(&proposal,1,"Unreviewed edit"),Err(BuildError::Invalid{path,..}) if path=="review")
        );
    }
}

fn profile(c: &mut Catalogue, index: usize) -> &mut ActorProfile {
    let Attendance::Present(p) = &mut c.populations[0].data.actor_editions[index].state else {
        panic!("expected a profile")
    };
    p
}

#[test]
fn same_visit_and_sound_learning_one_word_is_sufficient() {
    let mut c = dated();
    let word = profile(&mut c, 1).vocabulary.iter().find(|e| e.language == 1).unwrap().clone();
    let mut changed = c.clone();
    profile(&mut changed, 0).vocabulary.push(word);
    let unknown = play(choice(c, true).unwrap());
    let known = play(choice(changed, true).unwrap());
    assert_eq!(unknown.model().program().actor_editions(), known.model().program().actor_editions());
    assert_eq!(unknown.model().space(), known.model().space());
    assert_eq!(unknown.model().role(20), Some("learner"));
    assert_eq!(known.model().role(20), Some("learner"));
    assert_eq!(unknown.state().belief(20, 55), known.state().belief(20, 55));
    assert_eq!(sounds_for(&unknown, 20).count(), 1);
    assert!(sounds_for(&unknown, 20).eq(sounds_for(&known, 20)));
    assert_eq!(unknown.state().belief(20, 50), Some(Belief::Unknown));
    assert_eq!(known.state().belief(20, 50), Some(Belief::Known(2)));
    assert_eq!(diagnose(&unknown, 5).unwrap().outcome.status, Status::Expired);
    assert_eq!(diagnose(&known, 5).unwrap().outcome.status, Status::Met { tick: 8, event: 1 });
}

#[test]
fn absence_needs_support_releases_a_slot_and_cannot_erase_an_obligation() {
    let mut c = dated();
    let mut helper = profile(&mut c, 1).clone();
    let ActorStart::Assigned(start) = &mut helper.start else { panic!() };
    start.id = 60;
    helper.member.policy.actor = 60;
    helper.member.role = "assistant".into();
    helper.memories.clear();
    helper.vocabulary.clear();
    c.populations[0].data.actor_editions.extend([
        ActorEdition { actor: 60, id: 1, evidence: vec![90], state: Attendance::Present(Box::new(helper)) },
        ActorEdition { actor: 60, id: 2, evidence: vec![91], state: Attendance::Absent {} },
    ]);
    let first = choice(c.clone(), true).unwrap();
    let next = choice(c.clone(), false).unwrap();
    assert_eq!(first.space().assigned()[&60], 64);
    assert_eq!(next.space().assigned()[&20], 64);
    assert_eq!(next.role(60), None);
    assert!(!next.space().people().contains_key(&60));
    assert!(!next.program().actor_editions()[&60].present);
    assert_eq!(next.program().dependencies()["actor_editions[60][2]"], [91]);
    let run = play(next);
    assert!(role_view(&run, 60).is_none());
    assert!(role_briefing(&run, 60).is_none());
    assert!(run.state().belief(60, 55).is_none());

    let mut required = c.clone();
    required.populations[0].data.actor_editions[1].state = Attendance::Absent {};
    assert!(choice(required.clone(), true).is_ok());
    let err = choice(required, false).err().unwrap();
    assert!(matches!(err,BuildError::Invalid{reason,..} if reason.contains("actor 20")));
    c.populations[0].data.actor_editions.pop();
    assert!(choice(c.clone(), true).is_ok());
    assert!(matches!(choice(c,false),Err(BuildError::Invalid{path,..}) if path=="actor_editions[60]"));
}

#[test]
fn no_fallback_on_conflict_unavailable_positions_or_mixed_identities() {
    for edit in 0..15 {
        let mut c = dated();
        match edit {
            0 => c.populations[0].data.actor_editions[1].id = 1,
            1 => c.populations[0].data.actor_editions[1].evidence = vec![90],
            2 => c.populations[0].data.actor_editions[1].evidence.clear(),
            3 => c.populations[0].data.actor_editions[1].evidence = vec![999],
            4 => profile(&mut c, 1).member.policy.actor = 19,
            5 => profile(&mut c, 1).memories[0].observation.recipient = 30,
            6 => profile(&mut c, 1).vocabulary[0].actor = 10,
            7 => profile(&mut c, 1).member.evidence = vec![999],
            8 => profile(&mut c, 1).memories[0].evidence.clear(),
            9 => profile(&mut c, 0).member.evidence = vec![91],
            10 => {
                let mut fixed = c.populations[0].data.people[0].clone();
                fixed.id = 20;
                c.populations[0].data.people.push(fixed);
            }
            11 => {
                let extra = profile(&mut c, 1).member.clone();
                c.populations[0].data.cast.push(extra);
            }
            12 => profile(&mut c, 0).memories[0].observation.id = 2,
            13 => profile(&mut c, 1).start = ActorStart::Assigned(Role { id: 31, ..assigned(vec![10]) }),
            _ => profile(&mut c, 0).start = ActorStart::Assigned(assigned(vec![91])),
        }
        assert!(choice(c, true).is_err(), "edit {edit}");
    }
    let mut c = dated();
    c.settings[1].data.slots.retain(|s| s.id != 64);
    assert!(choice(c.clone(), true).is_ok());
    assert!(matches!(choice(c, false), Err(BuildError::Space(_))));
}

fn deck() -> Draft {
    Draft::from_json(include_str!("data/sighting.json")).unwrap()
}

#[test]
fn extracted_profiles_preserve_the_flat_draft_and_private_replay() {
    let mut d = deck();
    let original = play(compile(&d).unwrap());
    let member = d.cast.remove(1);
    let start = ActorStart::Fixed(d.space.people.remove(1));
    d.actor_editions = vec![
        ActorEdition {
            actor: 20,
            id: 1,
            evidence: vec![10],
            state: Attendance::Present(Box::new(ActorProfile {
                start,
                member,
                memories: vec![],
                vocabulary: vec![],
                earlier: vec![],
            })),
        },
        ActorEdition { actor: 20, id: 2, evidence: vec![2], state: Attendance::Absent {} },
    ];
    let value = serde_json::to_value(&d).unwrap();
    let flat: Draft = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(flat, d);
    let mut invalid = value;
    invalid["actor_editions"][1]["state"]["member"] = serde_json::json!({});
    assert!(serde_json::from_value::<Draft>(invalid).is_err());
    let direct = play(compile(&flat).unwrap());
    assert_eq!(first_difference(original.commits(), direct.commits()), None);
    let preview = flat.preview(1).unwrap();
    let (catalogue, recipe) = flat.into_library("deck", ProductKeys::named("vessel", 1)).unwrap();
    assert_eq!(catalogue.populations[0].data.actor_editions, d.actor_editions);
    let library = Library::new(catalogue).unwrap();
    assert_eq!(library.preview(&recipe, 1).unwrap(), preview);
    let split = play(library.compile(&recipe).unwrap());
    assert_eq!(first_difference(direct.commits(), split.commits()), None);
    assert!(matches!(load(direct.model().clone(), &save(&original).unwrap(), LIMITS), Err(ArchiveError::WrongBuild)));
}

#[test]
fn one_of_512_independent_changes_modifies_only_its_own_opening_state() {
    let mut d = deck();
    let mut member = d.cast.remove(0);
    d.cast.clear();
    d.space.people.clear();
    d.signals.clear();
    d.looks.clear();
    let basis = d.history.assertions.iter().find(|a| a.id == 10).unwrap().clone();
    let period = d.history.date;
    let month = Period { day: None, ..period };
    let mut explicit = d.clone();
    for actor in 1..=512 {
        member.policy.actor = actor;
        member.policy.trusted = vec![actor];
        let first = 1000 + 2 * actor;
        let old = actor % 2 == 0;
        d.history.transitions.push(Transition {
            id: actor,
            starts: vec![first + 1],
            ends: vec![first],
            known_from: 1,
            known_until: None,
            approved: true,
            rationale: "One change of duty for this post".into(),
        });
        d.brief.readings[0].presence.push(Presence {
            assertion: first,
            period,
            present: old,
            rationale: "Test the duty on this visit".into(),
            approved: true,
        });
        d.space.placement.slots.push(Slot {
            id: actor,
            at: 1,
            opens: 0,
            closes: 9,
            tags: ["desk".into()].into(),
            evidence: vec![10],
        });
        for id in [1, 2] {
            let claim = first + id - 1;
            let mut a = history::Assertion {
                id: claim,
                subject: actor,
                property: "duty".into(),
                value: format!("Synthetic posting {id}"),
                ..basis.clone()
            };
            if id == 1 {
                a.valid_from = Period { month: Some(2), ..month };
                a.valid_until = Some(month);
            } else {
                a.valid_from = month;
                a.valid_until = None;
            }
            d.history.assertions.push(a);
            let start = Role { id: actor, leaves: 9, ..assigned(vec![10]) };
            let mut memory = word_memory(id, vec![10]);
            memory.observation.id = actor;
            memory.observation.recipient = actor;
            memory.observation.source = actor;
            if old == (id == 1) {
                let proof = vec![10, claim];
                explicit.cast.push(Member { evidence: proof.clone(), ..member.clone() });
                explicit.space.placement.roles.push(Role { evidence: proof.clone(), ..start.clone() });
                explicit.memories.push(Memory { observation: memory.observation.clone(), evidence: proof });
            }
            d.actor_editions.push(ActorEdition {
                actor,
                id,
                evidence: vec![claim],
                state: Attendance::Present(Box::new(ActorProfile {
                    earlier: vec![],
                    start: ActorStart::Assigned(start),
                    member: member.clone(),
                    memories: vec![memory],
                    vocabulary: vec![],
                })),
            });
        }
    }
    explicit.history = d.history.clone();
    explicit.brief = d.brief.clone();
    explicit.space.placement.slots = d.space.placement.slots.clone();
    d.actor_editions.reverse();
    let a = d.review(1).unwrap();
    let baseline = explicit.review(1).unwrap();
    assert_eq!(a.map.actor_editions.len(), 512);
    assert_eq!(a.map.space.assigned().len(), 512);
    assert_eq!(a.map.space, baseline.map.space);
    assert_eq!(a.cast, baseline.cast);
    let actual = play(compile(&d).unwrap());
    let control = play(compile(&explicit).unwrap());
    assert_eq!(first_difference(actual.commits(), control.commits()), None);
    let mut supported = 0;
    for actor in 1..=512 {
        let expected = Some(Belief::Known(1 + actor % 2));
        assert_eq!(a.initial_belief(actor, 55), expected);
        assert_eq!(baseline.initial_belief(actor, 55), expected);
        assert_eq!(actual.state().belief(actor, 55), expected);
        assert_eq!(control.state().belief(actor, 55), expected);
        assert_eq!(a.map.actor_editions[&actor].edition, 1 + actor % 2);
        supported += 1;
    }
    let change = &mut d.brief.readings[0].presence[299];
    change.present = !change.present;
    let b = d.review(1).unwrap();
    let diff = a.changes_to(&b).unwrap();
    assert_eq!(diff.actor_editions.modified, [300].into());
    assert_eq!(diff.minds.modified, [300].into());
    assert!(diff.assignments.is_empty());
    assert_eq!(b.initial_belief(300, 55), Some(Belief::Known(2)));
    println!(
        "{supported} people · {} editions · {} changed opening mind · no reassignment",
        d.actor_editions.len(),
        diff.minds.modified.len()
    );
}

#[test]
fn an_absence_cannot_be_filled_by_a_cohort_with_the_same_id() {
    let mut c = data();
    let p = &mut c.populations[1].data;
    p.actor_editions.push(ActorEdition { actor: 41, id: 1, evidence: vec![15], state: Attendance::Absent {} });
    assert!(matches!(p.clone().expand_cohorts(&c.settings[1].data.slots,24),
        Err(BuildError::Invalid{reason,..}) if reason.contains("overlapping actor IDs")));
}

#[test]
fn the_selected_policy_controls_admission_of_an_earlier_conversation() {
    let mut c = dated();
    c.populations[0].data.backstory = Some(serde_json::from_str(r#"{
        "prelude": {
            "start": 10,
            "observations": [
                {"id": 69, "recipient": 10, "source": 10, "topic": 55, "value": 7, "revision": 1, "observed": 2, "delivered": 2}
            ],
            "encounters": [
                {"id": 70, "speaker": 10, "observer": 20, "topic": 55, "revision": 1, "dispatch": 4, "delivered": 5, "admitted": true}
            ]
        },
        "basis": [
            {"event": 69, "evidence": [10]},
            {"event": 70, "evidence": [10]}
        ]
    }"#).unwrap());
    assert!(matches!(choice(c.clone(),true),Err(BuildError::Invalid{path,..}) if path=="backstory"));
    profile(&mut c, 0).memories.clear();
    // The second profile still has a memory with the same ID as the encounter.
    let open = Run::new(1, choice(c.clone(), true).unwrap());
    assert_eq!(open.state().belief(20, 55), Some(Belief::Known(7)));
    assert!(matches!(choice(c.clone(),false),Err(BuildError::Invalid{path,..}) if path=="backstory"));
    profile(&mut c, 1).memories.clear();
    profile(&mut c, 1).member.policy.trusted = vec![20];
    let guarded = Run::new(1, choice(c, false).unwrap());
    assert_eq!(guarded.state().belief(10, 55), Some(Belief::Known(7)));
    assert_eq!(guarded.state().belief(20, 55), Some(Belief::Unknown));
}

fn earlier_relay() -> Catalogue {
    let mut c = dated();
    // Move the first contact before the cut and let the interpreter
    // use only that earlier account in the visit.
    c.missions[0].data.signals.remove(0);
    c.missions[0].data.looks.clear();
    let current = profile(&mut c, 1).clone();
    for i in 0..2 {
        let p = profile(&mut c, i);
        *p = current.clone();
        p.memories.clear();
        p.earlier.push(EarlierProfile {
            actor: 20,
            before: 6 - i as u64,
            trusted: vec![10],
            vocabulary: vec![],
            evidence: vec![10],
        });
    }
    c.populations[0].data.backstory=Some(serde_json::from_str(r#"{
        "prelude":{"start":10,"observations":[
           {"id":69,"recipient":10,"source":10,"topic":50,"value":2,"revision":1,"observed":1,"delivered":1}
        ],"encounters":[
           {"id":70,"speaker":10,"observer":20,"language":1,"topic":50,"revision":1,"dispatch":2,"delivered":5,"admitted":true}
        ]},
        "basis":[{"event":69,"evidence":[10]},{"event":70,"evidence":[10]}]
    }"#).unwrap());
    c
}

#[test]
fn dating_a_lesson_changes_the_relays_first_memory_with_the_same_opening_vocabulary() {
    let c = earlier_relay();
    let l = Library::new(serde_json::from_slice(&serde_json::to_vec(&c).unwrap()).unwrap()).unwrap();
    let review = |old| {
        let r = l.plan(&visit(old)).unwrap().choose(1, "Test this reading").unwrap();
        l.review(&r, 1).unwrap()
    };
    let late = review(true);
    let early = review(false);
    let changes = late.changes_to(&early).unwrap();
    assert_eq!(changes.earlier.modified, [70].into());
    assert_eq!(changes.minds.modified, [20].into());
    // The active entries have different selector evidence. Both represent the same word.
    assert_eq!(early.map.space.assigned(), late.map.space.assigned());
    assert_eq!(late.earlier[&70].utterance, early.earlier[&70].utterance);
    assert_eq!(late.earlier[&70].interpretation, None);
    assert_eq!(early.earlier[&70].interpretation, Some((50, 2)));
    assert_eq!(late.earlier[&70].assertions, [10, 90]);
    assert_eq!(early.earlier[&70].assertions, [10, 91]);
    assert_eq!(early.map.dependencies["backstory.earlier[20][5]"], [10, 91]);
    for (old, status) in [(true, Status::Expired), (false, Status::Met { tick: 8, event: 1 })] {
        let r = play(choice(c.clone(), old).unwrap());
        assert_eq!(sounds_for(&r, 20).count(), 0);
        assert_eq!(diagnose(&r, 5).unwrap().outcome.status, status);
        let proof = explain(&r, Cause::Observation(3));
        if old {
            assert!(proof.is_none());
        } else {
            let proof = proof.unwrap();
            assert!(proof.steps.contains_key(&Cause::Observation(69)));
            assert_eq!(proof.steps[&Cause::Observation(70)].assertions, [10, 91]);
        }
    }
}

#[test]
fn earlier_abilities_cannot_cross_identities_or_mix_alternative_schedules() {
    let c = earlier_relay();
    for edit in 0..7 {
        let mut bad = c.clone();
        let other = profile(&mut bad, 1);
        let mut wrong = other.vocabulary[0].clone();
        match edit {
            0 => other.earlier[0].actor = 10,
            1 => other.earlier[0].evidence = vec![999],
            2 => {
                wrong.actor = 10;
                other.earlier[0].vocabulary.push(wrong);
            }
            3 => {
                wrong.evidence = vec![999];
                other.earlier[0].vocabulary.push(wrong);
            }
            4 => bad.populations[0].data.backstory = None,
            5 => {
                let mut shared = profile(&mut bad, 0).earlier[0].clone();
                shared.before = 3;
                bad.populations[0].data.backstory.as_mut().unwrap().earlier.push(shared);
            }
            _ => profile(&mut bad, 0).earlier[0].evidence = vec![91],
        }
        assert!(choice(bad, true).is_err(), "edit {edit}");
    }
}
