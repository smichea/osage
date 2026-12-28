// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{Draft, history};

pub fn meeting(desk: u64, delivery: Option<u64>) -> Draft {
    let mut d = Draft::from_json(include_str!("../data/score.json")).unwrap();
    d.revision = "two-desks/1".into();
    let claim = 9 + desk;
    d.history.choices =
        vec![history::Choice { selected: claim, rationale: "One of two exercise appointments.".into() }];
    d.space.required.clear();
    d.space.people[2].at = desk;
    d.space.people[2].evidence = vec![10, claim];
    d.memories[1].evidence = vec![10, claim];
    d.memories[1].observation.value = desk;
    d.agreements[0].start = 0;
    for objective in &mut d.objectives {
        objective.place = None;
    }
    if let Some(tick) = delivery {
        d.signals[0].delay = tick - d.signals[0].dispatch;
    } else {
        d.signals.clear();
    }
    d
}
