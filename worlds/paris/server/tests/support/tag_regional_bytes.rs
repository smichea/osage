// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Exclusive byte costs in a received protobuf envelope; each field includes its own key.
use osage_sdk::{
    TypeTable, types as core,
    v0::{Component, ServerMessage, server_message::Message as Packet},
};
use osage_world_paris::{tag, types};
use prost::{
    Message,
    encoding::{self, DecodeContext, WireType},
};
use serde::Serialize;
use std::collections::BTreeMap;

type Fields = BTreeMap<String, u64>;
fn add(fields: &mut Fields, name: &str, bytes: usize) {
    *fields.entry(name.to_owned()).or_default() += bytes as u64;
}

// Keep the original component bytes, including defaults, unknowns and real length prefixes.
fn fields(mut data: &[u8], mut visit: impl FnMut(u32, Option<&[u8]>, usize)) {
    while !data.is_empty() {
        let start = data.len();
        let (tag, kind) = encoding::decode_key(&mut data).unwrap();
        let body = if kind == WireType::LengthDelimited {
            let n = usize::try_from(encoding::decode_varint(&mut data).unwrap()).unwrap();
            let (body, rest) = data.split_at(n);
            data = rest;
            Some(body)
        } else {
            encoding::skip_field(kind, tag, &mut data, DecodeContext::default()).unwrap();
            None
        };
        visit(tag, body, start - data.len());
    }
}

fn name(tag: u32, names: &[&str]) -> String {
    names.get(tag as usize - 1).map(|&s| s.to_owned()).unwrap_or_else(|| format!("field_{tag}"))
}

fn pose(cost: &mut Fields, data: &[u8]) {
    fields(data, |tag, vector, bytes| {
        let part = name(tag, &["translation", "rotation", "scale"]);
        if let Some(vector) = vector.filter(|_| tag <= 3) {
            add(cost, &format!("{part}.frame"), bytes - vector.len());
            fields(vector, |axis, _, n| {
                add(cost, &format!("{part}.{}", name(axis, &["x", "y", "z", "w"])), n);
            });
        } else {
            add(cost, &part, bytes);
        }
    });
}

#[derive(Default, Serialize)]
pub(super) struct Channel {
    packet_fields: Fields,
    entities: BTreeMap<u64, BTreeMap<String, Fields>>,
}

impl Channel {
    fn component(&mut self, table: &TypeTable, id: u64, c: &Component, wire: usize) {
        let ty = table.get(c.r#type).expect("component from the Welcome type table").name.as_str();
        let row = self.entities.entry(id).or_default().entry(ty.to_owned()).or_default();
        add(row, "envelope", wire.checked_sub(c.value.len()).unwrap());
        match ty {
            super::DISPLAY => fields(&c.value, |tag, body, bytes| {
                if let (3, Some(body)) = (tag, body) {
                    add(row, "pose.frame", bytes - body.len());
                    pose(row, body);
                } else {
                    add(row, &name(tag, &["tick", "complete", "pose"]), bytes);
                }
            }),
            core::TRANSFORM => pose(row, &c.value),
            types::WALK_POSE => fields(&c.value, |tag, _, n| add(row, &name(tag, &["applied", "x", "y", "z"]), n)),
            tag::PLAYER => fields(&c.value, |tag, _, n| {
                add(row, &name(tag, &["epoch", "times_tagged", "last_tag_revision", "last_action_revision"]), n)
            }),
            _ => add(row, "payload", c.value.len()),
        }
    }

    pub(super) fn sum(&self) -> u64 {
        self.packet_fields.values().sum::<u64>()
            + self.entities.values().flat_map(|v| v.values()).flat_map(|v| v.values()).sum::<u64>()
    }
}

#[derive(Default, Serialize)]
pub(super) struct Attribution {
    pub reliable: Channel,
    pub state: Channel,
}

impl Attribution {
    pub(super) fn record(&mut self, table: &TypeTable, packet: &ServerMessage, wire: usize) {
        // Producers in this trial send canonical prost envelopes. Check that premise
        // against the payload delivered by the transport before assigning their wrappers.
        assert_eq!(packet.encoded_len(), wire, "noncanonical/unknown outer envelope");
        match packet.message.as_ref().unwrap() {
            Packet::State(state) => {
                let mut shared = wire;
                for v in &state.values {
                    let n = encoding::message::encoded_len(3, v);
                    shared = shared.checked_sub(n).unwrap();
                    self.state.component(table, v.entity, v.component.as_ref().unwrap(), n);
                }
                let tick = encoding::uint64::encoded_len(1, &state.tick) * usize::from(state.tick != 0);
                let clock =
                    encoding::uint64::encoded_len(2, &state.server_time_us) * usize::from(state.server_time_us != 0);
                add(&mut self.state.packet_fields, "tick", tick);
                add(&mut self.state.packet_fields, "server_time_us", clock);
                add(&mut self.state.packet_fields, "envelope", shared - tick - clock);
            }
            Packet::ComponentChanged(change) if change.component.is_some() && !change.removed => {
                self.reliable.component(table, change.entity, change.component.as_ref().unwrap(), wire);
            }
            Packet::ComponentSuffix(d) => {
                let ty = &table.get(d.r#type).unwrap().name;
                let row = self.reliable.entities.entry(d.entity).or_default().entry(ty.clone()).or_default();
                add(row, "literal_prefix", d.prefix.len());
                add(row, "suffix_envelope", wire - d.prefix.len());
            }
            Packet::EntityEnter(enter) => {
                let mut shared = wire;
                for c in &enter.components {
                    let n = encoding::message::encoded_len(2, c);
                    shared = shared.checked_sub(n).unwrap();
                    self.reliable.component(table, enter.entity, c, n);
                }
                add(&mut self.reliable.packet_fields, "entity_enter_envelope", shared);
            }
            other => {
                let name = match other {
                    Packet::EntityLeave(_) => "entity_leave",
                    Packet::ComponentChanged(_) => "component_removal",
                    Packet::Welcome(_) => "welcome",
                    Packet::Goodbye(_) => "goodbye",
                    Packet::ActionResult(_) => "action_result",
                    Packet::TimeSync(_) => "time_sync",
                    Packet::DeviceCommand(_) => "device_command",
                    _ => unreachable!(),
                };
                add(&mut self.reliable.packet_fields, name, wire);
            }
        }
    }
}
