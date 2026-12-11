// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use osage_sdk::{
    World, WorldEvent,
    math::Vec3,
    v0::{ServerMessage, server_message::Message::Welcome},
};
use prost::Message as _;
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[test]
fn replays_the_shared_rust_and_typescript_replica_trace() {
    let trace: Value = serde_json::from_str(include_str!("../../../spec/examples/replica-tick-floor.json")).unwrap();
    let names = trace["components"].as_array().unwrap();
    let mut world = None;
    for step in trace["steps"].as_array().unwrap() {
        let name = step["name"].as_str().unwrap();
        let wire: Vec<u8> = serde_json::from_value(step["wire"].clone()).unwrap();
        let packet = ServerMessage::decode(&wire[..]).unwrap();
        let events = if let Some(Welcome(welcome)) = &packet.message {
            world = Some(World::new(welcome));
            Vec::new()
        } else {
            world.as_mut().expect("the trace must start with a Welcome").apply(&packet)
        };
        let world = world.as_ref().unwrap();
        let entities: BTreeMap<_, _> = world
            .entities()
            .map(|entity| {
                let values: Vec<_> =
                    names.iter().map(|name| world.get::<Vec3>(entity, name.as_str().unwrap()).map(|v| v.x)).collect();
                (entity.to_string(), values)
            })
            .collect();
        let events: Vec<_> = events
            .into_iter()
            .map(|e| match e {
                WorldEvent::Entered(id) => json!(["entered", id.to_string()]),
                WorldEvent::Left(id) => json!(["left", id.to_string()]),
                WorldEvent::Changed { entity, type_name } => json!(["changed", entity.to_string(), type_name]),
            })
            .collect();
        assert_eq!(events, *step["events"].as_array().unwrap(), "{name}: event delivery");
        let expected: BTreeMap<String, Vec<Option<f32>>> = serde_json::from_value(step["entities"].clone()).unwrap();
        assert_eq!(entities, expected, "{name}: scope and component values");
        assert_eq!(world.tick(), step["tick"].as_u64().unwrap(), "{name}: datagram clock");
    }
}
