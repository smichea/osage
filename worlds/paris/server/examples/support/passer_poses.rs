// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Optional same-host trace of authoritative roots and their accepted updates for one ordinary player.
use osage_sdk::{
    World, WorldEvent, components, types as core,
    v0::{ServerMessage, server_message::Message},
};
use osage_server::world::{
    Replicated, Tick,
    bevy::prelude::{App, Last, Query, Res, Transform},
};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

fn now_us() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as u64
}

#[derive(Default)]
struct Received {
    visible: HashSet<u64>,
    packets: Vec<Value>,
}
#[derive(Clone, Default)]
pub struct Trace {
    authority: Arc<Mutex<Vec<Value>>>,
    client: Arc<Mutex<Received>>,
}

impl Trace {
    pub fn install(&self, app: &mut App) {
        let frames = self.authority.clone();
        app.add_systems(Last, move |actors: Query<(&Replicated, &Transform)>, tick: Res<Tick>| {
            let time = now_us();
            let poses: Vec<_> = actors.iter().map(|(id, t)| (id.0, t.translation.to_array())).collect();
            frames.lock().unwrap().push(json!([time, tick.0, poses]));
        });
    }

    pub fn received(&self, phase: &str, message: &ServerMessage, events: &[WorldEvent], world: &World) {
        let now = now_us();
        let mut client = self.client.lock().unwrap();
        let (tick, server_us) = match &message.message {
            Some(Message::State(s)) => (Some(s.tick), Some(s.server_time_us)),
            Some(Message::EntityEnter(e)) => (e.snapshot_tick, None),
            _ => (None, None),
        };
        let mut updates = Vec::new();
        for event in events {
            let (id, kind) = match event {
                WorldEvent::Entered(id) if super::is_passer(world, *id) => {
                    client.visible.insert(*id);
                    (*id, "enter")
                }
                WorldEvent::Left(id) if client.visible.remove(id) => {
                    updates.push(json!([id, "leave"]));
                    continue;
                }
                WorldEvent::Changed { entity, type_name }
                    if type_name == core::TRANSFORM && client.visible.contains(entity) =>
                {
                    (*entity, "pose")
                }
                _ => continue,
            };
            if let Some(transform) = world.get::<components::Transform>(id, core::TRANSFORM)
                && let Some(v) = transform.translation
            {
                let q = transform.rotation.unwrap_or_default();
                updates.push(json!([id, kind, [v.x, v.y, v.z], [q.x, q.y, q.z, q.w]]));
            }
        }
        if server_us.is_some() || !updates.is_empty() {
            client.packets.push(json!([now, phase, tick, server_us, updates]));
        }
    }

    pub fn write(&self, path: PathBuf) -> anyhow::Result<()> {
        let mut frames = self.authority.lock().unwrap();
        let mut client = self.client.lock().unwrap();
        serde_json::to_writer(
            std::fs::File::create(path)?,
            &json!({
                "region_ticks":std::mem::take(&mut *frames),"packets":std::mem::take(&mut client.packets)
            }),
        )?;
        Ok(())
    }
}
