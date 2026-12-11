// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Repeated ownership changes at the same line, with the traveller's real socket fixed on A.
use std::time::Duration;
use tokio::time::{sleep, timeout};

use super::{Peer, Trial, proto};
use osage_sdk::{components, types};
use std::fs;

fn reverse(command: proto::Stroll) -> proto::Stroll {
    proto::Stroll { forward: -command.forward, right: -command.right, ..command }
}

fn coordinate(peer: &Peer, actor: u64, direction: proto::Stroll) -> f32 {
    let at = peer.world.get::<components::Transform>(actor, types::TRANSFORM).unwrap().translation.unwrap();
    // With zero heading the right axis points to +x and the forward axis to -z.
    at.x * direction.right - at.z * direction.forward
}

async fn crossing_line(site: &mut Trial, a: &mut Peer, reference: &mut Peer, actor: u64) -> (proto::Stroll, f32, u64) {
    let right = proto::Stroll { right: 1., ..Default::default() };
    let forward = proto::Stroll { forward: 1., ..Default::default() };
    let mut applied = 0;
    for direction in [right, reverse(right), forward, reverse(forward)] {
        let origin = coordinate(reference, actor, direction);
        let mut far = origin;
        for command in [direction, reverse(direction)] {
            let steps = [command; 2];
            tokio::join!(a.steps(actor, applied + 1, &steps), reference.steps(actor, applied + 1, &steps));
            site.release();
            tokio::join!(a.at(site.tick), reference.at(site.tick));
            applied += 2;
            assert_eq!(a.pose(actor), reference.pose(actor));
            assert_eq!(a.pose(actor).0.applied, applied);
            if command == direction {
                far = coordinate(reference, actor, direction);
            }
        }
        let home = coordinate(reference, actor, direction);
        if far - origin > 0.04 && (home - origin).abs() < 0.001 {
            return (direction, (home + far) / 2., applied);
        }
    }
    panic!("could not measure a reversible 4 cm crossing from the public Paris spawn");
}

#[tokio::test]
async fn alternating_walker_crossings_preserve_one_home_session_and_match_every_tick() {
    let count = std::env::var("OSAGE_WALKER_TRANSFERS").map(|value| value.parse::<u64>().unwrap()).unwrap_or(4);
    crossings(count, false).await;
}

#[tokio::test]
async fn independent_peer_becomes_owner_again_and_retires_only_the_departed_traveller() {
    crossings(3, true).await;
}

#[tokio::test]
async fn independent_mirror_publishes_the_home_walkers_exact_pose_on_a_live_clock() {
    crossings(2, true).await;
}

async fn crossings(count: u64, independent: bool) {
    assert!(count >= 2, "the short trial includes a complete A-B-A round trip");
    let mut site = Trial::new();
    let ((_source, mut a), (_single_region, mut reference)) =
        tokio::join!(site.start(Some("A"), "traveller"), site.start(None, "traveller"));
    site.release();
    tokio::join!(a.at(site.tick), reference.at(site.tick));
    let who = a.identity.clone();
    let actor = a.actor(&who);
    assert_eq!(reference.actor(&who), actor);
    a.check_manifest(&site.manifest);
    let (direction, line, mut applied) = crossing_line(&mut site, &mut a, &mut reference, actor).await;
    let (_destination, mut b, _) = site
        .start_with(Some("B"), "resident", |command| {
            if independent {
                command.arg("--visit-walker-independent-peer");
            }
        })
        .await;
    let local_session = a.session.welcome().session_id;
    assert_eq!(local_session, b.session.welcome().session_id);
    let mut resident = None;
    let stop = proto::Stroll::default();
    let first_capture = site.tick + 1;
    let actor_id = actor.to_string();
    let mut closest = f32::INFINITY;

    for epoch in 1..=count {
        let outbound = epoch % 2 == 1;
        let (from, to, movement, sign) =
            if outbound { ("A", "B", direction, 1.) } else { ("B", "A", reverse(direction), -1.) };
        let capture = site.tick + 1;
        let capture_text = capture.to_string();
        let epoch_text = epoch.to_string();
        let request = [from, to, &actor_id, &who, &capture_text, &epoch_text];
        site.run("transfer-walker", if epoch == 1 { &request[..5] } else { &request });

        // Replay the original A→B request and decision amid the inverse leg and again after returning home.
        if epoch == 2 || epoch == 3 || epoch == count {
            let previous = fs::read(&site.record).unwrap();
            let original = first_capture.to_string();
            let old_first = (first_capture + 2).to_string();
            site.run("transfer-walker", &["A", "B", &actor_id, &who, &original, "1"]);
            assert_eq!(site.run("commit-walker", &[&old_first, "1"]), "2");
            assert!(!site.admin("transfer-walker", &[from, to, &actor_id, &who, &capture_text, "1"]).status.success());
            assert!(!site.admin("commit-walker", &[&old_first, &epoch_text]).status.success());
            assert_eq!(fs::read(&site.record).unwrap(), previous, "historical retry changed the live handoff");
        }

        // Four stationary substeps on the source; the fifth command, that starts to cross, is already in its FIFO.
        if independent && epoch == 3 {
            // B's resident has the same numeric session as the traveller on A.
            // Its ingress must never seed the imported actor's numbered stream.
            b.steps(actor, applied + 1, &[reverse(movement); 5]).await;
        }
        let prefix = [stop, stop, stop, stop, movement];
        tokio::join!(a.steps(actor, applied + 1, &prefix), reference.steps(actor, applied + 1, &prefix));
        if let Some(id) = resident {
            let commands = [stop; 6];
            b.steps(id, 6 * (epoch - 2) + 1, &commands).await;
        }
        for offset in [0, 1, 2] {
            if offset == 2 {
                let first = (capture + 2).to_string();
                let decision = [first.as_str(), epoch_text.as_str()];
                let result = site.run("commit-walker", if epoch == 1 { &decision[..1] } else { &decision });
                assert_eq!(result, (epoch + 1).to_string());

                // Attempt to replace pending input 5. Only input 6 is new. Repeat the exact envelope on the home socket.
                let overlap = [reverse(movement), movement];
                let last = [movement];
                a.queue_steps(actor, applied + 5, &overlap).await;
                tokio::join!(a.steps(actor, applied + 5, &overlap), reference.steps(actor, applied + 6, &last));
            }
            site.release();
            tokio::join!(a.at(site.tick), b.at(site.tick), reference.at(site.tick));
            let other = b.actor(&b.identity);
            assert_ne!(other, actor);
            assert_eq!(*resident.get_or_insert(other), other);
            let control = reference.pose(actor);
            assert_eq!(control.0.applied, applied + 2 * (offset + 1));
            assert_eq!(a.actor(&who), actor);
            if !independent || b.world.entities().any(|id| id == actor) {
                assert_eq!(b.actor(&who), actor);
                assert_eq!(b.pose(actor), control, "destination at epoch {epoch}, tick {}", site.tick);
            }
            assert_eq!(a.pose(actor), control, "home at epoch {epoch}, tick {}", site.tick);
            if epoch > 1 {
                assert_eq!(b.pose(other).0.applied, 6 * (epoch - 2) + 2 * (offset + 1), "resident input");
            }
            let distance = (coordinate(&reference, actor, direction) - line) * sign;
            let side = if offset == 2 { distance } else { -distance };
            closest = closest.min(side);
            assert!(side > 0.01, "wrong side of crossing at epoch {epoch}, tick {}: {distance} m", site.tick);
        }
        applied += 6;
        if independent {
            timeout(Duration::from_secs(3), async {
                while site.status()["regions"]["B"] != site.tick {
                    sleep(Duration::from_millis(2)).await;
                }
            })
            .await
            .expect("walker worker caught up to the final released tick");
        }
        let status = site.status();
        assert_eq!(status["epoch"].as_u64(), Some(epoch + 1), "{status}");
        assert_eq!(status["confirmed_tick"].as_u64(), Some(site.tick), "{status}");
        if epoch >= 2 {
            assert_eq!(status["home"], "A", "{status}");
            assert_eq!(status["owner"], to, "{status}");
            assert_eq!(status["source_epoch"].as_u64(), Some(epoch), "{status}");
        }
        if epoch % 100 == 0 {
            println!("completed {epoch}/{count} crossings, tick {}, input {applied}", site.tick);
        }
    }
    // Query executed ownership after the run, once early, halfway through and at the final cut.
    let snapshot = fs::read(&site.record).unwrap();
    for source_epoch in [1, count.div_ceil(2), count] {
        let capture = first_capture + 3 * (source_epoch - 1);
        let (source, target) = if source_epoch % 2 == 1 { ("A", "B") } else { ("B", "A") };
        for (tick, owner, epoch) in [(capture + 1, source, source_epoch), (capture + 2, target, source_epoch + 1)] {
            let result: serde_json::Value =
                serde_json::from_str(&site.run("walker-owner-at", &[&actor_id, &tick.to_string()])).unwrap();
            assert_eq!(result, serde_json::json!({"actor": actor, "tick": tick, "owner": owner, "epoch": epoch}));
        }
    }
    assert_eq!(fs::read(&site.record).unwrap(), snapshot);
    println!(
        "{count} physical crossings and ownership decisions, {} ticks compared, actor {actor}, original session {local_session}, resident {}, final tick {}, last input {applied}, minimum signed side margin {closest:.6} m",
        count * 3,
        resident.unwrap(),
        site.tick
    );
    if independent {
        assert_eq!(site.status()["owner"], if count.is_multiple_of(2) { "A" } else { "B" });
        let first = site.tick + 1;
        let last = first + 59;
        let movement = [direction; 6];
        tokio::join!(a.steps(actor, applied + 1, &movement), reference.steps(actor, applied + 1, &movement));

        // One ordinary delayed publication must retain the live entity and must never
        // replace its real acknowledgement with the previous pose under the new tick.
        let lock = fs::File::open(site.record.with_extension("json.transaction.lock")).unwrap();
        lock.lock().unwrap();
        let mut injected_delay = Some(lock);
        let period = Duration::from_nanos(1_000_000_000 / 30);
        let window = std::time::Instant::now();
        let mut delay = Duration::ZERO;
        for tick in first..=last {
            // Keep one release in flight. Bursting the clock through future ticks while
            // observers still wait for T exercises overload rather than a healthy mirror.
            let next_release = tokio::time::Instant::now() + period;
            site.release();
            let released = std::time::Instant::now();
            let hold = async {
                if let Some(lock) = injected_delay.take() {
                    sleep(Duration::from_millis(35)).await;
                    drop(lock);
                    delay = released.elapsed();
                }
            };
            tokio::join!(hold, a.at(tick), b.at(tick), reference.at(tick));
            assert!(b.world.entities().any(|id| id == actor), "missing mirror {actor} at live tick {tick}");
            assert_eq!(b.actor(&who), actor);
            assert_eq!(b.pose(actor), reference.pose(actor), "confirmed peer pose at tick {tick}");
            assert_eq!(a.pose(actor), reference.pose(actor), "home pose at tick {tick}");
            if tick < last {
                tokio::time::sleep_until(next_release).await;
            }
        }
        println!(
            "common clock {first}..={last}: all 60 exact poses, elapsed {:?}, first release to unlock {delay:?}",
            window.elapsed()
        );
        assert_eq!(a.pose(actor).0.applied, applied + 6);
        #[cfg(target_os = "linux")]
        if count.is_multiple_of(2) {
            mirror_waits_for_a_real_confirmation(&mut site, _source.0.id(), &mut a, &mut b, &mut reference, actor)
                .await;
        }
        drop(a);
        let local = resident.unwrap();
        let before = b.pose(local).0.applied;
        b.steps(local, before + 1, &[direction; 4]).await;
        for offset in [2, 4] {
            site.release();
            b.at(site.tick).await;
            assert_eq!(b.pose(local).0.applied, before + offset);
        }
        assert!(site.status()["ended_tick"].is_u64(), "home socket departure must end the imported actor");
        assert!(!b.world.entities().any(|id| id == actor));
        assert_eq!(b.actor(&b.identity), local);
    }
}

/// A live mirror waiting on its home has no simulation start to persist. Inspect the
/// durable file while home cannot take a step, then compare every resumed input/pose.
#[cfg(target_os = "linux")]
async fn mirror_waits_for_a_real_confirmation(
    site: &mut Trial,
    pid: u32,
    a: &mut Peer,
    b: &mut Peer,
    control: &mut Peer,
    actor: u64,
) {
    use std::process::Command;
    let flat = site.tick;
    timeout(Duration::from_secs(5), async {
        while site.status()["regions"]["B"] != flat {
            sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .unwrap();
    let resident = b.actor(&b.identity);
    let resident_before = b.pose(resident).0.applied;
    let before = a.pose(actor).0.applied;
    let inputs = [proto::Stroll { right: 1., ..Default::default() }; 12];
    tokio::join!(
        a.steps(actor, before + 1, &inputs),
        control.steps(actor, before + 1, &inputs),
        b.steps(resident, resident_before + 1, &inputs)
    );
    assert!(Command::new("kill").args(["-STOP", &pid.to_string()]).status().unwrap().success());
    timeout(Duration::from_secs(3), async {
        loop {
            if fs::read_to_string(format!("/proc/{pid}/status"))
                .unwrap()
                .lines()
                .any(|l| l.starts_with("State:") && l.split_whitespace().nth(1) == Some("T"))
            {
                break;
            }
            sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .unwrap();
    let original = fs::read(&site.record).unwrap();
    site.release_through(flat + 6);
    let mut trajectory = Vec::new();
    for t in flat + 1..=flat + 6 {
        tokio::join!(b.at(t), control.at(t));
        assert!(!b.world.entities().any(|id| id == actor), "peer exposed an unconfirmed walker");
        assert_eq!(b.pose(resident).0.applied, resident_before + 2 * (t - flat));
        trajectory.push(control.pose(actor));
    }
    assert_eq!(
        fs::read(&site.record).unwrap(),
        original,
        "a mirror waiting for home must not persist a speculative start"
    );
    // The peer is waiting for the first image on the previous leg. Both actual
    // walker cursors still precede that tick, so a new request can legally win now.
    let capture = flat + 1;
    let first_target = flat + 3;
    site.run("transfer-walker", &["A", "B", &actor.to_string(), &a.identity, &capture.to_string(), "3"]);
    assert!(!site.admin("commit-walker", &[&first_target.to_string(), "3"]).status.success());
    assert!(Command::new("kill").args(["-CONT", &pid.to_string()]).status().unwrap().success());
    timeout(Duration::from_secs(8), async {
        loop {
            let status = site.status();
            if status["ack_tick"] == flat + 2
                && status["regions"]["A"] == flat + 2
                && status["regions"]["B"] == flat + 2
                && status["target_ready"] == true
            {
                break;
            }
            sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .expect("peer acknowledged the newly requested boundary at its exact tick");
    assert!(!site.admin("commit-walker", &[&(first_target + 1).to_string(), "3"]).status.success());
    assert_eq!(site.run("commit-walker", &[&first_target.to_string(), "3"]), "4");
    for (offset, want) in trajectory.iter().enumerate() {
        a.at(flat + offset as u64 + 1).await;
        assert_eq!(&a.pose(actor), want);
    }
    timeout(Duration::from_secs(5), async {
        while site.status()["regions"]["B"] != flat + 6 {
            sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .unwrap();
    site.release();
    tokio::join!(a.at(site.tick), b.at(site.tick), control.at(site.tick));
    assert_eq!(b.pose(actor), control.pose(actor));
}
