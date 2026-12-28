// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use osage_sdk::{components, intent, types as core};

fn sample(p: &proto::WalkPose) -> Value {
    json!({"applied":p.applied, "x":p.x, "y":p.y, "z":p.z})
}

struct Player {
    socket: Session,
    world: World,
    actor: u64,
    pose: proto::WalkPose,
}

impl Player {
    async fn enter(process: &mut Region, url: &str, name: &str) -> Self {
        let mut socket = join(process, url, name, Role::Player).await;
        let identity = socket.welcome().identity.as_ref().unwrap().per_world_id.clone();
        let mut world = World::new(socket.welcome());
        let (actor, pos) = timeout(Duration::from_secs(6), async {
            loop {
                world.apply(&socket.next_message().await.unwrap().unwrap());
                for id in world.entities() {
                    if world
                        .get::<components::Controller>(id, core::CONTROLLER)
                        .is_some_and(|c| c.per_world_id == identity)
                        && let Some(pos) =
                            world.get::<components::Transform>(id, core::TRANSFORM).and_then(|t| t.translation)
                    {
                        return (id, pos);
                    }
                }
            }
        })
        .await
        .unwrap();
        Self {
            actor,
            world,
            socket,
            pose: proto::WalkPose {
                unimpeded_steps: None,
                current_translation: false,
                applied: 0,
                x: pos.x,
                y: pos.y,
                z: pos.z,
                admitted_through: None,
            },
        }
    }

    async fn walk(&mut self, mut count: usize, right: f32, z: f32) {
        let key = self.world.types().id(types::WALK_STEPS).unwrap();
        while count > 0 {
            let n = count.min(24);
            let next = self.pose.applied + 1;
            let end = next + n as u64 - 1;
            let input = proto::Stroll { right, forward: -z, ..Default::default() };
            self.socket
                .send(intent(end, self.actor, key, &proto::WalkSteps { first: next, steps: vec![input; n] }))
                .await
                .unwrap();
            self.pose = timeout(Duration::from_secs(5), async {
                loop {
                    self.world.apply(&self.socket.next_message().await.unwrap().unwrap());
                    if let Some(p) = self.world.get::<proto::WalkPose>(self.actor, types::WALK_POSE)
                        && p.applied == end
                    {
                        return p;
                    }
                }
            })
            .await
            .expect("numbered steps applied on the public session");
            count -= n;
        }
    }

    async fn aim(&mut self, x: f32, z: f32) {
        let step = 1.4 / 60.;
        for use_x in [false, true] {
            let delta = if use_x { x - self.pose.x } else { z - self.pose.z };
            let count = (delta.abs() / step).ceil() as usize;
            if count > 0 {
                let unit = delta / (step * count as f32);
                self.walk(count, if use_x { unit } else { 0. }, if use_x { 0. } else { unit }).await;
            }
        }
        assert!(
            (self.pose.x - x).hypot(self.pose.z - z) < 0.035,
            "approach blocked before measurement: {:?}",
            self.pose
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn public_steps_cross_the_two_footprints_before_after_and_after_restart() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let manifest = std::env::var_os("OSAGE_BOLLARD_TEST_MANIFEST")
        .map(PathBuf::from)
        .unwrap_or_else(|| with_bollard(root, [0., 0., 1.]));
    let bytes = fs::read(&manifest).unwrap();
    let manifest_sha256 = digest_hex(&bytes);
    let m: Value = serde_json::from_slice(&bytes).unwrap();
    let file = m["files"]["bollard"]["path"].as_str().unwrap();
    let recipe: Value =
        serde_json::from_slice(&fs::read(manifest.parent().unwrap().parent().unwrap().join(file)).unwrap()).unwrap();
    let anchor = recipe["anchor_m"].as_array().unwrap();
    let (x, z) = (anchor[0].as_f64().unwrap() as f32, anchor[2].as_f64().unwrap() as f32);
    let ledger = root.join("ledger");
    osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
    let launch = || {
        start(
            &manifest,
            &ledger,
            &root.join("door.json"),
            &[
                "--visit-fixed-walk",
                "--trust-dev-issuer",
                "--visit-bollard-store",
                root.join("bollard.json").to_str().unwrap(),
            ],
        )
    };
    let (mut process, mut url) = launch();
    let mut results = vec![];
    for stage in 0..3 {
        if stage == 2 {
            drop(process);
            (process, url) = launch();
        }
        let mut measured = vec![];
        for (which, offset) in [0_f64, 0.7].into_iter().enumerate() {
            let mut p = Player::enter(&mut process, &url, &format!("walk-{stage}-{which}")).await;
            p.aim(x + offset as f32, z - 1.).await;
            let start = sample(&p.pose);
            let mut acks = vec![];
            for steps in [24, 24, 24, 14] {
                p.walk(steps, 0., 1.).await;
                acks.push(sample(&p.pose));
            }
            eprintln!(
                "bollard_trace {}",
                json!({"stage":stage,"offset_m":offset,"manifest":manifest_sha256,"start":start,"acks":acks})
            );
            measured.push(p.pose.z - z);
            if stage == 0 && which == 1 {
                let (id, _) = state(&mut p.socket, &mut p.world, 0).await;
                assert_eq!(apply(&mut p.socket, request(id, 1, 0)).await.status(), ActionStatus::Ok);
            }
        }
        results.push(measured);
    }
    eprintln!(
        "public 86-step positions in metres relative to pivot (base / +0.70 m), anchored / detached / restored: {results:?}"
    );
    assert!(results[0][0] < -0.20 && results[0][1] > 0.8);
    // Lowering the post frees its upper volume. The low foot can be climbed on the
    // flat control but holds the centre approach longer on the inclined bridge.
    assert!(results[1][0] > results[0][0] + 0.035);
    assert!(results[1][1] < results[0][1] - 0.045);
    for (detached, restored) in results[1].iter().zip(&results[2]) {
        assert!((detached - restored).abs() < 0.04);
    }
}

/// 86 numbered steps through the centre of the relay fixture at (0, 0, 1).
pub(super) async fn relay_crossing(process: &mut Region, url: &str, name: &str) -> f32 {
    let mut player = Player::enter(process, url, name).await;
    player.aim(0., 0.).await;
    player.walk(86, 0., 1.).await;
    player.pose.z - 1.
}
