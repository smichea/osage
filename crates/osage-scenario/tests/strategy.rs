// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    mission::Status,
    run::{Run, strategy::Verdict},
    strategy::{Feedback, Information, Menu, Study},
    *,
};

#[path = "support/appointments.rs"]
mod appointments;
use appointments::meeting;

fn pair(at: Option<u64>) -> [Package; 2] {
    [2, 3].map(|desk| compile(&meeting(desk, at)).unwrap())
}

fn choose(tick: u64) -> Study {
    Study {
        actor: 10,
        objectives: vec![102],
        attempts: 1024,
        choices: vec![Menu { tick, targets: vec![Some(2), Some(3)] }],
    }
}

fn arrivals(run: &Run<Package>) -> Vec<(u64, u64)> {
    run.commits().flat_map(|c| c.receipt.events.iter().filter(|e| e.verb == 1).map(|e| (e.tick, e.place))).collect()
}

#[test]
fn individual_success_cannot_predict_an_unheard_destination() {
    for delivery in [Some(40), None] {
        let models = pair(delivery);
        for model in &models {
            let study = choose(40);
            let report = study.search(std::slice::from_ref(model), Information::Fixed).unwrap();
            let Verdict::Witness(plan) = report.verdict else { panic!() };
            let run = study.replay(model.clone(), Information::Fixed, &plan).unwrap();
            assert_eq!(arrivals(&run).len(), 1);
            let other = if model == &models[0] { 1 } else { 0 };
            assert!(study.replay(models[other].clone(), Information::Fixed, &plan).is_err());
        }
        for tick in [0, 39, 40, 41, 49] {
            let study = choose(tick);
            assert_eq!(study.search(&models, Information::Fixed).unwrap().verdict, Verdict::Contradiction);
            let report = study.search(&models, Information::Participant).unwrap();
            assert_eq!(report.rejected, 0);
            if delivery.is_some_and(|t| t < tick) {
                let Verdict::Witness(plan) = report.verdict else { panic!() };
                for (i, model) in models.iter().enumerate() {
                    let r = study.replay(model.clone(), Information::Participant, &plan).unwrap();
                    assert_eq!(arrivals(&r), [(tick + [15, 70][i], i as u64 + 2)]);
                }
            } else {
                assert_eq!(report.verdict, Verdict::Contradiction);
            }
        }
    }
}

#[test]
fn compare_every_decision_near_the_deadline_with_an_independent_clock() {
    for delivery in 40..=51 {
        let models = pair(Some(delivery));
        for departure in 38..=52 {
            // The player can react only after receipt. The far desk
            // requires 70 steps and the acceptance window ends at 120.
            let expected = delivery < departure && departure + 70 < 120;
            let study = choose(departure);
            match study.search(&models, Information::Participant).unwrap().verdict {
                Verdict::Witness(plan) => {
                    assert!(expected);
                    for (i, model) in models.iter().enumerate() {
                        let run = study.replay(model.clone(), Information::Participant, &plan).unwrap();
                        let accepted = departure + [15, 70][i];
                        assert_eq!(run.cut() as u64, accepted + 1);
                        let last = &run.commits().next_back().unwrap().receipt;
                        assert!(matches!(last.outcomes[2].status, Status::Met { tick, .. } if tick == accepted));
                    }
                }
                Verdict::Contradiction => assert!(!expected),
                Verdict::Unknown => panic!("a single binary decision fits the budget"),
            }
        }
    }
}

#[test]
fn ignore_private_build_fields_and_another_persons_knowledge() {
    let a = meeting(2, Some(40));
    let mut b = meeting(3, Some(40));
    // Both attendants give the same answer, with different observation
    // IDs and different private evidence. Changing the ID or build label
    // cannot tell the player which destination would work.
    b.revision = "a-different-archive".into();
    b.signals[0].id = 777;
    b.memories[1].observation.value = 2;
    let models = [a, b].map(|v| compile(&v).unwrap());
    assert_eq!(choose(41).search(&models, Information::Participant).unwrap().verdict, Verdict::Contradiction);
    let [mut left, mut right] = models.map(|model| Run::new(1, model));
    assert_eq!(Feedback::latest(&left, 10), None);
    for tick in 0..=40 {
        let frame = if tick == 0 {
            Frame { control: vec![Control { actor: 10, manual: true }], ..Default::default() }
        } else {
            Frame::default()
        };
        left.advance(frame.clone()).unwrap();
        right.advance(frame).unwrap();
        let feedback = Feedback::latest(&left, 10).unwrap();
        assert_eq!(Some(feedback.clone()), Feedback::latest(&right, 10));
        assert_eq!(feedback.view, role_view(&left, 10).unwrap());
        assert_eq!(feedback.briefing, role_briefing(&left, 10).unwrap());
        assert_eq!(feedback.perceptions.len(), usize::from(tick == 40));
        assert_eq!(feedback.resolution, None);
        assert!(Feedback::latest(&left, 20).is_none());
    }
}

#[test]
fn fresh_replay_rechecks_the_menu_the_observations_and_the_terminal_goal() {
    let models = pair(Some(40));
    let study = choose(41);
    let report = study.search(&models, Information::Participant).unwrap();
    let Verdict::Witness(plan) = report.verdict else { panic!() };
    let mut changed = choose(41);
    changed.choices[0].targets = vec![Some(3)];
    let error = |study: &Study, model| match study.replay(model, Information::Participant, &plan) {
        Ok(_) => panic!("a changed assumption must be checked"),
        Err(why) => why,
    };
    assert!(error(&changed, models[0].clone()).contains("outside the menu"));
    assert!(error(&study, pair(None)[0].clone()).contains("unexpected observation at tick 40"));
    let mut early = meeting(3, Some(40));
    early.objectives[2].end = 111;
    assert!(error(&study, compile(&early).unwrap()).contains("without meeting"));
    let mut limited = study.clone();
    limited.attempts = report.attempts - 1;
    assert_eq!(limited.search(&models, Information::Participant).unwrap().verdict, Verdict::Unknown);
    limited.attempts += 1;
    assert_eq!(limited.search(&models, Information::Participant).unwrap().verdict, Verdict::Witness(plan));
}

#[test]
fn reject_ambiguous_menus_changed_prerequisites_and_unavailable_roles() {
    let study = choose(41);
    let models = pair(Some(40));
    let bad = |study: &Study, models: &[Package]| study.search(models, Information::Participant).unwrap_err();
    assert!(bad(&study, &[]).contains("build"));
    for targets in [vec![], vec![None, None], vec![Some(2), Some(2)], vec![Some(999)]] {
        let mut malformed = study.clone();
        malformed.choices[0].targets = targets;
        bad(&malformed, &models);
    }
    let mut repeated = study.clone();
    repeated.choices.push(study.choices[0].clone());
    bad(&repeated, &models);
    bad(&choose(130), &models);
    for objectives in [vec![], vec![102, 102], vec![1000]] {
        bad(&Study { objectives, ..study.clone() }, &models);
    }
    assert!(bad(&Study { actor: 20, ..study.clone() }, &models).contains("playable"));
    for mismatch in ["time", "role", "predicate", "absent"] {
        let mut d = meeting(3, Some(40));
        match mismatch {
            "time" => d.ticks_per_second = 2,
            "role" => d.cast[0].role = "different role".into(),
            "predicate" => d.objectives[0].place = Some(3),
            "absent" => d.space.people[0].leaves = 129,
            _ => unreachable!(),
        }
        bad(&study, &[models[0].clone(), compile(&d).unwrap()]);
    }
    let mut d = meeting(3, Some(40));
    d.objectives[2].end = 113;
    let mut idle = choose(41);
    idle.choices[0].targets.insert(0, None);
    let report = idle.search(&[models[0].clone(), compile(&d).unwrap()], Information::Participant).unwrap();
    assert!(matches!(report.verdict, Verdict::Witness(_)));
}

#[test]
fn latest_actionable_feedback_matches_a_full_scan_including_the_last_usable_tick() {
    let models = pair(Some(40));
    let mut study = choose(49);
    study.attempts = 100_000;
    let bound = study.tolerance(&models, 129).unwrap();
    assert!(bound.complete());
    assert_eq!(bound.impossible_from, Some(9));
    let (delay, plan) = bound.witnessed.as_ref().unwrap();
    assert_eq!(*delay, 8);
    assert_eq!(bound.probes.iter().map(|p| p.delay).collect::<Vec<_>>(), [0, 8, 9]);
    let mut total = 0;
    let mut stop_at_first = 0;
    for d in 0..=129 {
        let report = study.search(&models, Information::Delayed(d)).unwrap();
        total += report.attempts;
        if d <= 9 {
            stop_at_first += report.attempts;
        }
        if d <= 8 {
            let Verdict::Witness(witness) = report.verdict else { panic!() };
            for model in &models {
                let run = study.replay(model.clone(), Information::Delayed(d), &witness).unwrap();
                assert!(matches!(run.cut(), 65 | 120));
            }
        } else {
            assert_eq!(report.verdict, Verdict::Contradiction);
        }
    }
    assert!(bound.attempts < total && bound.attempts < stop_at_first);
    eprintln!(
        "{} probes, {} transitions, exhaustive {total}, stop at first negative {stop_at_first}",
        bound.probes.len(),
        bound.attempts
    );
    for model in &models {
        study.replay(model.clone(), Information::Delayed(8), plan).unwrap();
        assert!(study.replay(model.clone(), Information::Delayed(9), plan).is_err());
    }
    assert_eq!(
        study.search(&models, Information::Delayed(0)).unwrap(),
        study.search(&models, Information::Participant).unwrap()
    );
    assert_eq!(
        study.search(&models, Information::Delayed(usize::MAX)).unwrap(),
        study.search(&models, Information::Fixed).unwrap()
    );
    let partial = Study { attempts: bound.attempts - 1, ..study.clone() }.tolerance(&models, 129).unwrap();
    assert!(!partial.complete());
    assert_eq!(partial.attempts + 1, bound.attempts);
    assert_eq!(partial.probes.last().unwrap().outcome, strategy::Outcome::Unknown);
    assert!(partial.witnessed.unwrap().0 <= 8);
    assert_eq!(partial.impossible_from, None);
    let exact = Study { attempts: bound.attempts, ..study }.tolerance(&models, 129).unwrap();
    assert_eq!(exact, bound);
}

#[test]
fn tolerance_can_be_absent_zero_above_the_cap_or_unresolved() {
    let models = pair(Some(40));
    let study = Study { attempts: 50_000, ..choose(41) };
    for cap in [0, 1, 2, 8, 129] {
        let r = study.tolerance(&models, cap).unwrap();
        assert!(r.complete());
        assert_eq!(r.impossible_from, (cap > 0).then_some(1));
        assert_eq!(r.witnessed.unwrap().0, 0);
        let fulfilled = study.tolerance(&models[..1], cap).unwrap();
        assert!(fulfilled.complete());
        assert!(fulfilled.impossible_from.is_none());
        assert_eq!(fulfilled.witnessed.unwrap().0, cap);
        assert!(fulfilled.probes.len() <= 2);
    }
    let no = study.tolerance(&pair(None), 129).unwrap();
    assert!(no.complete() && no.witnessed.is_none());
    assert_eq!(no.impossible_from, Some(0));
    assert_eq!(no.probes.len(), 1);
    let unknown = Study { attempts: 0, ..study.clone() }.tolerance(&models, usize::MAX).unwrap();
    assert!(!unknown.complete() && unknown.witnessed.is_none());
    assert_eq!(unknown.impossible_from, None);
    assert_eq!(unknown.probes.len(), 1);
    let same = study.tolerance(&models[..1], usize::MAX).unwrap();
    assert!(same.complete() && same.witnessed.unwrap().0 == usize::MAX);
}

#[test]
fn a_new_policy_can_wait_for_a_clue_that_the_first_one_needs_immediately() {
    let models = pair(Some(40));
    let mut study = choose(41);
    study.attempts = 100_000;
    study.choices[0].targets.push(None);
    study.choices.push(Menu { tick: 49, targets: vec![Some(2), Some(3)] });
    let Verdict::Witness(first) = study.search(&models, Information::Participant).unwrap().verdict else { panic!() };
    assert_eq!(first.delay_margin(129), 0);
    let result = study.tolerance(&models, 129).unwrap();
    assert!(result.complete());
    assert_eq!(result.impossible_from, Some(9));
    let (delay, plan) = result.witnessed.unwrap();
    assert_eq!(delay, 8);
    for model in models {
        let run = study.replay(model, Information::Delayed(delay), &plan).unwrap();
        assert!(run.commits().nth(41).unwrap().input.orders.is_empty());
        assert_eq!(run.commits().nth(49).unwrap().input.orders.len(), 1);
    }
}
