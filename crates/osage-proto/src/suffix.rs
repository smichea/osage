// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Optional lossless encoding of reliable components on one ordered connection.
use crate::v0::{
    Capabilities, Component, ComponentChanged, ComponentSuffix, SchemaBundle, ServerMessage, server_message::Message,
};
use prost::Message as _;
use std::collections::{BTreeMap, BTreeSet};

// Bound cache resources identically on both ends. Uncached and oversized values remain absolute.
const MAX_BASES: usize = 1024;
const MAX_VALUE: usize = 1024;

pub fn negotiated(caps: Option<&Capabilities>, schema: &SchemaBundle) -> Vec<u32> {
    let Some(caps) = caps.filter(|c| !c.suffix_components.is_empty()) else { return vec![] };
    let wanted: BTreeSet<_> = caps.suffix_components.iter().collect();
    schema.types.iter().filter(|t| !t.volatile && wanted.contains(&t.name)).map(|t| t.id).collect()
}

#[derive(Default)]
pub struct Bases {
    types: BTreeSet<u32>,
    values: BTreeMap<(u64, u32), Vec<u8>>,
}

impl Bases {
    pub fn new(types: &[u32]) -> Self {
        Self { types: types.iter().copied().collect(), values: BTreeMap::new() }
    }

    fn forget(&mut self, entity: u64) {
        let keys: Vec<_> = self.values.range((entity, 0)..=(entity, u32::MAX)).map(|(k, _)| *k).collect();
        for key in keys {
            self.values.remove(&key);
        }
    }

    fn remember(&mut self, entity: u64, component: &Component) {
        if !self.types.contains(&component.r#type) {
            return;
        }
        let key = (entity, component.r#type);
        if component.value.len() > MAX_VALUE {
            self.values.remove(&key);
        } else if self.values.len() < MAX_BASES || self.values.contains_key(&key) {
            self.values.entry(key).or_default().clone_from(&component.value);
        }
    }

    fn absolute(&mut self, message: &ServerMessage) {
        match &message.message {
            Some(Message::EntityEnter(enter)) => {
                self.forget(enter.entity);
                for c in &enter.components {
                    self.remember(enter.entity, c);
                }
            }
            Some(Message::EntityLeave(leave)) => self.forget(leave.entity),
            Some(Message::ComponentChanged(change)) => {
                if let Some(c) = &change.component {
                    if change.removed {
                        self.values.remove(&(change.entity, c.r#type));
                    } else {
                        self.remember(change.entity, c);
                    }
                }
            }
            _ => {}
        }
    }

    fn delta(&self, message: &ServerMessage) -> Option<Message> {
        let Some(Message::ComponentChanged(change)) = &message.message else { return None };
        let c = change.component.as_ref()?;
        if change.removed || c.value.len() > MAX_VALUE {
            return None;
        }
        let base = self.values.get(&(change.entity, c.r#type))?;
        let suffix = c.value.iter().rev().zip(base.iter().rev()).take_while(|(a, b)| a == b).count();
        if suffix == 0 {
            return None;
        }
        let delta = ComponentSuffix {
            entity: change.entity,
            r#type: c.r#type,
            prefix: c.value[..c.value.len() - suffix].to_vec(),
            suffix_bytes: suffix as u32,
        };
        (prost::encoding::message::encoded_len(9, &delta) < message.encoded_len())
            .then_some(Message::ComponentSuffix(delta))
    }

    /// Call immediately before writing the next reliable message, after queue purges.
    pub fn encode(&mut self, packet: &mut ServerMessage) {
        if let Some(Message::Welcome(w)) = &packet.message {
            *self = Self::new(&w.suffix_components);
            return;
        }
        if self.types.is_empty() {
            return;
        }
        let compact = self.delta(packet);
        self.absolute(packet);
        if compact.is_some() {
            packet.message = compact;
        }
    }

    /// Restore the same bytes that an ordinary reader would receive.
    pub fn decode(&mut self, packet: &mut ServerMessage) -> Result<(), &'static str> {
        if let Some(Message::ComponentSuffix(d)) = &mut packet.message {
            let base = self.values.get(&(d.entity, d.r#type)).ok_or("component suffix without a negotiated base")?;
            let n = d.suffix_bytes as usize;
            if n == 0 || n > base.len() || d.prefix.len().saturating_add(n) > MAX_VALUE {
                return Err("invalid component suffix length");
            }
            let mut value = std::mem::take(&mut d.prefix);
            value.extend_from_slice(&base[base.len() - n..]);
            packet.message = Some(Message::ComponentChanged(ComponentChanged {
                entity: d.entity,
                component: Some(Component { r#type: d.r#type, value }),
                removed: false,
                projects_transform: false,
            }));
        }
        if !self.types.is_empty() {
            self.absolute(packet);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::v0::{EntityEnter, EntityLeave};

    fn component(value: &[u8]) -> Component {
        Component { r#type: 4, value: value.to_vec() }
    }

    fn message(message: Message) -> ServerMessage {
        ServerMessage { message: Some(message) }
    }
    fn change(value: &[u8]) -> ServerMessage {
        message(Message::ComponentChanged(ComponentChanged {
            entity: 8,
            component: Some(component(value)),
            removed: false,
            projects_transform: false,
        }))
    }

    #[test]
    fn reliable_bases_follow_lifecycle_and_preserve_every_byte() {
        let mut encoder = Bases::new(&[4]);
        let mut decoder = Bases::new(&[4]);
        let enter = message(Message::EntityEnter(EntityEnter {
            entity: 8,
            components: vec![component(b"before:absolute-value")],
            snapshot_tick: Some(5),
        }));
        let remove = message(Message::ComponentChanged(ComponentChanged {
            entity: 8,
            component: Some(component(b"")),
            removed: true,
            projects_transform: false,
        }));
        let leave = message(Message::EntityLeave(EntityLeave { entity: 8, ..Default::default() }));
        let oversized = vec![0; MAX_VALUE + 1];
        for (absolute, compact) in [
            (enter.clone(), false),
            (change(b"after:absolute-value"), true),
            (remove, false),
            (change(b"again:absolute-value"), false),
            (change(b"changed:absolute-value"), true),
            (leave, false),
            (enter, false),
            (change(b"near:absolute-value"), true),
            (change(&oversized), false),
            (change(b"new:absolute-value"), false),
            (change(b"foo"), false),
        ] {
            let mut wire = absolute.clone();
            encoder.encode(&mut wire);
            assert_eq!(matches!(wire.message, Some(Message::ComponentSuffix(_))), compact);
            if compact {
                assert!(wire.encoded_len() < absolute.encoded_len());
            }
            decoder.decode(&mut wire).unwrap();
            assert_eq!(wire, absolute);
        }
    }

    #[test]
    fn invalid_suffix_and_unoffered_types_are_rejected() {
        let mut decoder = Bases::new(&[4]);
        let mut invalid = message(Message::ComponentSuffix(ComponentSuffix {
            entity: 8,
            r#type: 4,
            prefix: vec![],
            suffix_bytes: 8,
        }));
        assert!(decoder.decode(&mut invalid).is_err());
        decoder.decode(&mut change(b"tiny")).unwrap();
        assert!(decoder.decode(&mut invalid).is_err());
        let mut legacy = Bases::default();
        assert!(legacy.decode(&mut invalid).is_err());
    }
}
