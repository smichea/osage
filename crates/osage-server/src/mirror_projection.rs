// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! After recipient/scope selection, before output buffering: omit only bytes
//! already supplied by a certified reliable change on this connection.
use osage_proto::v0::{StateDatagram, server_message::Message};
use osage_region_link::Delivery;
use osage_world_module_api::schema;
use prost::Message as _;
use std::collections::HashMap;

/// Evidence at the recipient boundary, after interest and bandwidth selection,
/// before any omission, outbox coalescing, or transport framing.
pub(super) fn trace_selection(session: u64, delivery: &Delivery) {
    if !tracing::enabled!(target:"osage_state_selection",tracing::Level::TRACE) {
        return;
    }
    let state = match delivery {
        Delivery::Automatic(p) | Delivery::TickPart { message: p, .. } => {
            let Some(Message::State(state)) = &p.message else {
                return;
            };
            state
        }
        Delivery::ReliableState(state) => state,
    };
    let message = osage_proto::v0::ServerMessage { message: Some(Message::State(state.clone())) };
    let mut frame = String::with_capacity(2 * (message.encoded_len() + 8));
    use std::fmt::Write as _;
    for byte in message.encode_length_delimited_to_vec() {
        write!(frame, "{byte:02x}").unwrap();
    }
    tracing::trace!(target:"osage_state_selection", session, tick=state.tick, %frame);
}

pub(super) struct Route {
    source: u32,
    copies: HashMap<u64, (u64, Vec<u8>)>,
}

impl Route {
    pub(super) fn new(source: u32) -> Self {
        Self { source, copies: HashMap::new() }
    }

    pub(super) fn prepare(&mut self, delivery: &mut Delivery) {
        match delivery {
            Delivery::Automatic(packet) | Delivery::TickPart { message: packet, .. } => match &mut packet.message {
                Some(Message::ComponentChanged(c)) => {
                    if c.projects_transform {
                        let sample = c
                            .component
                            .as_ref()
                            .filter(|v| self.source != 0 && !c.removed && v.r#type == self.source)
                            .and_then(|v| osage_proto::projection::decode(&v.value));
                        c.projects_transform = sample.is_some();
                        if let Some((tick, pose)) = sample {
                            self.copies.insert(c.entity, (tick, pose.encode_to_vec()));
                        } else {
                            self.copies.remove(&c.entity);
                        }
                    } else if self.source != 0 && c.component.as_ref().is_some_and(|v| v.r#type == self.source) {
                        self.copies.remove(&c.entity);
                    }
                }
                Some(Message::EntityEnter(e)) => {
                    self.copies.remove(&e.entity);
                }
                Some(Message::EntityLeave(e)) => {
                    self.copies.remove(&e.entity);
                }
                Some(Message::State(state)) => self.filter(state),
                _ => {}
            },
            Delivery::ReliableState(state) => self.filter(state),
        }
    }

    fn filter(&self, state: &mut StateDatagram) {
        if self.copies.is_empty() {
            return;
        }
        state.values.retain(|v| {
            !v.component.as_ref().is_some_and(|c| {
                c.r#type == schema::TRANSFORM
                    && self.copies.get(&v.entity).is_some_and(|(tick, bytes)| *tick == state.tick && *bytes == c.value)
            })
        });
    }
}
