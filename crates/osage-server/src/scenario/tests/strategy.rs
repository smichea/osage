// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use osage_scenario::{
    run::strategy::Verdict,
    strategy::{Feedback, Information, Menu, Plan, Study},
};

#[test]
fn the_author_strategy_can_be_followed_with_only_the_seated_players_inputs() {
    // A report may come a tick later. The second player action will
    // be refused during travel. Both observations are visible to the
    // player without a private route, evidence ID or mission verdict.
    let study = Study {
        actor: 10,
        objectives: vec![102],
        attempts: 1024,
        choices: vec![Menu { tick: 40, targets: vec![Some(3)] }, Menu { tick: 41, targets: vec![Some(2)] }],
    };
    for (local, region) in [(1, 1), (1, 30), (7, 30), (30, 60)] {
        let models = [1, 2].map(|delay| {
            let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/score.json")).unwrap();
            d.ticks_per_second = local;
            d.signals[0].delay = delay;
            compile(&d).unwrap()
        });
        for lag in [0, 1, 8, 130] {
            let mode = if lag == 0 { Information::Participant } else { Information::Delayed(lag) };
            let result = study.search(&models, mode).unwrap();
            let Verdict::Witness(plan) = result.verdict else { panic!() };
            for model in &models {
                let (reference, replies) = play(&study, model, region, lag, &plan);
                assert_eq!(replies, [Ok(()), Err(Refusal::InTransit)]);
                assert_eq!(reference.cut(), 111);
            }
        }
    }
}

#[test]
fn the_same_strategy_uses_only_delivered_feedback_to_choose_the_desk() {
    let study = Study {
        actor: 10,
        objectives: vec![102],
        attempts: 1024,
        choices: vec![Menu { tick: 49, targets: vec![Some(2), Some(3)] }],
    };
    for (local, region) in [(1, 1), (1, 30), (7, 30), (30, 60)] {
        let models = [2, 3].map(|desk| {
            let mut d = appointments::meeting(desk, Some(40));
            d.ticks_per_second = local;
            compile(&d).unwrap()
        });
        let result = study.tolerance(&models, 129).unwrap();
        assert_eq!(result.impossible_from, Some(9));
        let (lag, plan) = result.witnessed.unwrap();
        assert_eq!(lag, 8);
        for (i, model) in models.iter().enumerate() {
            let (run, replies) = play(&study, model, region, lag, &plan);
            assert_eq!(replies, [Ok(())]);
            assert_eq!(run.cut(), [65, 120][i]);
            let command = &run.commits().nth(49).unwrap().input.orders;
            assert_eq!(command, &[Order::travel(10, i as u64 + 2)]);
        }
    }
}

fn play(
    study: &Study,
    model: &Package,
    region: u32,
    lag: usize,
    plan: &Plan,
) -> (Run<Package>, Vec<Result<(), Refusal>>) {
    let mode = Information::Delayed(lag);
    let reference = study.replay(model.clone(), mode, plan).unwrap();
    let mut host = ScenarioHost::new(Run::new(1, model.clone()), region).unwrap();
    let mut incoming = std::collections::VecDeque::new();
    let player = Joined { session: 11, kind: SessionKind::Human, role: Role::Player, controller: default() };
    host.assign_player(&player, study.actor).unwrap();
    let mut strategy = plan.start();
    let mut window = None;
    let mut replies = Vec::new();
    let mut elapsed = 0;
    while let Some(frame) = strategy.input() {
        let depth = host.run().cut();
        if let Some(order) = frame.orders.first() {
            let mut action = role_request();
            action.request.request_id = depth as u64;
            action.request.target = order.target;
            action.request.action = "test.walk".into();
            assert_eq!(host.order(&action, order.target), Ok(Admission::Queued));
        }
        let results = loop {
            let messages = host.step(&Tick(elapsed)).unwrap();
            elapsed += 1;
            if host.run().cut() != depth {
                break messages;
            }
            assert!(messages.is_empty());
            assert!(elapsed < 10000);
        };
        assert_eq!(results.len(), frame.orders.len());
        let page = host.perceptions(11, window.as_ref(), NonZeroUsize::new(1).unwrap()).unwrap();
        assert!(!page.more);
        let feedback = Feedback {
            view: host.view(11).unwrap(),
            briefing: host.briefing(11).unwrap(),
            perceptions: page.events,
            resolution: results.first().map(|message| message.result),
        };
        window = Some(page.next);
        incoming.push_back(feedback);
        let due = if incoming.len() > lag { incoming.pop_front() } else { None };
        strategy.observe(&due).unwrap();
        replies.extend(results.into_iter().map(|message| message.result));
    }

    assert_eq!(first_difference(host.run().commits(), reference.commits()), None);
    (reference, replies)
}
