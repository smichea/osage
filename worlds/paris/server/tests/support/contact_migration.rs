// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A contact remains open while the lower-ID player and the contact solver move to the other region.
use super::{ContactTrial, SERVER, projection, proto};
use std::process::Command;

fn admin(c: &ContactTrial, command: &str, args: &[&str]) -> String {
    let output = Command::new(SERVER)
        .arg(command)
        .arg(c.site.record.with_file_name("mobility.json"))
        .args(args)
        .output()
        .unwrap();
    assert!(output.status.success(), "{command}: {}", String::from_utf8_lossy(&output.stderr));
    String::from_utf8(output.stdout).unwrap().trim().into()
}

fn check_open(c: &ContactTrial, begin: &proto::ContactEvent) {
    let split = projection(&c.a);
    let control = projection(&c.ra);
    assert_eq!(split, projection(&c.b));
    assert_eq!(split.actors, c.actors);
    assert_eq!(split.through_tick, c.site.tick);
    assert_eq!(split.phase, control.phase, "contact lost at {} during walker handoff: {split:?}", c.site.tick);
    assert_eq!(split.inside, Some(true));
    assert_eq!(split.episode_id, begin.episode_id);
    assert_eq!(split.events, std::slice::from_ref(begin));
    assert_eq!(split.revisions, [1, 1]);
}

#[tokio::test]
async fn a_live_episode_ends_once_on_the_new_owner_of_its_lower_id() {
    let mut c = ContactTrial::configured(true).await;
    c.position(0.).await;
    c.register();
    let inward = |right| [proto::Stroll { right, ..Default::default() }; 6];
    c.inputs(&inward(1.), &inward(-1.)).await;
    for _ in 0..3 {
        c.advance().await;
    }
    let begin = projection(&c.a).events.first().expect("active episode before capture").clone();
    assert_eq!((begin.kind.as_str(), begin.solver.as_str(), begin.tick, begin.substep), ("begin", "A", c.site.tick, 2));
    check_open(&c, &begin);

    let capture = c.site.tick + 1;
    admin(&c, "transfer-walker", &["A", "B", &c.actors[0].to_string(), &c.a.identity, &capture.to_string(), "1"]);
    let stop = [proto::Stroll::default(); 6];
    c.inputs(&stop, &stop).await;
    for _ in 0..2 {
        c.advance().await;
        check_open(&c, &begin);
    }
    let first = capture + 2;
    assert_eq!(admin(&c, "commit-walker", &[&first.to_string(), "1"]), "2");
    c.advance().await;
    let owner: serde_json::Value = serde_json::from_str(&admin(&c, "walker-transfer-status", &[])).unwrap();
    assert_eq!(owner["owner"], "B");
    assert_eq!(owner["confirmed_tick"].as_u64(), Some(first));
    assert_eq!(c.b.actor(&c.a.identity), c.actors[0]);
    assert_eq!(c.b.actor(&c.b.identity), c.actors[1]);
    check_open(&c, &begin);

    c.inputs(&inward(-1.), &inward(1.)).await;
    let mut confirmed = None;
    for offset in 0..3 {
        c.advance().await;
        c.check_feet(c.sequence - 4 + 2 * offset);
        let split = projection(&c.a);
        let control = projection(&c.ra);
        assert_eq!(split, projection(&c.b));
        assert_eq!(split.events.len(), 2, "one begin and one end at {}", c.site.tick);
        assert_eq!(split.events[0], begin, "original receipt survives solver relocation");
        let end = &split.events[1];
        assert_eq!((end.kind.as_str(), end.tick, end.substep), ("end", first + 1, 1));
        assert_eq!(end.solver, "B");
        assert_eq!(end.solver_epoch, 2);
        assert_eq!(end.sample_regions, ["B", "B"]);
        assert_eq!(end.sample_generations, [1, 1]);
        assert_eq!(end.body_epochs, [2, 1]);
        assert!(end.solver_generation > 0);
        assert_eq!(end.episode_id, begin.episode_id);
        assert_ne!(end.event_id, begin.event_id);
        assert_eq!(end.revisions, [2, 2]);
        assert_eq!(split.revisions, control.revisions);
        assert_eq!((control.events[1].tick, control.events[1].substep), (end.tick, end.substep));
        assert_eq!(split.inside, Some(false));
        assert_eq!(confirmed.get_or_insert_with(|| end.clone()), end);
    }
    println!(
        "pair {:?}: {} started on A at {}/2 and closed once on B at {}/1; final revisions [2,2]",
        c.actors,
        begin.episode_id,
        begin.tick,
        first + 1
    );
}
