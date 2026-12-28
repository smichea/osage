// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Live Q14 receipt. Run inside the isolated S5 namespace described in the Paris native card.
use osage_sdk::{
    Transport, World, components, connect, connect_websocket, hello, intent, types as core,
    v0::{Role, Tier, server_message::Message},
};
use osage_server::{
    Config, WebTransportConfig,
    world::bevy::math::{Vec2, Vec3},
};
use osage_world_paris::{
    FixedParisWalk, ParisWorld, TICK_HZ, Walkers, proto, types,
    walk::{Stride, Walk},
    walk_steps::Prediction,
};
use std::{
    net::TcpListener,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

fn micros() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as u64
}

fn grid(wall: bool) -> Walk {
    let mut heights = vec![0.; 160 * 16];
    if wall {
        for row in 0..16 {
            heights[row * 160 + 48] = f32::NAN;
        }
    }
    Walk::new(0.25, 160, 16, Vec2::ZERO, heights, Vec3::new(1.5, 0., 2.))
}

#[tokio::test]
#[ignore = "runs a production gateway and a walk with a two-second network outage; select WS or WT in a disposable S5 network namespace"]
async fn walk_through_gateway() {
    let mode = std::env::var("OSAGE_WALK_TRANSPORT").unwrap();
    let ws = mode == "ws";
    assert!(ws || mode == "wt");
    let full = Arc::new(grid(true));
    let partial = grid(false);
    let module = ParisWorld {
        walk: full.clone(),
        walkers: Walkers::default(),
        door: None,
        light_port: 0,
        horizon: 1.,
        manifest_sha256: None,
    };
    let listener = TcpListener::bind("127.0.0.1:7878").unwrap();
    let mut config = Config { tick_hz: TICK_HZ, ..Default::default() };
    config.webtransport = Some(WebTransportConfig { address: "127.0.0.1:7879".parse().unwrap(), certificate: None });
    let fixed = std::env::var_os("OSAGE_TEST_FIXED_WALK").is_some();
    std::thread::spawn(move || {
        if fixed {
            osage_server::serve(listener, config, FixedParisWalk(module))
        } else {
            osage_server::serve(listener, config, module)
        }
        .unwrap();
    });
    let greeting = hello("paris-walk-oracle", "1", Role::Player, Tier::T0Headless);
    let url = "ws://127.0.0.1:7878";
    let session = if ws { connect_websocket(url, greeting).await } else { connect(url, greeting).await }.unwrap();
    assert_eq!(session.transport(), if ws { Transport::WebSocket } else { Transport::WebTransport });
    let (welcome, mut sender, mut reader) = session.split();
    let who = &welcome.identity.as_ref().unwrap().per_world_id;
    let mut replica = World::new(&welcome);
    let (mine, mut feet) = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let m = reader.next_message().await.unwrap().unwrap();
            replica.apply(&m);
            if let Some(mine) = replica.controlled_by(who) {
                let p = replica.get::<components::Transform>(mine, core::TRANSFORM).unwrap().translation.unwrap();
                break (mine, Vec3::new(p.x, p.y, p.z));
            }
        }
    })
    .await
    .unwrap();
    let type_id = replica.types().id(types::WALK_STEPS).unwrap();
    let mut prediction = Prediction::default();
    let start = Instant::now();
    let mut frame = tokio::time::interval(Duration::from_secs_f64(1. / 60.));
    frame.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut previous_frame = Instant::now();
    let mut frames = vec![(micros(), feet)];
    let mut estimates = std::collections::BTreeMap::from([(0, feet)]);
    let mut samples = Vec::new();
    let mut same_input = Vec::new();
    let mut last = (0, feet);
    let mut collision = None;
    let mut worst: f32 = 0.;
    let mut settled_at = None;
    let cut_marker = std::env::var_os("OSAGE_WALK_CUT").expect("run check-walk-s5.py");
    let mut before_cut = None;
    let mut peak_pending = 0;
    let mut recovered_at: Option<Instant> = None;
    let mut recovery_us = None;
    let mut post_recovery = vec![];
    let mut post_same_input = vec![];
    let mut last_visible = feet;
    let mut still_since = None;
    let mut longest_pause = Duration::ZERO;
    let mut saturated = None;
    let mut fully_acked = None;
    let mut last_cut_sequence = 0;
    while start.elapsed() < Duration::from_secs(25) {
        let local = if collision.is_some_and(|t: Instant| t.elapsed() >= Duration::from_millis(500)) {
            &*full
        } else {
            &partial
        };
        tokio::select! {
            _ = frame.tick() => {
                let now = Instant::now();
                let previous_sample = previous_frame;
                let seconds = (now - previous_frame).as_secs_f32();
                previous_frame = now;
                let second = start.elapsed().as_secs();
                if second >= 13 && before_cut.is_none() {
                    before_cut = Some(last);
                    last_cut_sequence = prediction.last_predicted();
                    std::fs::write(&cut_marker, []).unwrap();
                }
                let right = if second < 10 { 1. }
                    else if before_cut.is_some() && recovered_at.is_none_or(|t| fixed && now - t < Duration::from_secs(2)) { -1. } else { 0. };
                let stride = Stride {right, ..Default::default()};
                if prediction.advance(local, &mut feet, stride, seconds) {
                    let (last_sent, packet) = prediction.packet().unwrap();
                    estimates.insert(prediction.last_predicted(), feet);
                    sender.send(intent(last_sent, mine, type_id, &packet)).await.unwrap();
                }
                frames.push((micros(), feet));
                if before_cut.is_some() {
                    let outstanding = prediction.last_predicted() - last.0;
                    peak_pending = peak_pending.max(outstanding);
                    if outstanding == 48 { saturated.get_or_insert(prediction.last_predicted()); }
                    if saturated.is_some_and(|issued| last.0 >= issued) { fully_acked.get_or_insert(now); }
                    let visible = feet + prediction.visual_offset;
                    if recovered_at.is_none() && visible.distance(last_visible) < 0.0001 {
                        let begin = still_since.get_or_insert(previous_sample);
                        longest_pause = longest_pause.max(now.duration_since(*begin));
                    } else { still_since = None; }
                    last_visible = visible;
                    if let Some((_, wall)) = before_cut && last.0 > last_cut_sequence
                        && wall.distance(last.1) >= 2. && outstanding <= 12 {
                        if recovered_at.is_none() { recovery_us = Some(micros()); }
                        recovered_at.get_or_insert(now);
                    }
                    if recovered_at.is_some_and(|t| now.duration_since(t) > Duration::from_secs(if fixed { 3 } else { 1 })) { break; }
                } else if collision.is_some() {
                    if last.1.distance(feet + prediction.visual_offset) > 0.01 {
                        settled_at = None;
                    } else {
                        settled_at.get_or_insert(now);
                    }
                }
            },
            msg = reader.next_message() => {
                let msg = msg.unwrap().unwrap();
                let Some(Message::State(state)) = &msg.message else { replica.apply(&msg); continue; };
                replica.apply(&msg);
                let Some(p) = replica.get::<proto::WalkPose>(mine, types::WALK_POSE) else { continue; };
                if p.applied <= last.0 { continue; }
                let server = Vec3::new(p.x,p.y,p.z);
                if server.x > 11.5 && server == last.1 && collision.is_none() { collision = Some(Instant::now()); }
                let at = frames.partition_point(|(t, _)| *t <= state.server_time_us).saturating_sub(1);
                if (1..6).contains(&start.elapsed().as_secs()) {
                    samples.push(frames[at].1.distance(server));
                    if let Some(local_feet) = estimates.get(&p.applied) {
                        same_input.push(local_feet.distance(server));
                    }
                }
                if recovery_us.is_some_and(|t| (t..t+2_000_000).contains(&state.server_time_us)) {
                    post_recovery.push(frames[at].1.distance(server));
                    if let Some(estimate) = estimates.get(&p.applied) { post_same_input.push(estimate.distance(server)); }
                }
                let before = feet;
                prediction.reconcile(local, &mut feet, &p);
                if collision.is_some() && before_cut.is_none() { worst = worst.max(before.distance(feet)); }
                last = (p.applied, server);
            }
        }
    }
    samples.sort_by(f32::total_cmp);
    same_input.sort_by(f32::total_cmp);
    assert!(samples.len() > 60);
    assert!(same_input.len() > 60);
    let p95 = |v: &[f32]| v[(v.len() * 95).div_ceil(100) - 1];
    let settled_at = settled_at.expect("the visual converges to within 1 cm");
    assert!(settled_at.elapsed() >= Duration::from_millis(200));
    let (applied_before, wall) = before_cut.unwrap();
    let resumed_metres = wall.distance(last.1);

    assert_eq!(peak_pending, 48, "outage must exercise the bounded input history");
    let recovered_ms =
        recovered_at.expect("regain a 200 ms input window and walk two metres").duration_since(start).as_millis()
            - 13000;
    let settle = settled_at.duration_since(collision.unwrap()).as_millis();
    println!(
        "transport={mode} samples={} simultaneous_p95_m={:.5} same_input_p95_m={:.5} collision_max_correction_m={worst:.5} visual_settled_within_1cm_after_ms={} outage_peak_pending={peak_pending} recovered_after_cut_start_ms={recovered_ms} resumed_m={resumed_metres:.5} final_gap_m={:.5}",
        samples.len(),
        p95(&samples),
        p95(&same_input),
        settle,
        feet.distance(last.1)
    );
    assert!(
        last.0 > applied_before && resumed_metres >= 2.,
        "walk failed to resume, before={applied_before}, last={}",
        last.0
    );
    assert!(p95(&same_input) < 0.001 && worst > 0.001 && feet.distance(last.1) < 0.001);
    if fixed {
        post_recovery.sort_by(f32::total_cmp);
        post_same_input.sort_by(f32::total_cmp);
        assert!(post_recovery.len() >= 30 && post_same_input.len() >= 30);
        let saturation_acked_ms =
            fully_acked.expect("acknowledge the full history").duration_since(start).as_millis() - 13_000;
        println!(
            "fixed_walk=true saturation_acked_after_cut_start_ms={saturation_acked_ms} longest_visible_pause_ms={} post_recovery_samples={} post_walk_simultaneous_p95_m={:.5} post_walk_same_input_p95_m={:.5}",
            longest_pause.as_millis(),
            post_recovery.len(),
            p95(&post_recovery),
            p95(&post_same_input)
        );
        assert!(p95(&post_same_input) < 0.001);
        assert!(p95(&post_recovery) < 0.1, "post-recovery walk exceeds the Q14 capsule error gate");
    }
    assert!(p95(&samples) < 0.1, "ordinary walk exceeds the Q14 capsule error gate");
}
