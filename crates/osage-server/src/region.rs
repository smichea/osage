// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Region server: authoritative simulation of one area as a headless Bevy app.
//! The region provides the mechanisms — sessions, replication, intents routed
//! to their entity's owner, devices — and the world module the rules
//! ([`crate::world`]). Public worlds replicate to every session. A world
//! may opt into per-session spatial interest and audiences.

mod independent;
#[cfg(test)]
mod replacement_tests;
mod spatial;
mod state_budget;
use crate::world::InterestAnchors;
use spatial::Spatial;

use std::{
    collections::{BTreeMap, HashMap},
    time::Duration,
};

use bevy::{app::ScheduleRunnerPlugin, prelude::*};
use osage_proto::{
    actions, components, types,
    v0::{
        ActionRequest, ActionResult, ActionStatus, Component as WireComponent, ComponentChanged, DeviceCommand,
        DeviceState, EntityComponent, EntityEnter, EntityLeave, LeaveReason, ServerMessage, StateDatagram, TimeSync,
        client_message, server_message,
    },
};
use osage_region_link::{Member, RegionEnd, SessionKind as Kind, ToGateway, ToRegion};
use prost::Message as _;
use tokio::sync::mpsc::UnboundedSender;

use crate::{
    now_us,
    schema::{self, Schema},
    world::{
        Discrete, EntityIds, IntentReceived, Joined, Left, Owner, RegionSet, Replicated, SessionKind, Tick, Volatile,
        WorldAction, WorldActionReply, WorldModule, builtin, transform_from_proto, transform_to_proto,
    },
};

/// A relayed device command without an answer after this long has an
/// unknown outcome.
const COMMAND_TIMEOUT: Duration = Duration::from_secs(5);
#[derive(Resource)]
struct TracedComponent(Option<u32>, Option<u32>);

/// Component types a bridge may publish on its devices.
const BRIDGE_TYPES: [u32; 4] = [schema::DEVICE, schema::MEASUREMENTS, schema::TRANSFORM, schema::CONTENT_REF];

/// A region on its end of a link to the gateway (`osage-region-link`): it
/// tells the gateway it is ready, then reads what the gateway sends once a
/// tick and answers with messages addressed to sessions.
pub fn app(
    link: RegionEnd,
    tick_hz: u32,
    schema: Schema,
    world: impl WorldModule,
    absolute: bool,
    ids: EntityIds,
) -> App {
    let tick = Duration::from_secs_f64(1.0 / f64::from(tick_hz.max(1)));
    let spatial = world.spatial_interest().map(Spatial::new);
    let traced = std::env::var("OSAGE_TRACE_PUBLIC_COMPONENT").ok().and_then(|name| schema.id(&name));
    let extra_change = std::env::var("OSAGE_TRACE_PUBLIC_CHANGE").ok().and_then(|name| schema.id(&name));
    let schemas = schema.bundle();
    let ready = if spatial.is_some() {
        ToGateway::ReadySpatial { schemas, tick_hz }
    } else {
        ToGateway::Ready { schemas, tick_hz }
    };
    let mut app = App::new();
    let wait = if absolute { Duration::ZERO } else { tick };
    app.add_plugins(MinimalPlugins.set(ScheduleRunnerPlugin::run_loop(wait)))
        .insert_resource(WorldActions(world.actions()))
        .insert_resource(Inbox { incoming: link.from_gateway, independent: None })
        .insert_resource(TracedComponent(traced, extra_change))
        .insert_resource(schema)
        .insert_resource(Sessions { members: HashMap::new(), gateway: link.to_gateway, spatial })
        .init_resource::<InterestAnchors>()
        .init_resource::<Devices>()
        .init_resource::<PendingCommands>()
        .insert_resource(ids)
        .init_resource::<Index>()
        .init_resource::<PreparedState>()
        .init_resource::<Tick>()
        .insert_resource(Keyframe(u64::from(tick_hz.max(1))))
        // Startup systems may have to recover durable world objects before clients can join.
        .add_systems(
            PostStartup,
            (independent::install, move |sessions: Res<Sessions>| {
                let _ = sessions.gateway.send(ready.clone());
            })
                .chain(),
        )
        .add_message::<Joined>()
        .add_message::<Left>()
        .add_message::<IntentReceived>()
        .add_message::<WorldAction>()
        .add_message::<WorldActionReply>()
        .add_systems(Update, send_action_replies.in_set(RegionSet::Replicate))
        .configure_sets(Update, (RegionSet::Receive, RegionSet::World, RegionSet::Replicate).chain())
        .add_systems(Update, (receive, expire_commands).chain().in_set(RegionSet::Receive))
        .add_systems(
            Update,
            (despawn_orphans, retire, announce, spatial::update, prepare_state, publish_changes, send_prepared_state)
                .chain()
                .in_set(RegionSet::Replicate),
        )
        .add_plugins(world);
    if absolute {
        crate::deadline::install(&mut app, tick);
    }
    app
}

#[derive(Resource)]
struct WorldActions(&'static [&'static str]);

fn send_action_replies(sessions: Res<Sessions>, mut replies: MessageReader<WorldActionReply>) {
    for reply in replies.read() {
        sessions.reply(reply.session, server_message::Message::ActionResult(reply.result.clone()));
    }
}

#[derive(Resource)]
struct Inbox {
    incoming: crossbeam_channel::Receiver<ToRegion>,
    independent: Option<independent::Ingress>,
}

/// The sessions the region has taken in, and the way to them: the gateway.
#[derive(Resource)]
struct Sessions {
    members: HashMap<u64, Member>,
    spatial: Option<Spatial>,
    gateway: UnboundedSender<ToGateway>,
}

pub(super) fn admitted_sessions(world: &World) -> usize {
    world.resource::<Sessions>().members.len()
}

#[cfg(all(feature = "region-heap-probe", target_os = "linux", target_env = "gnu"))]
pub(super) fn view_counts(world: &World) -> (usize, usize, usize) {
    let sessions = world.resource::<Sessions>();
    let Some(scope) = &sessions.spatial else { return (0, 0, 0) };
    let stale = scope.views.keys().filter(|id| !sessions.members.contains_key(*id)).count();
    let subscriptions = scope.views.values().map(|view| view.subscriptions.len()).sum();
    (scope.views.len(), stale, subscriptions)
}

impl Sessions {
    /// To every member.
    fn broadcast(&self, message: ServerMessage) {
        if !self.members.is_empty() {
            let _ = self.gateway.send(ToGateway::Broadcast { message });
        }
    }

    fn changed(&self, entity: u64, message: ServerMessage) {
        if let Some(scope) = &self.spatial {
            for (&session, view) in &scope.views {
                if view.continues(entity) {
                    self.send(session, message.clone());
                }
            }
        } else {
            self.broadcast(message);
        }
    }

    fn send(&self, session: u64, message: ServerMessage) {
        if self.members.contains_key(&session) {
            let _ = self.gateway.send(ToGateway::Send { session, message });
        }
    }

    fn reply(&self, session: u64, message: server_message::Message) {
        self.send(session, ServerMessage { message: Some(message) });
    }

    /// Takes a session in: the gateway hears of it before anything sent to it.
    fn join(&mut self, session: u64, member: Member) {
        self.members.insert(session, member);
        let _ = self.gateway.send(ToGateway::Joined { session });
    }

    fn leave(&mut self, session: u64) {
        self.members.remove(&session);
        if let Some(scope) = &mut self.spatial {
            scope.views.remove(&session);
        }
        let _ = self.gateway.send(ToGateway::Left { session });
    }
}

/// The world's name for the kind of a session the gateway authenticated.
fn kind(kind: Kind) -> SessionKind {
    match kind {
        Kind::Human => SessionKind::Human,
        Kind::Agent => SessionKind::Agent,
        Kind::Bridge => SessionKind::Bridge,
    }
}

fn world_action(session: u64, member: &Member, request: ActionRequest) -> WorldAction {
    WorldAction {
        session,
        kind: kind(member.kind),
        role: member.role,
        principal: member.controller.per_world_id.clone(),
        persistent_identity: member.persistent_identity,
        request,
    }
}

/// Replicated entities clients have been told about, both ways.
#[derive(Resource, Default)]
struct Index {
    ids: HashMap<Entity, u64>,
    entities: HashMap<u64, Entity>,
}

/// The discrete values clients have, to send only what changes.
#[derive(Component, Default)]
struct DiscreteSent(BTreeMap<u32, Vec<u8>>);

/// Devices published by bridges: the region's copy of their components,
/// keyed by (bridge session, the bridge's local id).
#[derive(Resource, Default)]
struct Devices(HashMap<(u64, String), Published>);

struct Published {
    entity: Entity,
    id: u64,
    components: BTreeMap<u32, Vec<u8>>,
}

/// Device commands relayed to bridges and not answered yet, by command id.
/// Ids only grow, so a late answer can never match a newer command.
#[derive(Resource, Default)]
struct PendingCommands(HashMap<u64, PendingCommand>, u64);

struct PendingCommand {
    requester: u64,
    request_id: u64,
    bridge: u64,
    deadline: Duration,
}

/// A replicated entity as clients first see it.
type Snapshot<'a> = (Entity, &'a Replicated, &'a Transform, Option<&'a Discrete>, Option<&'a Volatile>);

/// A replicated entity's volatile values, with their change ticks.
type Moving<'a> =
    (&'a Replicated, Ref<'a, Transform>, Option<Ref<'a, Volatile>>, Option<&'a crate::world::TransformRefresh>);

// Keep this entirely on the replication side. Changing the Transform's
// Bevy change tick here would also wake up the world's simulation.
fn due(tick: u64, id: u64, refresh: Option<&crate::world::TransformRefresh>) -> bool {
    refresh.is_some_and(|period| {
        let n = u64::from(period.0.get());
        tick % n == id % n
    })
}

/// Every this many ticks (one second), a state carries every volatile value,
/// not only the changed ones: a lost datagram is repaired within a second.
#[derive(Resource)]
struct Keyframe(u64);

#[allow(clippy::too_many_arguments)]
fn receive(
    mut commands: Commands,
    time: Res<Time>,
    inbox: Res<Inbox>,
    index: Res<Index>,
    mut tick: ResMut<Tick>,
    mut sessions: ResMut<Sessions>,
    mut devices: ResMut<Devices>,
    mut commands_out: ResMut<PendingCommands>,
    mut ids: ResMut<EntityIds>,
    entities: Query<Snapshot>,
    owners: Query<&Owner>,
    (world_actions, mut actions, mut anchors): (Res<WorldActions>, MessageWriter<WorldAction>, ResMut<InterestAnchors>),
    (mut joined, mut left, mut intents): (MessageWriter<Joined>, MessageWriter<Left>, MessageWriter<IntentReceived>),
) {
    tick.0 += 1;
    let trace_cutoff = tracing::enabled!(target: "osage_input_cutoff", tracing::Level::TRACE);
    let receive_us = trace_cutoff.then(now_us);
    let mut incoming = inbox.incoming.try_iter();
    loop {
        // A sender can append while earlier messages are being handled.
        // Only the final empty poll closes this tick's input batch.
        let before = trace_cutoff.then(now_us);
        let Some(input) = incoming.next() else {
            if let Some(before_us) = before {
                let after_us = now_us();
                tracing::trace!(target: "osage_input_cutoff", tick = tick.0, before_us, after_us, receive_us);
            }
            break;
        };
        match input {
            ToRegion::Join { session, member } => {
                joined.write(Joined {
                    session,
                    kind: kind(member.kind),
                    role: member.role,
                    controller: member.controller.clone(),
                });
                sessions.join(session, member);
                if let Some(ingress) = &inbox.independent {
                    ingress.joined(session);
                }
                if sessions.spatial.is_some() {
                    continue;
                }
                for (entity, id, transform, discrete, volatile) in &entities {
                    if index.ids.contains_key(&entity) {
                        // The world has yet to step this tick: these values include the preceding tick.
                        sessions.send(session, enter(id.0, transform, discrete, volatile, tick.0 - 1));
                    }
                }
            }
            ToRegion::Leave { session } => {
                anchors.0.remove(&session);
                sessions.leave(session);
                commands_out.0.retain(|_, pending| {
                    if pending.bridge != session {
                        return true;
                    }
                    let reason = "the bridge left before answering: reconcile, do not retry blindly";
                    sessions.reply(pending.requester, result(pending.request_id, ActionStatus::Unknown, reason));
                    false
                });
                // Its entities, devices included, go in `despawn_orphans`.
                devices.0.retain(|(bridge, _), _| *bridge != session);
                left.write(Left { session });
            }
            ToRegion::Client { session, message } => match message {
                client_message::Message::Subscribe(sub) if sessions.members.contains_key(&session) => {
                    if let Some(scope) = &mut sessions.spatial {
                        scope.views.entry(session).or_default().subscribe(sub.subscription_id, &sub.query);
                    }
                }
                client_message::Message::Unsubscribe(sub) => {
                    if let Some(view) = sessions.spatial.as_mut().and_then(|s| s.views.get_mut(&session)) {
                        view.subscriptions.remove(&sub.subscription_id);
                    }
                }
                // Only an entity's owner may send it intents; the world decides what they do.
                client_message::Message::Intent(intent) => {
                    let Some(input) = intent.input else { continue };
                    let Some(&entity) = index.entities.get(&intent.entity) else { continue };
                    if owners.get(entity).is_ok_and(|owner| owner.0 == session) {
                        tracing::trace!(target: "osage_input_cutoff", tick = tick.0,
                            session, actor = intent.entity, last = intent.sequence);
                        intents.write(IntentReceived {
                            session,
                            entity,
                            sequence: intent.sequence,
                            type_id: input.r#type,
                            value: input.value,
                        });
                    }
                }
                client_message::Message::DeviceState(state) => {
                    publish_device(session, state, &mut commands, &sessions, &mut devices, &mut ids)
                }
                client_message::Message::TimeSync(sync) => sessions
                    .reply(session, server_message::Message::TimeSync(TimeSync { server_time_us: now_us(), ..sync })),
                client_message::Message::ActionRequest(request) if request.action == actions::DEVICE_SET => {
                    device_action(session, request, &time, &sessions, &devices, &mut commands_out)
                }
                client_message::Message::ActionRequest(request)
                    if world_actions.0.contains(&request.action.as_str()) =>
                {
                    if let Some(member) = sessions.members.get(&session) {
                        tracing::trace!(target:"osage_action_timing", stage="region", pid=std::process::id(), monotonic_us=crate::action_trace_us(), unix_us=now_us(),
                            session, request_id=request.request_id, actor=request.target, tick=tick.0,
                            action=%request.action);
                        actions.write(world_action(session, member, request));
                    }
                }
                client_message::Message::ActionRequest(request) => {
                    sessions.reply(session, result(request.request_id, ActionStatus::Rejected, "unknown action"))
                }
                // Only the bridge the command went to may answer it.
                client_message::Message::DeviceCommandResult(done)
                    if commands_out.0.get(&done.command_id).is_some_and(|p| p.bridge == session) =>
                {
                    let pending = commands_out.0.remove(&done.command_id).expect("checked");
                    sessions.reply(pending.requester, result(pending.request_id, done.status(), &done.reason));
                }
                _ => {}
            },
        }
    }
}

/// Entities whose owner left go with it — also those the world spawned for a
/// session that left in the same tick.
fn despawn_orphans(mut commands: Commands, sessions: Res<Sessions>, owned: Query<(Entity, &Owner)>) {
    for (entity, owner) in &owned {
        if !sessions.members.contains_key(&owner.0) {
            commands.entity(entity).despawn();
        }
    }
}

/// Tells every session about the entities that appeared this tick.
fn announce(
    mut commands: Commands,
    tick: Res<Tick>,
    sessions: Res<Sessions>,
    mut index: ResMut<Index>,
    added: Query<Snapshot, Added<Replicated>>,
) {
    for (entity, id, transform, discrete, volatile) in &added {
        if sessions.spatial.is_none() {
            sessions.broadcast(enter(id.0, transform, discrete, volatile, tick.0));
        }
        index.ids.insert(entity, id.0);
        index.entities.insert(id.0, entity);
        commands.entity(entity).insert(DiscreteSent(discrete.map(|d| d.0.clone()).unwrap_or_default()));
    }
}

/// Tells every session about the entities that are gone, however they went.
fn retire(sessions: Res<Sessions>, mut index: ResMut<Index>, mut removed: RemovedComponents<Replicated>) {
    for entity in removed.read() {
        if let Some(id) = index.ids.remove(&entity) {
            index.entities.remove(&id);
            if sessions.spatial.is_none() {
                sessions.broadcast(leave(id, LeaveReason::Destroyed));
            }
        }
    }
}

/// A world classifier for the one independent family grouped by region tick.
#[derive(Resource)]
pub(crate) struct TickGrouping(pub(crate) u32, pub(crate) crate::IndependentPairing);

impl TickGrouping {
    fn matches(&self, first: &ServerMessage, second: &ServerMessage) -> bool {
        let part = |message: &ServerMessage| {
            let server_message::Message::ComponentChanged(change) = message.message.as_ref()? else { return None };
            let value = change.component.as_ref()?;
            (!change.removed && value.r#type == self.0)
                .then(|| (self.1.identify)(&value.value))
                .flatten()
                .map(|p| (change.entity, p))
        };
        use crate::PublicationPart::{First, Second};
        match (part(first), part(second)) {
            (Some((a, First { epoch, revision })), Some((b, partner))) => {
                a != b && partner == Second { epoch, revision }
            }
            _ => false,
        }
    }

    fn flush(&self, sessions: &Sessions, tick: u64, changes: &[(u64, ServerMessage)]) {
        if changes.is_empty() {
            return;
        }
        for (&session, member) in &sessions.members {
            if member.tick_group_component != Some(self.0) {
                continue;
            }
            let mut visible = changes
                .iter()
                .filter(|(id, _)| sessions.visible_change(session, *id))
                .map(|(_, message)| message)
                .peekable();
            while let Some(first) = visible.next() {
                if let Some(second) = visible.next_if(|next| self.matches(first, next)) {
                    let _ = sessions.gateway.send(ToGateway::SendPair {
                        session,
                        tick,
                        first: Box::new(first.clone()),
                        second: Box::new(second.clone()),
                    });
                } else {
                    sessions.send(session, first.clone());
                }
            }
        }
    }
}

impl Sessions {
    fn visible_change(&self, session: u64, entity: u64) -> bool {
        self.spatial.as_ref().is_none_or(|scope| scope.views.get(&session).is_some_and(|view| view.continues(entity)))
    }
}

type PublishedDiscrete = (
    &'static Replicated,
    &'static Discrete,
    &'static mut DiscreteSent,
    Option<&'static crate::world::MirrorTransformSource>,
    Option<&'static Transform>,
    Has<Owner>,
);

/// Sends the discrete values that changed since clients last had them.
fn publish_changes(
    (traced, grouping): (Res<TracedComponent>, Option<Res<TickGrouping>>),
    tick: Res<Tick>,
    sessions: Res<Sessions>,
    prepared: Res<PreparedState>,
    mut changed: Query<PublishedDiscrete, Changed<Discrete>>,
    mut removed: RemovedComponents<Discrete>,
    mut absent: Query<(&Replicated, &mut DiscreteSent), Without<Discrete>>,
) {
    let grouping = grouping.filter(|rule| sessions.members.values().any(|m| m.tick_group_component == Some(rule.0)));
    let mut group_changes = Vec::new();
    let mut publish = |entity: u64, type_id: u32, message: ServerMessage, certified: bool| {
        let grouped = grouping.as_ref().is_some_and(|g| g.0 == type_id);
        if !certified && !grouped {
            sessions.changed(entity, message);
            return;
        }
        for (&session, member) in &sessions.members {
            if (grouped && member.tick_group_component == Some(type_id)) || !sessions.visible_change(session, entity) {
                continue;
            }
            let mut packet = message.clone();
            if certified
                && member.projected_transform_source == type_id
                && prepared.transforms.get(&session).is_some_and(|ids| ids.contains(&entity))
                && let Some(server_message::Message::ComponentChanged(change)) = &mut packet.message
            {
                change.projects_transform = true;
            }
            sessions.send(session, packet);
        }
        if grouped {
            // TickPart readers receive their complete group, including uncertified geometry.
            group_changes.push((entity, message));
        }
    };
    for (id, discrete, mut sent, projection, transform, owned) in &mut changed {
        for (type_id, value) in &discrete.0 {
            if sent.0.get(type_id) != Some(value) {
                let message = component_changed(id.0, *type_id, value.clone(), false);
                let certified = !prepared.transforms.is_empty()
                    && projection.is_some_and(|p| p.0 == *type_id)
                    && !owned
                    && !discrete.0.contains_key(&schema::CONTROLLER)
                    && transform.is_some_and(|t| {
                        osage_proto::projection::decode(value).is_some_and(|(sample, pose)| {
                            sample == tick.0 && pose.encode_to_vec() == transform_to_proto(t).encode_to_vec()
                        })
                    });
                if (traced.0 == Some(*type_id) || traced.1 == Some(*type_id))
                    && tracing::enabled!(target:"osage_region_publication",tracing::Level::TRACE)
                {
                    let before_us = crate::now_us();
                    publish(id.0, *type_id, message, certified);
                    let after_us = crate::now_us();
                    let digest = crate::gateway::component_digest(value);
                    tracing::trace!(target:"osage_region_publication", entity=id.0, tick=tick.0, %digest, before_us, after_us);
                } else {
                    publish(id.0, *type_id, message, certified);
                }
            }
        }
        for type_id in sent.0.keys().filter(|t| !discrete.0.contains_key(t)) {
            publish(id.0, *type_id, component_changed(id.0, *type_id, Vec::new(), true), false);
        }
        sent.0 = discrete.0.clone();
    }
    for entity in removed.read() {
        if let Ok((id, mut sent)) = absent.get_mut(entity) {
            for &type_id in sent.0.keys() {
                publish(id.0, type_id, component_changed(id.0, type_id, Vec::new(), true), false);
            }
            sent.0.clear();
        }
    }
    if let Some(grouping) = grouping {
        grouping.flush(&sessions, tick.0, &group_changes);
    }
}

/// Mirrors a bridge's device (design/02 M1). Only bridges may publish, only
/// device component types are accepted, and the owner and bridge recorded in
/// `osage.device/1` are the authenticated ones, whatever the bridge claims.
fn publish_device(
    session: u64,
    state: DeviceState,
    commands: &mut Commands,
    sessions: &Sessions,
    devices: &mut Devices,
    ids: &mut EntityIds,
) {
    let Some(bridge) = sessions.members.get(&session).filter(|m| m.kind == Kind::Bridge) else { return };
    let key = (session, state.local_id.clone());
    if state.removed {
        if let Some(device) = devices.0.remove(&key) {
            commands.entity(device.entity).despawn();
        }
        return;
    }

    let mut incoming = BTreeMap::new();
    for component in state.components.into_iter().filter(|c| BRIDGE_TYPES.contains(&c.r#type)) {
        let mut value = component.value;
        if component.r#type == schema::DEVICE {
            let Ok(mut device) = components::Device::decode(value.as_slice()) else { continue };
            device.owner_per_world_id = bridge.owner.clone();
            device.bridge_per_world_id = bridge.controller.per_world_id.clone();
            value = device.encode_to_vec();
        }
        incoming.insert(component.r#type, value);
    }

    match devices.0.get_mut(&key) {
        Some(device) => {
            device.components.extend(incoming);
            commands
                .entity(device.entity)
                .insert((device_transform(&device.components), Discrete(discrete(&device.components))));
        }
        None => {
            incoming.entry(schema::CONTENT_REF).or_insert_with(|| builtin(types::BUILTIN_DEVICE).encode_to_vec());
            let id = ids.next_id();
            let parts = (id, device_transform(&incoming), Discrete(discrete(&incoming)), Owner(session));
            let entity = commands.spawn(parts).id();
            devices.0.insert(key, Published { entity, id: id.0, components: incoming });
        }
    }
}

/// `osage.device.set` on a device: the world checks the function's risk class
/// as declared by the device's bridge (D-009), then relays pre-approved
/// commands to the bridge, which has the last word (design/02 M2).
fn device_action(
    session: u64,
    request: ActionRequest,
    time: &Time,
    sessions: &Sessions,
    devices: &Devices,
    pending: &mut PendingCommands,
) {
    let refuse = |status, reason: &str| sessions.reply(session, result(request.request_id, status, reason));
    let Some(((bridge, local_id), published)) = devices.0.iter().find(|(_, d)| d.id == request.target) else {
        return refuse(ActionStatus::Rejected, "no such device");
    };
    let Ok(set) = components::DeviceSet::decode(request.arguments.as_slice()) else {
        return refuse(ActionStatus::Rejected, "arguments must be an osage.device_set/1");
    };
    let device = published.components.get(&schema::DEVICE).and_then(|b| components::Device::decode(b.as_slice()).ok());
    let class = device
        .and_then(|d| d.functions.into_iter().find(|f| f.name == set.function))
        .map_or(components::RiskClass::Unspecified, |f| f.risk_class());
    match class {
        components::RiskClass::PreApproved => {
            pending.1 += 1;
            let command_id = pending.1;
            pending.0.insert(
                command_id,
                PendingCommand {
                    requester: session,
                    request_id: request.request_id,
                    bridge: *bridge,
                    deadline: time.elapsed() + COMMAND_TIMEOUT,
                },
            );
            let requester =
                sessions.members.get(&session).map(|m| m.controller.per_world_id.clone()).unwrap_or_default();
            sessions.reply(
                *bridge,
                server_message::Message::DeviceCommand(DeviceCommand {
                    command_id,
                    local_id: local_id.clone(),
                    action: request.action,
                    arguments: request.arguments,
                    requester_per_world_id: requester,
                }),
            );
        }
        components::RiskClass::Gated => sessions.reply(
            session,
            server_message::Message::ActionResult(ActionResult {
                request_id: request.request_id,
                status: ActionStatus::PendingApproval.into(),
                reason: "waiting for the owner's approval receipt (not available in v0)".to_owned(),
                approval_reference: format!("device-{}/{}", request.target, set.function),
                ..default()
            }),
        ),
        components::RiskClass::OnSiteOperator => {
            refuse(ActionStatus::Rejected, "this function needs an on-site operator")
        }
        components::RiskClass::Unspecified => refuse(ActionStatus::Rejected, "this device has no such function"),
        components::RiskClass::ReadOnly | components::RiskClass::Forbidden => {
            refuse(ActionStatus::Rejected, "the owner has not opened this function")
        }
    }
}

/// A bridge that does not answer in time: the outcome is unknown (never
/// retried blindly).
fn expire_commands(time: Res<Time>, sessions: Res<Sessions>, mut pending: ResMut<PendingCommands>) {
    let now = time.elapsed();
    pending.0.retain(|_, command| {
        if command.deadline > now {
            return true;
        }
        let reason = "the bridge did not answer in time: reconcile, do not retry blindly";
        sessions.reply(command.requester, result(command.request_id, ActionStatus::Unknown, reason));
        false
    });
}

fn result(request_id: u64, status: ActionStatus, reason: &str) -> server_message::Message {
    server_message::Message::ActionResult(ActionResult {
        request_id,
        status: status.into(),
        reason: reason.to_owned(),
        ..default()
    })
}

/// A device's components without its transform, which travels separately.
fn discrete(components: &BTreeMap<u32, Vec<u8>>) -> BTreeMap<u32, Vec<u8>> {
    components.iter().filter(|(t, _)| **t != schema::TRANSFORM).map(|(t, v)| (*t, v.clone())).collect()
}

fn device_transform(components: &BTreeMap<u32, Vec<u8>>) -> Transform {
    components
        .get(&schema::TRANSFORM)
        .and_then(|bytes| components::Transform::decode(bytes.as_slice()).ok())
        .map_or_else(Transform::default, |t| transform_from_proto(&t))
}

/// Compute the normal bandwidth and visibility selection once, then preserve
/// discrete-before-state delivery. Only negotiated recipients need an index.
#[derive(Resource, Default)]
struct PreparedState {
    packets: Vec<ToGateway>,
    transforms: HashMap<u64, std::collections::HashSet<u64>>,
}
impl PreparedState {
    fn push(&mut self, members: &HashMap<u64, Member>, packet: ToGateway) {
        let (only, state) = match &packet {
            ToGateway::Send { session, message } => (Some(*session), message),
            ToGateway::Broadcast { message } => (None, message),
            _ => {
                self.packets.push(packet);
                return;
            }
        };
        if let Some(server_message::Message::State(s)) = &state.message {
            let mut record = |id| {
                self.transforms.entry(id).or_default().extend(
                    s.values
                        .iter()
                        .filter(|v| v.component.as_ref().is_some_and(|c| c.r#type == schema::TRANSFORM))
                        .map(|v| v.entity),
                );
            };
            if let Some(id) = only {
                if members[&id].projected_transform_source != 0 {
                    record(id);
                }
            } else {
                for (&id, member) in members {
                    if member.projected_transform_source != 0 {
                        record(id);
                    }
                }
            }
        }
        self.packets.push(packet);
    }
}
fn send_prepared_state(sessions: Res<Sessions>, mut prepared: ResMut<PreparedState>) {
    for packet in prepared.packets.drain(..) {
        let _ = sessions.gateway.send(packet);
    }
    prepared.transforms.clear();
}
type SpatialPacing<'w> = (
    Option<Res<'w, crate::world::VolatileBandwidth>>,
    Option<Res<'w, crate::world::BackgroundVolatile>>,
    Option<Res<'w, crate::world::RemoteVolatileProjection>>,
);

fn prepare_state(
    mut prepared: ResMut<PreparedState>,
    (tick, keyframe): (Res<Tick>, Res<Keyframe>),
    mut sessions: ResMut<Sessions>,
    replicated: Query<Moving>,
    index: Res<Index>,
    (bandwidth, background, projection): SpatialPacing<'_>,
    anchors: Res<InterestAnchors>,
) {
    let begin = tracing::enabled!(target: "osage_update_stages", tracing::Level::TRACE).then(now_us);
    if sessions.members.is_empty() {
        return;
    }
    if let Some(bandwidth) = bandwidth
        && sessions.spatial.is_some()
    {
        state_budget::publish(
            &mut prepared,
            &mut sessions,
            &replicated,
            &index,
            &anchors,
            (tick.0, keyframe.0),
            (bandwidth.0.get(), background.map(|kind| kind.0), projection.as_deref()),
        );
        return;
    }
    let all = tick.0.is_multiple_of(keyframe.0);
    let mut values = Vec::new();
    for (id, transform, volatile, refresh) in &replicated {
        if all || transform.is_changed() || due(tick.0, id.0, refresh) {
            let value = transform_to_proto(&transform).encode_to_vec();
            values.push(EntityComponent { entity: id.0, component: Some(wire(schema::TRANSFORM, value)) });
        }
        if let Some(volatile) = volatile.filter(|v| all || v.is_changed()) {
            for (type_id, value) in &volatile.0 {
                values.push(EntityComponent { entity: id.0, component: Some(wire(*type_id, value.clone())) });
            }
        }
    }
    if values.is_empty() {
        return;
    }
    let state = StateDatagram { tick: tick.0, server_time_us: now_us(), values };
    let prepared_us = state.server_time_us;
    if let Some(scope) = &sessions.spatial {
        let mut changes: HashMap<u64, Vec<&EntityComponent>> = HashMap::new();
        for value in &state.values {
            changes.entry(value.entity).or_default().push(value);
        }
        for (&session, view) in &scope.views {
            let ordered = || view.continuing_ids().filter_map(|id| changes.get(id)).flatten();
            let is_transform =
                |v: &&&EntityComponent| v.component.as_ref().is_some_and(|c| c.r#type == schema::TRANSFORM);
            let values: Vec<_> = ordered()
                .filter(is_transform)
                .chain(ordered().filter(|v| !is_transform(v)))
                .map(|v| (*v).clone())
                .collect();
            if values.is_empty() {
                continue;
            }
            let state = StateDatagram { tick: state.tick, server_time_us: state.server_time_us, values };
            if sessions.members[&session].snapshot_tick_floor {
                prepared.push(
                    &sessions.members,
                    ToGateway::Send {
                        session,
                        message: ServerMessage { message: Some(server_message::Message::State(state)) },
                    },
                );
            } else {
                prepared.packets.push(ToGateway::SendReliableState { session, state });
            }
        }
    } else {
        prepared.push(
            &sessions.members,
            ToGateway::Broadcast { message: ServerMessage { message: Some(server_message::Message::State(state)) } },
        );
    }
    if let Some(begin_us) = begin {
        tracing::trace!(target: "osage_update_stages", stage = "state", tick = tick.0,
            begin_us, prepared_us, end_us = now_us());
    }
}

fn enter(
    id: u64,
    transform: &Transform,
    discrete: Option<&Discrete>,
    volatile: Option<&Volatile>,
    snapshot_tick: u64,
) -> ServerMessage {
    let mut components = vec![wire(schema::TRANSFORM, transform_to_proto(transform).encode_to_vec())];
    for values in [discrete.map(|d| &d.0), volatile.map(|v| &v.0)].into_iter().flatten() {
        components.extend(values.iter().map(|(type_id, value)| wire(*type_id, value.clone())));
    }
    ServerMessage {
        message: Some(server_message::Message::EntityEnter(EntityEnter {
            entity: id,
            components,
            snapshot_tick: Some(snapshot_tick),
        })),
    }
}

fn component_changed(id: u64, type_id: u32, value: Vec<u8>, removed: bool) -> ServerMessage {
    ServerMessage {
        message: Some(server_message::Message::ComponentChanged(ComponentChanged {
            entity: id,
            component: Some(wire(type_id, value)),
            removed,
            projects_transform: false,
        })),
    }
}

fn leave(id: u64, reason: LeaveReason) -> ServerMessage {
    ServerMessage {
        message: Some(server_message::Message::EntityLeave(EntityLeave { entity: id, reason: reason.into() })),
    }
}

fn wire(type_id: u32, value: Vec<u8>) -> WireComponent {
    WireComponent { r#type: type_id, value }
}

#[cfg(test)]
mod tests {
    use osage_proto::v0::Role;
    use tokio::sync::mpsc::UnboundedReceiver;

    use super::*;
    use crate::{demo::DemoWorld, world::Harness};

    fn entered(messages: &mut UnboundedReceiver<ServerMessage>) -> Vec<u64> {
        let mut entered: Vec<u64> = std::iter::from_fn(|| messages.try_recv().ok())
            .filter_map(|m| match m.message {
                Some(server_message::Message::EntityEnter(enter)) => Some(enter.entity),
                _ => None,
            })
            .collect();
        entered.sort();
        entered
    }

    #[test]
    fn projection_preserves_transformless_discrete_updates_and_other_members_tick_groups() {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let member = |group, source| Member {
            controller: Default::default(),
            kind: Kind::Human,
            role: Role::Observer,
            owner: String::new(),
            snapshot_tick_floor: true,
            state_identity_defaults: false,
            persistent_identity: false,
            tick_group_component: group,
            projected_transform_source: source,
        };
        let source = 500;
        let mut app = App::new();
        app.insert_resource(Sessions {
            members: HashMap::from([(1, member(None, source)), (2, member(Some(source), 0)), (3, member(None, 0))]),
            spatial: None,
            gateway: tx,
        })
        .insert_resource(Tick(8))
        .insert_resource(TracedComponent(None, None))
        .insert_resource(PreparedState {
            transforms: HashMap::from([(1, [41, 42].into_iter().collect())]),
            ..Default::default()
        })
        .insert_resource(TickGrouping(
            source,
            crate::IndependentPairing {
                component: "display/1",
                identify: |bytes| {
                    let (_, p) = osage_proto::projection::decode(bytes)?;
                    Some(if p.translation?.x == 0. {
                        crate::PublicationPart::First { epoch: 1, revision: 8 }
                    } else {
                        crate::PublicationPart::Second { epoch: 1, revision: 8 }
                    })
                },
            },
        ))
        .add_systems(Update, publish_changes);
        for (id, x) in [(41, 0.), (42, 1.)] {
            let t = Transform::from_xyz(x, 0., 0.);
            let sample = components::TimedTransform { tick: 8, complete: true, pose: Some(transform_to_proto(&t)) };
            app.world_mut().spawn((
                Replicated(id),
                t,
                crate::world::MirrorTransformSource(source),
                Discrete(BTreeMap::from([(source, sample.encode_to_vec())])),
                DiscreteSent::default(),
            ));
        }
        app.world_mut().spawn((Replicated(45), Discrete(BTreeMap::from([(90, vec![9])])), DiscreteSent::default()));
        app.update();
        let mut marked = Vec::new();
        let mut ordinary = Vec::new();
        let mut groups = 0;
        let mut transformless = 0;
        while let Ok(message) = rx.try_recv() {
            match message {
                ToGateway::Send { session, message } => {
                    let Some(server_message::Message::ComponentChanged(c)) = message.message else {
                        panic!("unexpected message")
                    };
                    if session == 1 {
                        assert!(c.projects_transform);
                        marked.push(c.entity);
                    } else {
                        assert_eq!(session, 3);
                        assert!(!c.projects_transform);
                        ordinary.push(c.entity);
                    }
                }
                ToGateway::SendPair { session: 2, tick: 8, first, second } => {
                    for (packet, id) in [(first, 41), (second, 42)] {
                        let Some(server_message::Message::ComponentChanged(c)) = packet.message else {
                            panic!("missing group member")
                        };
                        assert_eq!(c.entity, id);
                        assert!(!c.projects_transform);
                    }
                    groups += 1;
                }
                ToGateway::Broadcast { message } => {
                    assert!(
                        matches!(message.message,Some(server_message::Message::ComponentChanged(c)) if c.entity==45)
                    );
                    transformless += 1;
                }
                other => panic!("unexpected {other:?}"),
            }
        }
        assert_eq!((marked, ordinary, groups, transformless), (vec![41, 42], vec![41, 42], 1, 1));
    }

    /// Found by a flaky end-to-end test: inputs handled in the same tick did
    /// not see the avatars spawned earlier in that tick.
    #[test]
    fn inputs_of_one_tick_see_the_avatars_spawned_in_it() {
        let mut region = Harness::new(DemoWorld, 30);
        let (_, mut alice) = region.join(SessionKind::Human, Role::Player, "guest-1");
        let (_, mut bob) = region.join(SessionKind::Human, Role::Player, "guest-2");
        let (carol, _) = region.join(SessionKind::Human, Role::Player, "guest-3");
        region.leave(carol);
        region.run(2);

        let seen_by_alice = entered(&mut alice);
        let seen_by_bob = entered(&mut bob);
        assert_eq!(seen_by_alice, seen_by_bob, "alice and bob see the same entities");
        assert_eq!(seen_by_alice.len(), 3, "the cube and two avatars: {seen_by_alice:?}");
        let app = &mut region.app;
        let avatars = app.world_mut().query::<&Owner>().iter(app.world()).map(|o| o.0).collect::<Vec<_>>();
        assert_eq!(avatars.len(), 2, "carol's avatar left with her: {avatars:?}");
    }

    /// The link's order (D-037): a session that joins late is told about
    /// each entity once, by its snapshot, and not again by a broadcast from
    /// before it joined.
    #[test]
    fn a_late_session_is_told_about_each_entity_once() {
        let mut region = Harness::new(DemoWorld, 30);
        let (_, mut alice) = region.join(SessionKind::Human, Role::Player, "guest-1");
        region.run(3);
        let (_, mut bob) = region.join(SessionKind::Human, Role::Player, "guest-2");
        region.run(3);

        let seen_by_bob = entered(&mut bob);
        let mut once = seen_by_bob.clone();
        once.dedup();
        assert_eq!(seen_by_bob, once, "no entity entered twice: {seen_by_bob:?}");
        assert_eq!(seen_by_bob.len(), 3, "the cube and two avatars: {seen_by_bob:?}");
        assert_eq!(entered(&mut alice).len(), 3, "alice saw bob arrive");
    }
}
