// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Measure SDK dispatch on a continuous clock and on paced linked and reference clocks.
use super::{Peer, Region, Role, Trial, View, course, decoded, position, proto, reply, send_attempt, visit};
use osage_sdk::v0::ActionStatus;
use osage_server::world::bevy::math::Vec3;
use osage_world_paris::walk::EYES;
use serde_json::{Value, json};
use std::{
    fs,
    net::TcpListener,
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::time::timeout;

fn now() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros()
}

async fn ready(peer: &mut Peer, other: &str) {
    timeout(Duration::from_secs(8), async {
        while peer.world.controlled_by(other).is_none() || peer.world.controlled_by(&peer.identity).is_none() {
            let packet = peer.session.next_message().await.unwrap().unwrap();
            peer.world.apply(&packet);
        }
    })
    .await
    .expect("both avatars on this SDK connection");
}

fn capture(peer: &Peer, actor: u64, other: u64) -> View {
    let origin = position(peer, actor) + Vec3::Y * EYES;
    let delta = position(peer, other) + Vec3::Y * EYES - origin;
    assert!(delta.length() > 0.5);
    View { tick: peer.world.tick(), origin, direction: delta.normalize(), blocked: false }
}

async fn request(peer: &mut Peer, actor: u64, view: View, sequence: u64, id: u64) -> Value {
    let receipt = dispatch(peer, actor, view, sequence, id).await;
    finish(peer, id, receipt).await
}

async fn dispatch(peer: &mut Peer, actor: u64, view: View, sequence: u64, id: u64) -> Value {
    let trigger_tick = peer.world.tick();
    let trigger = now();
    send_attempt(peer, actor, &view, sequence, id).await;
    let sent = now();
    json!({"request":id,"sequence":sequence,"actor":actor,"session":peer.session.welcome().session_id,
        "principal":peer.identity,"view_tick":view.tick,"trigger_tick":trigger_tick,
        "trigger_us":trigger,"sent_us":sent})
}

async fn finish(peer: &mut Peer, id: u64, mut receipt: Value) -> Value {
    let response = reply(peer, id).await;
    let received = now();
    match response.status() {
        ActionStatus::Ok => assert_eq!(decoded(&response).decision(), proto::tag_result::Decision::Tagged),
        ActionStatus::Rejected => assert_eq!(response.reason, "view tick expired"),
        other => panic!("unexpected sporting decision {other:?}"),
    }
    receipt["received_us"] = json!(received);
    receipt["result"] = json!(response.result);
    receipt["reason"] = json!(response.reason);
    receipt
}

#[tokio::test]
#[ignore = "free-running timing measurement, needs a fresh OSAGE_TAG_TIMING_DIR"]
async fn independent_players_at_the_history_boundary() {
    run(false).await;
}

#[tokio::test]
#[ignore = "free-running dispatch sweep, needs a fresh OSAGE_TAG_TIMING_DIR"]
async fn dispatch_across_the_next_capture() {
    run(true).await;
}

async fn run(sweep: bool) {
    let out = PathBuf::from(std::env::var_os("OSAGE_TAG_TIMING_DIR").unwrap());
    assert!(fs::read_dir(&out).unwrap().next().is_none(), "fresh trace directory required");
    let site = Trial::with_fixture(|root| super::super::super::fixture_with_grid(root, 224, 20));
    let axis = course(&site);
    let addr = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let mut process = Region(
        visit(&site.manifest)
            .args(["--visit-fixed-walk", "--trust-dev-issuer", "--visit-tag-store"])
            .arg(out.join("score.json"))
            .arg("--visit-tag-course")
            .arg(site.record.with_file_name("course.json"))
            .args(["--listen", &addr.to_string()])
            .env("RUST_LOG", "info,osage_action_timing=trace,osage_tag_timing=trace,osage_input_cutoff=trace")
            .stdout(fs::File::create_new(out.join("region.log")).unwrap())
            .spawn()
            .unwrap(),
    );
    let mut a = Peer::connect(&mut process, addr, Role::Player, "left").await;
    let mut b = Peer::connect(&mut process, addr, Role::Player, "right").await;
    let (left, right) = (a.identity.clone(), b.identity.clone());
    assert_ne!(left, right);
    tokio::join!(ready(&mut a, &right), ready(&mut b, &left));
    let (one, two) = (a.actor(&left), b.actor(&right));
    assert_eq!((one, two), (b.actor(&left), a.actor(&right)));
    let away = [proto::Stroll { forward: -axis.y, right: axis.x, run: true, ..Default::default() }; 12];
    b.queue_steps(two, 1, &away).await;
    let warmup = a.world.tick().max(b.world.tick()) + 12;
    tokio::join!(a.at(warmup), b.at(warmup));
    let mut observations = Vec::new();
    let mut seq = [0, 0];
    let schedule = if sweep {
        // Reverse the phase order for the four-tick control to balance journal growth.
        [0, 4, 6, 8, 16, 20, 28, 30, 32, 36].into_iter().flat_map(|ms| [(5, ms), (4, 36 - ms)]).collect::<Vec<_>>()
    } else {
        [4, 5, 6, 7, 6, 5].into_iter().map(|delay| (delay, 0)).collect()
    };
    for (delay, offset_ms) in schedule {
        for active in [1, 3, 3, 2] {
            let tick = a.world.tick().max(b.world.tick()) + 3;
            tokio::join!(a.at(tick), b.at(tick));
            assert_eq!(b.pose(two).0.applied, 12);
            let va = capture(&a, one, two);
            let vb = capture(&b, two, one);
            assert_eq!(va.direction, -vb.direction);
            tokio::join!(a.at(tick + delay), b.at(tick + delay));
            let ready_us = now();
            if offset_ms > 0 {
                tokio::time::sleep(Duration::from_millis(offset_ms)).await;
            }
            let first = observations.len();
            let id = 700 + first as u64;
            if active & 1 != 0 {
                seq[0] += 1;
            }
            if active & 2 != 0 {
                seq[1] += 1;
            }
            match active {
                1 => observations.push(request(&mut a, one, va, seq[0], id).await),
                2 => observations.push(request(&mut b, two, vb, seq[1], id).await),
                _ => {
                    let (l, r) =
                        tokio::join!(request(&mut a, one, va, seq[0], id), request(&mut b, two, vb, seq[1], id + 1));
                    observations.extend([l, r]);
                }
            }
            if sweep {
                for receipt in &mut observations[first..] {
                    receipt["ready_us"] = json!(ready_us);
                    receipt["offset_ms"] = json!(offset_ms);
                }
            }
        }
    }
    fs::write(
        out.join("sdk.json"),
        serde_json::to_vec_pretty(&json!({"live":observations,"dispatch_sweep":sweep})).unwrap(),
    )
    .unwrap();
}

#[tokio::test]
#[ignore = "paced linked timing comparison, needs a fresh OSAGE_TAG_TIMING_DIR"]
async fn linked_and_single_on_the_same_clock() {
    paced(false, None, false).await;
}

#[tokio::test]
#[ignore = "crossed gateway timing comparison, needs a fresh OSAGE_TAG_TIMING_DIR"]
async fn both_receivers_in_both_dispatch_orders() {
    paced(true, None, false).await;
}

#[cfg(feature = "tag-admission-trial")]
#[tokio::test]
#[ignore = "paired minimum wait, needs a fresh OSAGE_TAG_TIMING_DIR"]
async fn minimum_wait_on_three_paced_regions() {
    paced(true, Some(32), false).await;
}

#[cfg(feature = "tag-admission-trial")]
#[tokio::test]
#[ignore = "later dispatches with a paired minimum wait, needs a fresh OSAGE_TAG_TIMING_DIR"]
async fn minimum_wait_near_the_delayed_cutoff() {
    paced(true, Some(37), false).await;
}

#[cfg(feature = "tag-admission-trial")]
#[tokio::test]
#[ignore = "independent admission phases, needs a fresh OSAGE_TAG_TIMING_DIR"]
async fn fine_offsets_at_independent_regional_phases() {
    paced(true, None, true).await;
}

async fn paced(crossed: bool, offset_base: Option<u64>, phase: bool) {
    let compare_wait = offset_base.is_some() || phase;
    use tokio::time::{Instant, sleep_until};

    let out = PathBuf::from(std::env::var_os("OSAGE_TAG_TIMING_DIR").unwrap());
    assert!(fs::read_dir(&out).unwrap().next().is_none());
    if phase {
        for region in ["A", "B", "R"] {
            fs::create_dir(out.join(region)).unwrap();
        }
    }
    let (mut t, mut view) = super::timing_view().await;
    let mut rounds = Vec::new();
    let period = Duration::from_nanos(33_333_333);
    let offsets = [0, 20, 26, 28, 30, 31, 32, 33, 34, 36];
    let schedule = if crossed {
        let base = if phase { 0 } else { offset_base.unwrap_or(32) };
        let block = (base..base + 5).flat_map(|ms| [(ms, 0, false), (ms, 1, true), (ms, 1, false), (ms, 0, true)]);
        block.clone().chain(block.rev()).collect::<Vec<_>>()
    } else {
        offsets.into_iter().chain(offsets.into_iter().rev()).map(|ms| (ms, 0, false)).collect()
    };
    let mut sequences = [0, 0];
    let schedule = schedule.into_iter().enumerate().flat_map(|(i, entry)| {
        // Balance the order at each offset and receiver across the mirrored schedule.
        let waits = if i % 2 == 0 { [0, 7000] } else { [7000, 0] };
        waits.into_iter().take(if compare_wait { 2 } else { 1 }).map(move |wait| (entry, wait))
    });
    for ((offset_ms, player, reference_first), hold_us) in schedule {
        // Mirroring swaps the advanced receiver and which arm runs first.
        let receiver = if player == 0 { "A" } else { "B" };
        let lead = if rounds.len() / 2 % 4 < 2 { receiver } else { "R" };
        let advanced = if hold_us == 0 { Some(lead) } else { None };
        let offset_us = 6000 + 250 * offset_ms;
        assert!(!view.blocked);
        if player == 1 {
            let from = super::display::position_at(&t.b, t.actors[1], view.tick) + Vec3::Y * EYES;
            let to = super::display::position_at(&t.b, t.actors[0], view.tick) + Vec3::Y * EYES;
            assert_eq!(to, view.origin);
            assert_eq!(from, position(&t.rb, t.reference_actors[1]) + Vec3::Y * EYES);
            view.origin = from;
            view.direction = (to - from).normalize();
        }
        sequences[player] += 1;
        let seq = sequences[player];
        let id = 901 + rounds.len() as u64;
        let start = Instant::now();
        for step in 1..=5 {
            sleep_until(start + period * step).await;
            t.advance(1).await;
        }
        let (peer, control) = if player == 0 { (&mut t.a, &mut t.ra) } else { (&mut t.b, &mut t.rb) };
        let ready = now();
        let base = Instant::now();
        let (notify, release) = tokio::sync::oneshot::channel();
        let mut notify = Some(notify);
        // Keep releasing ticks while both requests are in flight. No ingress barrier.
        let (releases, (linked, single)) = tokio::join!(
            async {
                let mut releases = Vec::new();
                for step in 1..=3 {
                    sleep_until(base + period * step).await;
                    let before = now();
                    if phase {
                        let stamp = format!("release-{}", t.site.tick + 1);
                        for region in ["A", "B", "R"] {
                            let delay = if advanced == Some(region) { 6000 } else { 7000 };
                            fs::write(out.join(region).join(&stamp), (before + delay).to_string()).unwrap();
                        }
                        if let Some(tx) = notify.take() {
                            tx.send(before).unwrap();
                        }
                    } else if compare_wait {
                        let stamp = out.join(format!("release-{}", t.site.tick + 1));
                        fs::write(stamp, (before + hold_us).to_string()).unwrap();
                    }
                    t.site.release();
                    releases.push([before, now()]);
                }
                releases
            },
            async {
                if phase {
                    let target = release.await.unwrap() + u128::from(offset_us);
                    // Tokio timers quantise the quarter-millisecond sweep.
                    tokio::task::spawn_blocking(move || {
                        std::thread::sleep(Duration::from_micros(target.saturating_sub(now()) as u64));
                    })
                    .await
                    .unwrap();
                } else {
                    sleep_until(base + Duration::from_millis(offset_ms)).await;
                }
                let actor = t.actors[player];
                let reference = t.reference_actors[player];
                if !crossed {
                    return tokio::join!(
                        request(peer, actor, view, seq, id),
                        request(control, reference, view, seq, id)
                    );
                }
                // Order SDK sends only. Neither socket waits for a gateway acknowledgement.
                let (a, r);
                if reference_first {
                    r = dispatch(control, reference, view, seq, id).await;
                    a = dispatch(peer, actor, view, seq, id).await;
                } else {
                    a = dispatch(peer, actor, view, seq, id).await;
                    r = dispatch(control, reference, view, seq, id).await;
                }
                tokio::join!(finish(peer, id, a), finish(control, id, r))
            }
        );
        rounds.push(json!({"offset_ms":offset_ms,"ready_us":ready,"releases":releases,
            "reference_first":reference_first, (if player==0 {"A"} else {"B"}):linked,"R":single}));
        if phase {
            let trial = rounds.last_mut().unwrap().as_object_mut().unwrap();
            trial.remove("offset_ms");
            trial.insert("release_offset_us".into(), json!(offset_us));
            trial.insert("advanced".into(), json!(advanced));
        } else if compare_wait {
            rounds.last_mut().unwrap()["hold_us"] = json!(hold_us);
        }
        t.observe().await;
        let first = t.site.tick;
        loop {
            let tick = t.site.tick;
            let (a, b) =
                tokio::join!(super::display::capture_at(&mut t.a, tick), super::display::capture_at(&mut t.b, tick));
            if a && b {
                view = t.view();
                break;
            }
            assert!(tick - first < 6, "missing common display after dispatch");
            t.advance(1).await;
        }
    }
    for file in ["score.json", "reference-score.json"] {
        fs::copy(t.site.record.with_file_name(file), out.join(file)).unwrap();
    }
    let sdk = json!({"phase":phase,"linked":rounds,"crossed":crossed,"compare_wait":compare_wait,"offset_base":offset_base,"actors":t.actors,"reference_actors":t.reference_actors,"target_a":t.actors[1],"target_r":t.reference_actors[1]});
    fs::write(out.join("sdk.json"), serde_json::to_vec_pretty(&sdk).unwrap()).unwrap();
}
