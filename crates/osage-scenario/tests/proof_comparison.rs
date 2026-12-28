// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    Continuation, Control, Draft, Frame, Order, Package, branch_at, compare, compile,
    mission::{Outcome, Status},
    run::Run,
    simulate_until,
};

fn travellers() -> Draft {
    let mut draft = Draft::from_json(include_str!("data/score.json")).unwrap();
    draft.signals.clear();
    draft.cast[1].mobile = true;
    draft.cast[1].playable = true;
    draft.agreements[0].start = 0;
    draft
}

fn departure(orders: &[(u64, u64)]) -> Frame {
    Frame {
        control: vec![Control { actor: 10, manual: true }, Control { actor: 20, manual: true }],
        orders: orders.iter().map(|&(actor, target)| Order::travel(actor, target)).collect(),
        ..Frame::default()
    }
}

fn pair(draft: &Draft, left: Frame, right: Frame) -> (Run<Package>, Run<Package>) {
    let mut reference = Run::new(1, compile(draft).unwrap());
    reference.advance(left).unwrap();
    simulate_until(&mut reference, 71).unwrap();
    let child = branch_at(&reference, 0, 2, "change departures", right, Continuation::Resubmit).unwrap();
    (reference, child)
}

fn outcomes(run: &Run<Package>) -> &[Outcome] {
    &run.commits().next_back().unwrap().receipt.outcomes
}

#[test]
fn an_unrelated_arrival_renumbers_every_proof_without_changing_one() {
    // At tick 70 the arrival, offer and acceptance occupy three slots in one receipt.
    let (a, b) = pair(&travellers(), departure(&[(10, 3)]), departure(&[(10, 3), (20, 2)]));
    for (index, id) in [1, 2, 3].into_iter().enumerate() {
        assert_eq!(outcomes(&a)[index].status, Status::Met { event: id, tick: 70 });
        assert_eq!(outcomes(&b)[index].status, Status::Met { event: id + 1, tick: 70 });
    }
    for (left, right) in [(&a, &b), (&b, &a)] {
        let diff = compare(left, right).unwrap();
        assert!(diff.first_event.is_some());
        assert_eq!(diff.first_outcome_difference, None);
        assert!(diff.changed_objectives.is_empty());
    }
}

#[test]
fn a_wildcard_can_hide_a_different_witness_under_the_same_number() {
    let mut draft = travellers();
    draft.objectives.truncate(1);
    draft.objectives[0].actor = None;
    draft.objectives[0].place = None;
    draft.space.links[1].ticks = 70;
    // Vary actor and place independently, keeping tick, verb and ID fixed.
    for alternative in [(20, 3), (10, 2)] {
        let (a, b) = pair(&draft, departure(&[(10, 3)]), departure(&[alternative]));
        assert_eq!(outcomes(&a), outcomes(&b));
        assert_eq!(outcomes(&a)[0].status, Status::Met { event: 1, tick: 70 });
        let diff = compare(&a, &b).unwrap();
        let fact = diff.first_event.unwrap().right.unwrap();
        assert_eq!((fact.actor, fact.place), alternative);
        let proof = diff.first_outcome_difference.unwrap();
        assert_eq!(proof.index, 0);
        assert_eq!(proof.left.as_ref(), outcomes(&a).first());
        assert_eq!(proof.right.as_ref(), outcomes(&b).first());
        assert!(diff.changed_objectives.is_empty());
    }
}

#[test]
fn first_difference_follows_authored_order_and_verdicts_follow_id_order() {
    let mut draft = travellers();
    draft.objectives.reverse();
    let (a, b) = pair(&draft, departure(&[(10, 3)]), departure(&[]));
    let diff = compare(&a, &b).unwrap();
    let proof = diff.first_outcome_difference.unwrap();
    assert_eq!(proof.index, 0);
    assert_eq!(proof.left.unwrap().objective, 102);
    assert_eq!(proof.right.unwrap().status, Status::Pending);
    assert_eq!(diff.changed_objectives, [100, 101, 102]);
}
