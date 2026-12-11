// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::collections::{BTreeMap, HashMap};

use prost::Message as _;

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
    projected_source: u32,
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
        Self {
            types: TypeTable::from_welcome(welcome),
            projected_source: welcome.projected_transform_source,
            ..Self::default()
        }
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
                    if changed.projects_transform
                        && !changed.removed
                        && self.projected_source != 0
                        && component.r#type == self.projected_source
                        && let Some((tick, pose)) = osage_proto::projection::decode(&component.value)
                        && let Some(ty) = self.types.id(types::TRANSFORM)
                    {
                        self.apply_state_value(changed.entity, ty, &pose.encode_to_vec(), tick, &mut events);
                    }
                }
            }
            Some(server_message::Message::State(state)) => {
                self.tick = self.tick.max(state.tick);
                for value in &state.values {
                    let Some(component) = &value.component else { continue };
                    self.apply_state_value(value.entity, component.r#type, &component.value, state.tick, &mut events);
                }
            }
            _ => {}
        }
        events
    }

    fn apply_state_value(&mut self, entity: u64, ty: u32, value: &[u8], tick: u64, events: &mut Vec<WorldEvent>) {
        let Some(replica) = self.entities.get_mut(&entity) else {
            return;
        };
        if self.types.get(ty).is_none() || replica.snapshot_tick.is_some_and(|floor| tick <= floor) {
            return;
        }
        let last = replica.ticks.entry(ty).or_default();
        if tick >= *last {
            *last = tick;
            self.set(entity, ty, value, false, events);
        }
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
        v0::{Component, EntityComponent, EntityEnter, SchemaBundle, StateDatagram},
    };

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

    #[test]
    fn certified_samples_survive_datagram_loss_and_obey_transform_and_snapshot_floors() {
        use osage_proto::{components::TimedTransform, math::Quat, v0::ComponentChanged};
        let ty = |id, name: &str| ComponentType { id, name: name.into(), ..Default::default() };
        let schema = SchemaBundle { types: vec![ty(1, types::TRANSFORM), ty(8, "display/1")], ..Default::default() };
        let wrap = |m| ServerMessage { message: Some(m) };
        let enter = |tick, x| {
            wrap(server_message::Message::EntityEnter(EntityEnter {
                entity: 7,
                components: vec![Component { r#type: 1, value: at(x) }],
                snapshot_tick: Some(tick),
            }))
        };
        let change = |value| {
            wrap(server_message::Message::ComponentChanged(ComponentChanged {
                entity: 7,
                component: Some(Component { r#type: 8, value }),
                removed: false,
                projects_transform: true,
            }))
        };
        let pose = |tick, x| {
            TimedTransform {
                tick,
                complete: true,
                pose: Some(Transform {
                    translation: Some(Vec3 { x, y: 1., z: 2. }),
                    rotation: Some(Quat { w: 1., ..Default::default() }),
                    scale: None,
                }),
            }
            .encode_to_vec()
        };
        let x = |world: &World| world.get::<Transform>(7, types::TRANSFORM).unwrap().translation.unwrap().x;
        for projected_source in [0, 8] {
            let mut world = World::new(&Welcome {
                schemas: Some(schema.clone()),
                projected_transform_source: projected_source,
                ..Default::default()
            });
            world.apply(&enter(1, 1.));
            world.apply(&change(pose(3, 3.))); // the ordinary datagram for tick 3 is lost
            assert_eq!(x(&world), if projected_source == 0 { 1. } else { 3. });
            world.apply(&state(5, 7, 5.));
            world.apply(&change(pose(4, 4.)));
            world.apply(&change(vec![0xff]));
            world.apply(&change(TimedTransform { tick: 6, complete: true, pose: None }.encode_to_vec()));
            assert_eq!(x(&world), 5.);
            world.apply(&wrap(server_message::Message::EntityLeave(osage_proto::v0::EntityLeave {
                entity: 7,
                ..Default::default()
            })));
            world.apply(&change(pose(6, 6.)));
            assert_eq!(world.entities().count(), 0);
            world.apply(&enter(7, 7.));
            world.apply(&change(pose(7, 70.)));
            assert_eq!(x(&world), 7.);
        }
    }

    #[test]
    fn tick_zero_and_an_absent_floor_are_distinct_on_the_wire() {
        let encode = |snapshot_tick| EntityEnter { entity: 7, snapshot_tick, ..Default::default() }.encode_to_vec();
        let absent = encode(None);
        let zero = encode(Some(0));
        assert_ne!(absent, zero);
        assert_eq!(EntityEnter::decode(absent.as_slice()).unwrap().snapshot_tick, None);
        assert_eq!(EntityEnter::decode(zero.as_slice()).unwrap().snapshot_tick, Some(0));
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
