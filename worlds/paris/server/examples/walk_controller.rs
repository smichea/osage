// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Headless walk controller. The mapped walk receipt supplies a staged street,
//! heading, and a file containing "run", "up", "down" or "stop".
use osage_sdk::{
    World, WorldEvent, connect, hello, intent,
    v0::{Role, Tier, server_message::Message},
};
use osage_server::world::bevy::math::Vec3;
use osage_world_paris::{
    proto, types,
    walk::{Stride, Walk},
    walk_steps::Prediction,
};
use serde_json::json;
use std::{
    path::PathBuf,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let mut args = std::env::args().skip(1);
    let street = PathBuf::from(args.next().expect("street directory"));
    let heading = args.next().expect("heading in degrees").parse::<f32>()?.to_radians();
    let input = PathBuf::from(args.next().expect("input file"));
    let grid =
        Walk::parse(&std::fs::read_to_string(street.join("walk.json"))?, &std::fs::read(street.join("walk.bin"))?)
            .map_err(anyhow::Error::msg)?;
    let greeting = hello("mapped-walk-controller", "1", Role::Player, Tier::T0Headless);
    let session = connect("ws://127.0.0.1:7878", greeting).await?;
    println!("{}", json!({"transport": format!("{:?}",session.transport())}));
    let (welcome, mut sender, mut receiver) = session.split();
    let mut replica = World::new(&welcome);
    let who = &welcome.identity.as_ref().unwrap().per_world_id;
    let step_type = replica.types().id(types::WALK_STEPS).expect("gateway supports walk steps");
    let mut prediction = Prediction::default();
    let mut feet = Vec3::ZERO;
    let mut mine = None;
    let mut clock = tokio::time::interval(Duration::from_secs_f64(1. / 60.));
    clock.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut previous = Instant::now();
    loop {
        tokio::select! {
            _ = clock.tick() => {
                let dt = previous.elapsed().as_secs_f32().min(0.1);
                previous = Instant::now();
                let Some(actor) = mine else { continue };
                let key = std::fs::read_to_string(&input)?;
                let forward = match key.as_str() {
                    "run" | "up" => 1.,
                    "down" => -1.,
                    "stop" => 0.,
                    _ => anyhow::bail!("unknown input {key}")
                };
                let stride = Stride { heading, forward, run: key == "run", ..Default::default() };
                if prediction.advance(&grid, &mut feet, stride, dt) {
                    let (end, packet) = prediction.packet().unwrap();
                    sender.send(intent(end, actor, step_type, &packet)).await?;
                }
                let t = SystemTime::now().duration_since(UNIX_EPOCH)?.as_micros() as u64;
                println!("{}", json!({
                    "frame": t, "entity": actor, "feet": feet.to_array(),
                    "forward": forward, "input": prediction.last_predicted()
                }));
            },
            message = receiver.next_message() => {
                let message = message.ok_or_else(|| anyhow::anyhow!("gateway closed"))??;
                for event in replica.apply(&message) {
                    if let WorldEvent::Entered(id) = event
                        && let Some(about) = replica.get::<proto::World>(id, types::WORLD)
                    {
                        println!("{}", json!({"manifest":about.manifest_sha256}));
                    }
                    if let WorldEvent::Changed { entity, type_name } = event
                        && Some(entity) == mine && type_name == types::WALK_POSE
                        && let Some(Message::State(state)) = &message.message
                        && let Some(pose) = replica.get::<proto::WalkPose>(entity, types::WALK_POSE)
                    {
                        println!("{}", json!({
                            "server": state.server_time_us, "entity": entity,
                            "input": pose.applied, "feet": [pose.x, pose.y, pose.z]
                        }));
                    }
                }
                if let Some(actor) = replica.controlled_by(who) {
                    let pose = replica.get::<proto::WalkPose>(actor, types::WALK_POSE);
                    if mine != Some(actor) {
                        mine = Some(actor);
                        prediction = Prediction::at(pose.as_ref().map_or(0, |p| p.applied));
                        let p = replica.get::<osage_sdk::components::Transform>(actor, osage_sdk::types::TRANSFORM)
                            .and_then(|t| t.translation).expect("controlled walker has a position");
                        feet = Vec3::new(p.x, p.y, p.z);
                    } else if let Some(pose) = pose {
                        prediction.reconcile(&grid, &mut feet, &pose);
                    }
                }
            }
        }
    }
}
