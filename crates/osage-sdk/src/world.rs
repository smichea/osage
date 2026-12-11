// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::collections::{BTreeMap, HashMap};

use osage_proto::{
    components, types,
    v0::{ComponentType, ServerMessage, Welcome, server_message},
};

/// Component types announced in a `Welcome`, by compact id and by name.
#[derive(Clone, Debug, Default)]
pub struct TypeTable {
    by_id: HashMap<u32, ComponentType>,
    by_name: HashMap<String, u32>,
}

impl TypeTable {
    pub fn from_welcome(welcome: &Welcome) -> Self {
        let mut table = Self::default();
        for component_type in welcome.schemas.iter().flat_map(|schemas| &schemas.types) {
            table.by_name.insert(component_type.name.clone(), component_type.id);
            table.by_id.insert(component_type.id, component_type.clone());
        }
        table
    }

    pub fn get(&self, id: u32) -> Option<&ComponentType> {
        self.by_id.get(&id)
    }

    pub fn id(&self, name: &str) -> Option<u32> {
        self.by_name.get(name).copied()
    }
}

/// What a replication message changed in the [`World`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WorldEvent {
    Entered(u64),
    Left(u64),
    Changed { entity: u64, type_name: String },
}

/// The client's view of the world: entities in scope and their encoded
/// component values, keyed by type name.
#[derive(Clone, Debug, Default)]
pub struct World {
    types: TypeTable,
    entities: BTreeMap<u64, Replica>,
    tick: u64,
}

#[derive(Clone, Debug, Default)]
struct Replica {
    values: HashMap<String, Vec<u8>>,
    // A complete reliable snapshot supersedes every component through this tick.
    snapshot_tick: Option<u64>,
    // Datagrams after the snapshot can arrive in a different order per component.
    ticks: HashMap<u32, u64>,
}

impl World {
    pub fn new(welcome: &Welcome) -> Self {
        Self { types: TypeTable::from_welcome(welcome), ..Self::default() }
    }

    pub fn types(&self) -> &TypeTable {
        &self.types
    }

    /// Latest server tick seen in a `StateDatagram`.
    pub fn tick(&self) -> u64 {
        self.tick
    }

    pub fn entities(&self) -> impl Iterator<Item = u64> + '_ {
        self.entities.keys().copied()
    }

    /// Encoded component values of `entity`, by type name.
    pub fn components(&self, entity: u64) -> impl Iterator<Item = (&str, &[u8])> + '_ {
        self.entities
            .get(&entity)
            .into_iter()
            .flat_map(|c| c.values.iter().map(|(name, value)| (name.as_str(), value.as_slice())))
    }

    /// Decodes the value of component `type_name` (e.g. `osage.transform/1`)
    /// on `entity`, if present and well-formed.
    pub fn get<M: prost::Message + Default>(&self, entity: u64, type_name: &str) -> Option<M> {
        let bytes = self.entities.get(&entity)?.values.get(type_name)?;
        M::decode(bytes.as_slice()).ok()
    }

    /// The entity whose `osage.controller/1` names `per_world_id` — for a
    /// player, its avatar (pass `Welcome.identity.per_world_id`).
    pub fn controlled_by(&self, per_world_id: &str) -> Option<u64> {
        self.entities().find(|&entity| {
            self.get::<components::Controller>(entity, types::CONTROLLER)
                .is_some_and(|controller| controller.per_world_id == per_world_id)
        })
    }

    /// Applies one server message; messages that do not change the world
    /// (Welcome, TimeSync, ActionResult…) return no event.
    pub fn apply(&mut self, message: &ServerMessage) -> Vec<WorldEvent> {
        let mut events = Vec::new();
        match &message.message {
            Some(server_message::Message::EntityEnter(enter)) => {
                let replica = self.entities.entry(enter.entity).or_default();
                if enter.snapshot_tick.zip(replica.snapshot_tick).is_some_and(|(next, previous)| next < previous) {
                    return events;
                }
                let mut components: HashMap<_, _> = enter
                    .components
                    .iter()
                    .filter_map(|c| Some((self.types.get(c.r#type)?.name.clone(), c.value.clone())))
                    .collect();
                if let Some(floor) = enter.snapshot_tick {
                    for (type_id, tick) in &replica.ticks {
                        if *tick <= floor {
                            continue;
                        }
                        // A newer datagram may already have arrived; its component
                        // may also have been removed on the reliable stream since.
                        if let Some(ty) = self.types.get(*type_id) {
                            match replica.values.remove(&ty.name) {
                                Some(value) => components.insert(ty.name.clone(), value),
                                None => components.remove(&ty.name),
                            };
                        }
                    }
                }
                replica.snapshot_tick = enter.snapshot_tick;
                replica.values = components;
                events.push(WorldEvent::Entered(enter.entity));
            }
            Some(server_message::Message::EntityLeave(leave)) => {
                if self.entities.remove(&leave.entity).is_some() {
                    events.push(WorldEvent::Left(leave.entity));
                }
            }
            Some(server_message::Message::ComponentChanged(changed)) => {
                if let Some(component) = &changed.component {
                    self.set(changed.entity, component.r#type, &component.value, changed.removed, &mut events);
                }
            }
            Some(server_message::Message::State(state)) => {
                self.tick = self.tick.max(state.tick);
                for value in &state.values {
                    let Some(component) = &value.component else { continue };
                    let Some(replica) = self.entities.get_mut(&value.entity) else { continue };
                    if self.types.get(component.r#type).is_none()
                        || replica.snapshot_tick.is_some_and(|floor| state.tick <= floor)
                    {
                        continue;
                    }
                    let last = replica.ticks.entry(component.r#type).or_default();
                    if state.tick >= *last {
                        *last = state.tick;
                        self.set(value.entity, component.r#type, &component.value, false, &mut events);
                    }
                }
            }
            _ => {}
        }
        events
    }

    fn set(&mut self, entity: u64, type_id: u32, value: &[u8], removed: bool, events: &mut Vec<WorldEvent>) {
        let (Some(component_type), Some(components)) = (self.types.get(type_id), self.entities.get_mut(&entity)) else {
            return;
        };
        if removed {
            components.values.remove(&component_type.name);
        } else {
            components.values.insert(component_type.name.clone(), value.to_vec());
        }
        events.push(WorldEvent::Changed { entity, type_name: component_type.name.clone() });
    }
}

#[cfg(test)]
mod tests {
    use osage_proto::{
        components::Transform,
        math::Vec3,
        v0::{Component, EntityComponent, EntityEnter, EntityLeave, SchemaBundle, StateDatagram},
    };
    use prost::Message as _;

    use super::*;

    fn at(x: f32) -> Vec<u8> {
        Transform { translation: Some(Vec3 { x, y: 0.0, z: 0.0 }), ..Default::default() }.encode_to_vec()
    }

    fn state(tick: u64, entity: u64, x: f32) -> ServerMessage {
        let value = EntityComponent { entity, component: Some(Component { r#type: 1, value: at(x) }) };
        ServerMessage {
            message: Some(server_message::Message::State(StateDatagram {
                tick,
                values: vec![value],
                ..Default::default()
            })),
        }
    }

    fn floor_world() -> World {
        let types = ["component.a", "component.b"]
            .into_iter()
            .enumerate()
            .map(|(index, name)| ComponentType {
                id: index as u32 + 1,
                name: name.into(),
                volatile: true,
                ..Default::default()
            })
            .collect();
        World::new(&Welcome { schemas: Some(SchemaBundle { types, ..Default::default() }), ..Default::default() })
    }

    fn snapshot(floor: Option<u64>, value: u8) -> ServerMessage {
        ServerMessage {
            message: Some(server_message::Message::EntityEnter(EntityEnter {
                entity: 7,
                components: vec![Component { r#type: 1, value: vec![value] }],
                snapshot_tick: floor,
            })),
        }
    }

    fn delta(tick: u64, type_id: u32, byte: u8) -> ServerMessage {
        let value = EntityComponent { entity: 7, component: Some(Component { r#type: type_id, value: vec![byte] }) };
        ServerMessage {
            message: Some(server_message::Message::State(StateDatagram {
                tick,
                values: vec![value],
                ..Default::default()
            })),
        }
    }

    fn value(world: &World, name: &str) -> Option<u8> {
        world.components(7).find_map(|(key, bytes)| (key == name).then(|| bytes[0]))
    }

    #[test]
    fn stale_datagrams_cannot_cross_a_snapshot_on_reentry() {
        let mut world = floor_world();
        world.apply(&snapshot(Some(8), 8));
        assert!(world.apply(&delta(8, 1, 99)).is_empty());
        world.apply(&delta(10, 1, 10));
        assert_eq!(value(&world, "component.a"), Some(10));
        world.apply(&ServerMessage {
            message: Some(server_message::Message::EntityLeave(EntityLeave { entity: 7, reason: 1 })),
        });
        assert!(world.apply(&delta(11, 1, 11)).is_empty());
        world.apply(&snapshot(Some(20), 20));
        assert!(world.apply(&delta(12, 1, 12)).is_empty());
        assert!(world.apply(&delta(20, 2, 20)).is_empty());
        assert_eq!(value(&world, "component.b"), None);
        assert_eq!(value(&world, "component.a"), Some(20));
        world.apply(&delta(21, 2, 21));
        assert_eq!(value(&world, "component.b"), Some(21));
        assert_eq!(world.tick(), 21);
    }

    #[test]
    fn snapshot_refresh_retains_only_later_datagram_values() {
        let mut world = floor_world();
        world.apply(&snapshot(Some(20), 20));
        world.apply(&delta(23, 1, 23));
        world.apply(&delta(24, 2, 24));
        world.apply(&snapshot(Some(22), 22));
        assert_eq!(value(&world, "component.a"), Some(23));
        assert_eq!(value(&world, "component.b"), Some(24));
        assert!(world.apply(&snapshot(Some(21), 21)).is_empty());
        world.apply(&snapshot(Some(23), 230));
        assert_eq!(value(&world, "component.a"), Some(230));
        assert_eq!(value(&world, "component.b"), Some(24));
        world.apply(&snapshot(Some(24), 240));
        assert_eq!(value(&world, "component.b"), None);
        world.apply(&delta(26, 1, 26));
        world.apply(&ServerMessage {
            message: Some(server_message::Message::ComponentChanged(osage_proto::v0::ComponentChanged {
                entity: 7,
                component: Some(Component { r#type: 1, value: Vec::new() }),
                removed: true,
            })),
        });
        world.apply(&snapshot(Some(25), 250));
        assert_eq!(value(&world, "component.a"), None);
    }

    #[test]
    fn tick_zero_and_an_absent_floor_are_distinct_on_the_wire() {
        for (floor, expected) in [(None, 99), (Some(0), 0)] {
            let mut world = floor_world();
            let encoded = snapshot(floor, 0).encode_to_vec();
            world.apply(&ServerMessage::decode(encoded.as_slice()).unwrap());
            world.apply(&delta(0, 1, 99));
            assert_eq!(value(&world, "component.a"), Some(expected));
            world.apply(&delta(1, 1, 1));
            assert_eq!(value(&world, "component.a"), Some(1));
        }
    }

    #[test]
    fn a_late_datagram_never_replaces_a_newer_value() {
        let transform =
            ComponentType { id: 1, name: types::TRANSFORM.to_owned(), volatile: true, ..Default::default() };
        let welcome = Welcome {
            schemas: Some(SchemaBundle { types: vec![transform], ..Default::default() }),
            ..Default::default()
        };
        let mut world = World::new(&welcome);
        for entity in [1, 2] {
            let components = vec![Component { r#type: 1, value: at(0.0) }];
            world.apply(&ServerMessage {
                message: Some(server_message::Message::EntityEnter(EntityEnter {
                    entity,
                    components,
                    snapshot_tick: None,
                })),
            });
        }
        let x =
            |world: &World, entity| world.get::<Transform>(entity, types::TRANSFORM).unwrap().translation.unwrap().x;

        world.apply(&state(10, 1, 10.0));
        world.apply(&state(9, 1, 9.0)); // late
        world.apply(&state(9, 2, 9.0)); // late, but entity 2 has nothing newer
        assert_eq!((x(&world, 1), x(&world, 2), world.tick()), (10.0, 9.0, 10));
    }
}
