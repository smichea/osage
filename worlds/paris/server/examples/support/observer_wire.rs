// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Check entity IDs at the receiving end of both transports, before replica filtering.
use anyhow::{Context, Result, ensure};
use osage_sdk::v0::{ServerMessage, server_message::Message};
use osage_server::world::{
    Discrete, Replicated, Schema,
    bevy::prelude::{App, Last, Query, Res},
};
use osage_world_paris::{proto, types};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    sync::{Arc, OnceLock},
};

#[derive(Clone, Default)]
pub struct Globals(Arc<OnceLock<[u64; 2]>>);

impl Globals {
    /// Read IDs from the authoritative region, independently of the gateway and SDK.
    pub fn install(&self, app: &mut App, manifest: [u8; 32]) {
        let globals = self.0.clone();
        app.add_systems(Last, move |entities: Query<(&Replicated, &Discrete)>, schema: Res<Schema>| {
            if globals.get().is_some() {
                return;
            }
            let (Some(scene_type), Some(door_type)) = (schema.id(types::WORLD), schema.id(types::DOOR)) else { return };
            let mut scene = None;
            let mut door = None;
            for (id, values) in &entities {
                if values.get::<proto::World>(scene_type).is_some_and(|w| w.manifest_sha256 == manifest) {
                    assert!(scene.replace(id.0).is_none(), "duplicate visit descriptor");
                }
                if values.get::<proto::DoorState>(door_type).is_some_and(|d| d.id == "grenelle-door") {
                    assert!(door.replace(id.0).is_none(), "duplicate Grenelle door");
                }
            }
            if let (Some(scene), Some(door)) = (scene, door) {
                assert_ne!(scene, door);
                let _ = globals.set([scene, door]);
            }
        });
    }
}

#[derive(Default)]
pub struct Audit {
    messages: usize,
    counts: BTreeMap<&'static str, BTreeMap<u64, usize>>,
}

impl Audit {
    fn count(&mut self, kind: &'static str, entity: u64) {
        *self.counts.entry(kind).or_default().entry(entity).or_default() += 1;
    }

    pub fn receive(&mut self, frame: &ServerMessage) {
        self.messages += 1;
        match &frame.message {
            Some(Message::EntityEnter(e)) => self.count("enter", e.entity),
            Some(Message::EntityLeave(e)) => self.count("leave", e.entity),
            Some(Message::ComponentChanged(e)) => self.count("component", e.entity),
            Some(Message::ComponentSuffix(e)) => self.count("component", e.entity),
            Some(Message::State(state)) => {
                for value in &state.values {
                    self.count("state", value.entity);
                }
            }
            Some(
                Message::Welcome(_)
                | Message::ActionResult(_)
                | Message::TimeSync(_)
                | Message::DeviceCommand(_)
                | Message::Goodbye(_),
            )
            | None => {}
        }
    }

    pub fn report(self, globals: &Globals) -> Result<Value> {
        let [scene, door] = *globals.0.get().context("authoritative scene and door missing")?;
        let mut total = 0;
        let mut foreign = 0;
        for references in self.counts.values() {
            for (&id, &count) in references {
                total += count;
                if id != scene && id != door {
                    foreign += count;
                }
            }
        }
        let result = json!({"manifest_entity":scene, "door_entity":door, "post_welcome_messages":self.messages,
            "references":total, "foreign_references":foreign, "by_message_and_entity":self.counts});
        ensure!(foreign == 0, "observer received a foreign entity reference: {result}");
        let enters = self.counts.get("enter").context("observer received no reliable snapshots")?;
        ensure!(enters.contains_key(&scene) && enters.contains_key(&door), "missing global snapshot: {result}");
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_sdk::v0::{EntityComponent, EntityEnter, StateDatagram};

    fn observation(early_id: u64) -> Result<Value> {
        let globals = Globals::default();
        globals.0.set([42, 99]).unwrap();
        let mut audit = Audit::default();
        for message in [
            Message::State(StateDatagram {
                values: vec![EntityComponent { entity: early_id, ..Default::default() }],
                ..Default::default()
            }),
            Message::EntityEnter(EntityEnter { entity: 99, ..Default::default() }),
            Message::EntityEnter(EntityEnter { entity: 42, ..Default::default() }),
        ] {
            audit.receive(&ServerMessage { message: Some(message) });
        }
        audit.report(&globals)
    }

    #[test]
    fn early_state_is_checked_even_before_the_replica_can_apply_it() {
        assert_eq!(observation(42).unwrap()["references"], 3);
        assert!(observation(77).unwrap_err().to_string().contains("foreign entity reference"));
    }
}
