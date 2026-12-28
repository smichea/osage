// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    Adjustment, Change, Draft, Frame, Package,
    archive::{Error, Limits, load, save},
    compile,
    library::{Catalogue, Library, Recipe},
    mission::Status,
    run::{Model, Run, RunError, first_difference},
    simulate_until,
};
use std::io::{Read, Write};
use std::process::{Command, Stdio};

const LIMITS: Limits = Limits { bytes: 1 << 20, ticks: 200 };

fn draft() -> Draft {
    Draft::from_json(include_str!("data/score.json")).unwrap()
}

fn package() -> Package {
    compile(&draft()).unwrap()
}

fn delay() -> Frame {
    Frame { changes: vec![Change { signal: 3, adjustment: Adjustment::Delay { extra: 10 } }], ..Default::default() }
}

fn histories() -> [Run<Package>; 2] {
    let mut base = Run::new(1, package());
    simulate_until(&mut base, 39).unwrap();
    let mut late = base.fork(2, "try the late report", delay()).unwrap();
    simulate_until(&mut base, 130).unwrap();
    simulate_until(&mut late, 130).unwrap();
    [base, late]
}

#[test]
fn recover_every_cut_with_pending_messages_and_movement() {
    let mut live = Run::new(1, package());
    for through in 0..=130 {
        simulate_until(&mut live, through).unwrap();
        let data = save(&live).unwrap();
        let mut replay = load(package(), &data, LIMITS).unwrap();
        assert_eq!(live.state(), replay.state());
        assert_eq!(first_difference(live.commits(), replay.commits()), None);
        assert!(replay.is_replay());
        assert_eq!(replay.advance(Frame::default()), Err(RunError::NeedsFork(through as usize + 1)));
        assert_eq!(save(&replay).unwrap(), data);
        if through == 39 {
            let mut child = replay.fork(2, "try the late report", delay()).unwrap();
            simulate_until(&mut child, 130).unwrap();
            assert_eq!(save(&child).unwrap(), save(&histories()[1]).unwrap());
        }
    }
}

#[test]
fn inputs_and_receipts_are_sparse_and_the_approved_build_is_external() {
    let [base, late] = histories();
    for run in [&base, &late] {
        let bytes = save(run).unwrap();
        let text = std::str::from_utf8(&bytes).unwrap();
        assert!(!text.contains("copyist") && !text.contains("Versailles") && !text.contains("trusted"));
        let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(doc["tape"]["inputs"].as_array().unwrap().len(), usize::from(run.id() == 2));
        assert!(doc["tape"]["receipts"].as_array().unwrap().len() < 12);
        let reopened = load(package(), &bytes, LIMITS).unwrap();
        assert_eq!(reopened.branch(), run.branch());
        assert_eq!(reopened.state(), run.state());
        assert!(matches!(load(package(), &bytes, Limits { bytes: bytes.len() - 1, ..LIMITS }), Err(Error::TooLarge)));
        assert!(matches!(load(package(), &bytes, Limits { ticks: 129, ..LIMITS }), Err(Error::TooLong)));
        assert!(matches!(load(package(), &bytes[..bytes.len() - 1], LIMITS), Err(Error::Encoding(_))));
        let mut changed = draft();
        changed.objectives[2].end = 110;
        assert!(matches!(load(compile(&changed).unwrap(), &bytes, LIMITS), Err(Error::WrongBuild)));
    }
}

#[test]
fn a_new_process_rebuilds_both_histories_from_the_original_source() {
    const CHILD: &str = "OSAGE_SCENARIO_CHILD_REPLAY";
    if std::env::var_os(CHILD).is_some() {
        let mut bytes = Vec::new();
        std::io::stdin().read_to_end(&mut bytes).unwrap();
        let replay = load(package(), &bytes, LIMITS).unwrap();
        let comparison = histories();
        let original = &comparison[replay.id() as usize - 1];
        assert_eq!(first_difference(replay.commits(), original.commits()), None);
        assert_eq!(replay.state(), original.state());
        assert_eq!(replay.branch(), original.branch());
        assert_eq!(save(&replay).unwrap(), bytes);
        let verdict = &replay.commits().next_back().unwrap().receipt.outcomes[2].status;
        assert_eq!(matches!(verdict, Status::Expired), replay.id() == 2);
        println!("verified replay {}", replay.id());
        return;
    }
    for run in histories() {
        let bytes = save(&run).unwrap();
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "a_new_process_rebuilds_both_histories_from_the_original_source", "--nocapture"])
            .env(CHILD, "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(&bytes).unwrap();
        let result = child.wait_with_output().unwrap();
        assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
        assert!(String::from_utf8_lossy(&result.stdout).contains(&format!("verified replay {}", run.id())));
    }
}

#[test]
fn direct_apply_checks_the_state_binding_before_mutation() {
    let a = package();
    let mut state = a.start();
    let mut d = draft();
    d.objectives[2].end = 110;
    let b = compile(&d).unwrap();
    let before = state.clone();
    assert!(b.apply(&mut state, &Frame::default()).is_err());
    let other = compile(&Draft::from_json(include_str!("data/sighting.json")).unwrap()).unwrap();
    assert!(other.apply(&mut state, &Frame::default()).is_err());
    assert_eq!(state, before);
    package().apply(&mut state, &Frame::default()).unwrap();
    assert_eq!(state.next_tick(), 1);
}

#[test]
fn binding_uses_only_the_chosen_library_entries_and_their_pins() {
    let mut c: Catalogue = serde_json::from_str(include_str!("data/library.json")).unwrap();
    let mut r: Recipe = serde_json::from_str(include_str!("data/recipe.json")).unwrap();
    let mut run = Run::new(1, Library::new(c.clone()).unwrap().compile(&r).unwrap());
    simulate_until(&mut run, 24).unwrap();
    let data = save(&run).unwrap();
    c.missions.pop();
    let same = Library::new(c.clone()).unwrap().compile(&r).unwrap();
    assert_eq!(load(same, &data, LIMITS).unwrap().state(), run.state());
    c.populations[0].key.revision += 1;
    r.selections[1].population.revision += 1;
    let new = Library::new(c).unwrap().compile(&r).unwrap();
    assert!(new.apply(&mut run.model().start(), &Frame::default()).is_err());
    assert!(matches!(load(new, &data, LIMITS), Err(Error::WrongBuild)));
}
