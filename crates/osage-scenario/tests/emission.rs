// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Common checks for both the station authority and the reference adapter.

use osage_scenario::{
    BuildError, Draft, Producer, compile, link,
    mission::{Event, Status},
};

fn station() -> Draft {
    let mut d = Draft::from_json(include_str!("data/connection.json")).unwrap();
    d.objectives.truncate(1);
    d.space.people[0].enters = 1;
    d.space.people[0].leaves = 3;
    d.space.people[1].enters = 5;
    d.space.people[1].leaves = 7;
    d
}

fn board(actor: u64) -> Producer {
    Producer { actor, verb: 7, recipient: None, object: None }
}

fn event(id: u64, actor: u64, tick: u64) -> Event {
    Event { id, simultaneous_with: None, actor, tick, verb: 7, place: 5, recipient: None, object: None }
}

#[test]
fn actor_filters_and_disjoint_shifts_match_tick_enumeration() {
    let mut d = station();
    let mut checked = 0;
    for actor in [None, Some(10), Some(20)] {
        for start in 0..8 {
            for end in start + 1..=8 {
                let goal = &mut d.objectives[0];
                goal.actor = actor;
                goal.start = start;
                goal.end = end;
                let possible = (start..end).any(|tick| match tick {
                    1 | 2 => actor != Some(20),
                    5 | 6 => actor != Some(10),
                    _ => false,
                });
                for producers in [[board(10), board(20)], [board(20), board(10)]] {
                    let result = link(&d, &producers);
                    if possible {
                        result.unwrap();
                    } else {
                        assert!(
                            matches!(result,Err(BuildError::Mission(msg)) if msg.contains("present during objective 1"))
                        );
                    }
                    checked += 1;
                }
            }
        }
    }
    assert_eq!(checked, 216);
}

#[test]
fn event_tick_controls_presence_even_after_success_and_in_diagnosis() {
    let mut d = station();
    d.objectives[0].actor = None;
    let program = link(&d, &[board(10), board(20)]).unwrap();
    for actor in [10, 20] {
        for tick in 0..8 {
            let accepted = if actor == 10 { matches!(tick, 1 | 2) } else { matches!(tick, 5 | 6) };
            let batch = [event(1, actor, tick)];
            let advance = program.progress().advance(&batch, 8);
            let diagnosis = program.diagnose(1, &batch, 8);
            if accepted {
                assert_eq!(advance.unwrap()[0].status, Status::Met { event: 1, tick });
                assert_eq!(diagnosis.unwrap().outcome.status, Status::Met { event: 1, tick });
            } else {
                let why = format!("event 1: actor {actor} absent at tick {tick}");
                assert_eq!(advance.unwrap_err(), why);
                assert_eq!(diagnosis.unwrap_err(), why);
            }
        }
    }
    let mut cursor = program.progress();
    cursor.advance(&[], 0).unwrap();
    let before = cursor.clone();
    let invalid = [event(1, 10, 1), event(2, 20, 4)];
    assert!(cursor.advance(&invalid, 6).is_err());
    assert_eq!(cursor, before);
    assert!(program.diagnose(1, &invalid, 6).is_err());
    let corrected = [event(1, 10, 1), event(2, 20, 5)];
    assert_eq!(cursor.advance(&corrected, 6).unwrap()[0], program.diagnose(1, &corrected, 6).unwrap().outcome);
}

#[test]
fn check_the_complete_signature_but_only_the_speakers_presence() {
    let mut d = station();
    let goal = &mut d.objectives[0];
    goal.recipient = Some(20);
    goal.actor = None;
    goal.end = 3;
    let message = Producer { recipient: Some(20), ..board(10) };
    let program = link(&d, &[message]).unwrap();
    let report = Event { recipient: Some(20), ..event(1, 10, 2) };
    assert!(program.progress().advance(&[report], 2).is_ok());
    // The later actor matches the verb alone.
    d.objectives[0].start = 5;
    d.objectives[0].end = 7;
    assert!(matches!(link(&d, &[message, board(20)]), Err(BuildError::Mission(_))));
    d.objectives[0].end = 5;
    assert!(matches!(link(&d, &[message]), Err(BuildError::Mission(msg)) if msg.contains("invalid interval")));
    let invalid = [Event { recipient: Some(20), ..event(1, 10, 0) }, event(2, 20, 1)];
    assert_eq!(program.progress().advance(&invalid, 1).unwrap_err(), "undeclared signature for event 2");
}

#[test]
fn a_route_after_an_objective_cannot_supply_an_earlier_emitter() {
    let mut d = Draft::from_json(include_str!("data/score.json")).unwrap();
    d.space.people[0].enters = 40;
    d.objectives[0].end = 40;
    assert!(matches!(compile(&d), Err(BuildError::Mission(msg)) if msg.contains("present during objective 100")));
    // A one-tick overlap is enough for linking, even though travel takes longer.
    d.objectives[0].end = 41;
    assert!(compile(&d).is_ok());
}
