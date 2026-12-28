// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The world's connection: the walker's strolls go to the server, which
//! moves it with the same steps the client took; the other walkers come
//! back, drawn as people; the world tells where its server of light is.

use std::{collections::HashMap, thread};

use bevy::prelude::*;
use crossbeam_channel::{Receiver, Sender};
use osage_sdk::{
    World, WorldEvent, components, connect, hello, intent, types,
    v0::{Role, ServerMessage, Tier, Welcome, client_message},
};
use osage_world_paris::{proto, types as paris};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};

use crate::{
    Options,
    light::{LightServer, WalkerId},
    remote_motion::RemoteMotion,
    walker::Me,
};

/// Strolls are sent this often, seconds.
const PERIOD: f32 = 0.05;
/// The server's place for the walker is taken over the client's beyond this, m.
const PARTED: f32 = 1.0;

#[cfg(feature = "road-audio")]
pub(crate) mod audio;
#[cfg(feature = "road-animation")]
pub(crate) mod contacts;
#[cfg(feature = "road-animation")]
mod physical;
#[cfg(feature = "road-animation")]
pub(crate) mod recovery;

pub struct NetPlugin;

impl Plugin for NetPlugin {
    fn build(&self, app: &mut App) {
        #[cfg(feature = "road-animation")]
        physical::install(app);
        #[cfg(feature = "road-animation")]
        if !app.world().contains_resource::<crate::ride::Ride>() {
            let options = app.world().resource::<Options>();
            if options.shot.is_none() && options.film.is_none() {
                app.init_resource::<recovery::Recovery>()
                    .add_systems(Update, select_recovery.after(replicate).before(crate::walker::Walking));
            }
        }
        app.init_resource::<crate::walk_clock::WalkClock>()
            .init_resource::<Replica>()
            .add_systems(Startup, start)
            .add_systems(
                Update,
                (replicate.before(crate::walker::Walking), stroll.after(crate::walker::Walking), others).chain(),
            );
    }
}

#[cfg(feature = "road-animation")]
fn select_recovery(
    keys: Res<ButtonInput<KeyCode>>,
    replica: Res<Replica>,
    me: Res<Me>,
    placed: Res<crate::street::Placed>,
    mut camera: ResMut<recovery::Recovery>,
) {
    use recovery::Request;
    let request = if !placed.ready
        || keys.any_pressed([KeyCode::ArrowUp, KeyCode::ArrowDown, KeyCode::ArrowLeft, KeyCode::ArrowRight])
    {
        Request::Cancel
    } else if keys.just_pressed(KeyCode::KeyR) {
        Request::Toggle
    } else {
        Request::Keep
    };
    camera.update(request, replica.world.as_ref(), replica.people.keys().copied(), me.feet);
}

enum Net {
    Welcome(Box<Welcome>, osage_sdk::Transport),
    Message {
        message: Box<ServerMessage>,
        #[cfg(feature = "road-animation")]
        received: std::time::Instant,
    },
    Closed(String),
}

impl Net {
    fn received(message: ServerMessage) -> Self {
        Self::Message {
            message: Box::new(message),
            #[cfg(feature = "road-animation")]
            received: std::time::Instant::now(),
        }
    }
}

#[derive(Resource)]
struct Link {
    inbox: Receiver<Net>,
    outbox: UnboundedSender<client_message::Message>,
    host: String,
}

#[derive(Resource, Default)]
struct Replica {
    world: Option<World>,
    me: String,
    sequence: u64,
    since: f32,
    remote: RemoteMotion,
    /// The other walkers' people, by entity.
    people: HashMap<u64, Entity>,
}

fn start(
    ride: Option<Res<crate::ride::Ride>>,
    mut commands: Commands,
    options: Res<Options>,
    clock: Res<crate::walk_clock::WalkClock>,
    grid: Res<crate::walker::Grid>,
    trace: Option<Res<crate::walk_trace::WalkTrace>>,
) {
    let Some(url) = options.server.clone() else { return };
    let observer = ride.is_some();
    let host = url
        .trim_start_matches("ws://")
        .trim_start_matches("wss://")
        .split([':', '/'])
        .next()
        .unwrap_or("127.0.0.1")
        .to_owned();
    let (tx, rx) = crossbeam_channel::unbounded();
    let (out_tx, out_rx) = tokio::sync::mpsc::unbounded_channel();
    let clock = clock.clone();
    let grid = grid.0.clone();
    let trace = trace.map(|t| t.clone());
    thread::Builder::new()
        .name("paris-net".to_owned())
        .spawn(move || network(url, tx, out_rx, clock, grid, trace, observer))
        .expect("the network thread");
    commands.insert_resource(Link { inbox: rx, outbox: out_tx, host });
}

fn network(
    url: String,
    tx: Sender<Net>,
    mut outbox: UnboundedReceiver<client_message::Message>,
    clock: crate::walk_clock::WalkClock,
    grid: std::sync::Arc<osage_world_paris::walk::Walk>,
    trace: Option<crate::walk_trace::WalkTrace>,
    observer: bool,
) {
    let runtime = tokio::runtime::Runtime::new().expect("the network runtime");
    runtime.block_on(async move {
        let mut hello = hello(
            "osage-paris",
            env!("CARGO_PKG_VERSION"),
            if observer { Role::Observer } else { Role::Player },
            Tier::T3High,
        );
        hello.capabilities.as_mut().unwrap().state_identity_defaults = true;
        let session = match connect(&url, hello).await {
            Ok(session) => session,
            Err(error) => return drop(tx.send(Net::Closed(error.to_string()))),
        };
        let (welcome, mut sender, mut receiver) = session.split();
        let _ = tx.send(Net::Welcome(Box::new(welcome), sender.transport()));
        // Count fixed deadlines on one monotonic clock. Feeding wake-to-wake
        // jitter into another accumulator can defer a due input one extra tick.
        let period = std::time::Duration::from_secs_f64(f64::from(osage_world_paris::walk_steps::DT));
        let origin = tokio::time::Instant::now();
        let mut timer = tokio::time::interval_at(origin + period, period);
        timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut previous = 0;
        loop {
            tokio::select! {
                _ = timer.tick(), if !observer => {
                    let due = origin.elapsed().as_nanos() / period.as_nanos();
                    let steps = (due - previous).min(6) as u8;
                    previous = due;
                    if let Some(message) = clock.tick(&grid, steps, trace.as_ref())
                        && let Err(error) = sender.send(message).await {
                        return drop(tx.send(Net::Closed(error.to_string())));
                    }
                }
                message = receiver.next_message() => match message {
                    Some(Ok(message)) => {
                        if !observer {clock.receive(&grid, &message);}
                        if tx.send(Net::received(message)).is_err() {
                            return;
                        }
                    }
                    Some(Err(error)) => return drop(tx.send(Net::Closed(error.to_string()))),
                    None => return drop(tx.send(Net::Closed("the connection closed".to_owned()))),
                },
                Some(message) = outbox.recv(), if !observer => {
                    if let Err(error) = sender.send(message).await {
                        return drop(tx.send(Net::Closed(error.to_string())));
                    }
                }
            }
        }
    });
}

fn to_bevy(t: Option<components::Transform>) -> Transform {
    let Some(t) = t else { return Transform::default() };
    let v = |v: Option<osage_sdk::math::Vec3>| v.map_or(Vec3::ZERO, |v| Vec3::new(v.x, v.y, v.z));
    Transform {
        translation: v(t.translation),
        rotation: t.rotation.map_or(Quat::IDENTITY, |q| Quat::from_xyzw(q.x, q.y, q.z, q.w)),
        scale: Vec3::ONE,
    }
}

/// Keep accepted transforms as they arrive, including multiple packets in one render frame.
fn buffer_remote(
    world: &World,
    identity: &str,
    remote: &mut RemoteMotion,
    event: &WorldEvent,
    message: &ServerMessage,
    state: Option<(u64, f64)>,
) {
    use osage_sdk::v0::server_message::Message;
    let id = match event {
        WorldEvent::Entered(id) => *id,
        WorldEvent::Changed { entity, type_name } if type_name == types::TRANSFORM => *entity,
        _ => return,
    };
    if world.get::<proto::Walker>(id, paris::WALKER).is_none()
        || world.get::<components::Controller>(id, types::CONTROLLER).is_some_and(|c| c.per_world_id == identity)
    {
        remote.leave(id);
        return;
    }
    let Some(pose) = world.get(id, types::TRANSFORM) else {
        remote.leave(id);
        return;
    };
    let pose = to_bevy(Some(pose));
    if let Some((tick, stamp)) = state {
        remote.push(id, tick, stamp, pose);
    } else {
        let floor = match &message.message {
            Some(Message::EntityEnter(e)) => e.snapshot_tick,
            _ => None,
        };
        remote.enter(id, floor, pose);
    }
}

#[allow(clippy::too_many_arguments)]
fn replicate(
    mut ride: Option<ResMut<crate::ride::Ride>>,
    #[cfg(feature = "road-animation")] mut listener: Option<ResMut<contacts::Listener>>,
    mut commands: Commands,
    presentation_time: Res<Time<Real>>,
    link: Option<Res<Link>>,
    mut replica: ResMut<Replica>,
    mut light: ResMut<LightServer>,
    mut walker: ResMut<WalkerId>,
    mut me: ResMut<Me>,
    clock: Res<crate::walk_clock::WalkClock>,
    trace: Option<Res<crate::walk_trace::WalkTrace>>,
) {
    let Some(link) = link else { return };
    let replica = &mut *replica;
    for net in link.inbox.try_iter() {
        match net {
            Net::Welcome(welcome, transport) => {
                if let Some(ride) = ride.as_mut() {
                    ride.clear();
                }
                let tick_hz = welcome.world.as_ref().map_or(30, |w| w.tick_rate_hz);
                #[cfg(feature = "road-animation")]
                if let Some(listener) = listener.as_mut() {
                    listener.welcome(tick_hz);
                }
                if let Some(trace) = trace.as_ref() {
                    trace.row(serde_json::json!({"transport":format!("{transport:?}")}));
                }
                walker.0 = None;
                clock.clear();
                me.network_input = None;
                replica.me = welcome.identity.clone().unwrap_or_default().per_world_id;
                for (_, actor) in replica.people.drain() {
                    commands.entity(actor).despawn();
                }
                replica.remote = RemoteMotion::new(tick_hz);
                replica.world = Some(World::new(&welcome));
                info!("paris: in the world as {}", replica.me);
            }
            Net::Closed(reason) => {
                if let Some(ride) = ride.as_mut() {
                    ride.clear();
                }
                #[cfg(feature = "road-animation")]
                if let Some(listener) = listener.as_mut() {
                    listener.reset();
                }
                warn!("paris: disconnected: {reason}");
                for (_, actor) in replica.people.drain() {
                    commands.entity(actor).despawn();
                }
                replica.remote = RemoteMotion::default();
                replica.world = None;
                walker.0 = None;
                clock.clear();
                me.network_input = None;
            }
            Net::Message {
                message,
                #[cfg(feature = "road-animation")]
                received,
            } => {
                let Some(world) = replica.world.as_mut() else { continue };
                use osage_sdk::v0::server_message::Message;
                let state = match &message.message {
                    Some(Message::State(s)) => Some((
                        s.tick,
                        replica.remote.observe(s.tick, s.server_time_us, presentation_time.elapsed_secs_f64()),
                    )),
                    _ => None,
                };
                let mut certified = Vec::new();
                for event in world.apply(&message) {
                    if state.is_some()
                        && let WorldEvent::Changed { entity, type_name } = &event
                        && type_name == paris::WALK_POSE
                        && let Some(pose) = world.get::<proto::WalkPose>(*entity, paris::WALK_POSE)
                        && pose.current_translation
                        && world.get::<proto::Walker>(*entity, paris::WALKER).is_some()
                        && world
                            .get::<components::Controller>(*entity, types::CONTROLLER)
                            .is_none_or(|c| c.per_world_id != replica.me)
                    {
                        certified.push((*entity, pose));
                    }
                    if let Some(ride) = ride.as_mut() {
                        ride.observe(world, &event);
                    }
                    #[cfg(feature = "road-animation")]
                    if let Some(listener) = listener.as_mut() {
                        listener.observe(world, &event, received);
                        let tick = match &message.message {
                            Some(Message::EntityEnter(entry)) => entry.snapshot_tick,
                            _ => state.map(|(tick, _)| tick),
                        };
                        listener.walk(world, &event, &replica.me, tick, me.eyes(), received);
                    }
                    if let WorldEvent::Left(id) = &event {
                        replica.remote.leave(*id);
                        if let Some(actor) = replica.people.remove(id) {
                            commands.entity(actor).despawn();
                        }
                    } else {
                        buffer_remote(world, &replica.me, &mut replica.remote, &event, &message, state);
                    }
                    if let WorldEvent::Left(entity) = event
                        && walker.0 == Some(entity)
                    {
                        walker.0 = None;
                        clock.clear();
                        me.network_input = None;
                    }
                    if let Some(trace) = trace.as_ref() {
                        match &event {
                            WorldEvent::Entered(id) => {
                                if let Some(about) = world.get::<proto::World>(*id, paris::WORLD) {
                                    trace.row(serde_json::json!({"manifest":about.manifest_sha256}));
                                }
                            }
                            WorldEvent::Changed { entity, type_name }
                                if walker.0 == Some(*entity) && type_name == paris::WALK_POSE =>
                            {
                                if let Some(osage_sdk::v0::server_message::Message::State(state)) = &message.message
                                    && let Some(pose) = world.get::<proto::WalkPose>(*entity, paris::WALK_POSE)
                                {
                                    trace.row(serde_json::json!({"server":state.server_time_us,"entity":entity,"input":pose.applied,"feet":[pose.x,pose.y,pose.z]}));
                                }
                            }
                            _ => {}
                        }
                    }
                    if let WorldEvent::Entered(entity) = event
                        && let Some(about) = world.get::<proto::World>(entity, paris::WORLD)
                        && about.light_port != 0
                    {
                        light.0 = Some(format!("{}:{}", link.host, about.light_port));
                        info!("paris: light from {}", light.0.as_deref().unwrap_or(""));
                    }
                }
                // A State may list its WalkPose before its Transform.
                if let Some((tick, stamp)) = state {
                    for (id, p) in certified {
                        replica.remote.certified(id, tick, stamp, p.applied, Vec3::new(p.x, p.y, p.z));
                    }
                }
            }
        }
    }
    let Some(world) = replica.world.as_ref() else { return };
    if ride.is_some() {
        return;
    }
    if let Some(mine) = world.controlled_by(&replica.me) {
        if walker.0 != Some(mine) {
            walker.0 = Some(mine);
            // Where the server put the walker on arrival.
            me.feet = to_bevy(world.get(mine, types::TRANSFORM)).translation;
            if let (Some(steps), Some(pose)) = (world.types().id(paris::WALK_STEPS), world.types().id(paris::WALK_POSE))
            {
                let applied = world.get::<proto::WalkPose>(mine, paris::WALK_POSE).map_or(0, |p| p.applied);
                clock.grant(mine, steps, pose, applied, me.feet, me.stride);
                me.network_input = Some(applied);
            }
        } else if me.network_input.is_none() {
            let there = to_bevy(world.get(mine, types::TRANSFORM)).translation;
            if there.distance(me.feet) > PARTED {
                me.feet = there;
            }
        }
    } else {
        walker.0 = None;
        clock.clear();
        me.network_input = None;
    }
}

fn stroll(
    ride: Option<Res<crate::ride::Ride>>,
    time: Res<Time>,
    link: Option<Res<Link>>,
    me: Res<Me>,
    mut replica: ResMut<Replica>,
) {
    let Some(link) = link else { return };
    if ride.is_some() || me.network_input.is_some() {
        return;
    }
    replica.since += time.delta_secs();
    if replica.since < PERIOD {
        return;
    }
    replica.since = 0.0;
    let Some(world) = replica.world.as_ref() else { return };
    let (Some(mine), Some(type_id)) = (world.controlled_by(&replica.me), world.types().id(paris::STROLL)) else {
        return;
    };
    replica.sequence += 1;
    let s = me.stride;
    let value = proto::Stroll { forward: s.forward, right: s.right, heading: s.heading, run: s.run };
    let _ = link.outbox.send(intent(replica.sequence, mine, type_id, &value));
}

/// Apply the sampled presentation pose and match the feet to the horizontal
/// distance it actually travelled during this frame. Turning and height corrections
/// alone leave a walker idle.
fn advance_walker(
    place: &mut Transform,
    target: Transform,
    dt: f32,
    previous_pace: f32,
) -> (osage_humans::Move, f32, osage_humans::StrideHeading) {
    use osage_humans::Move;
    let previous = place.translation;
    place.translation = target.translation;
    place.rotation = target.rotation * Quat::from_rotation_y(std::f32::consts::PI);
    let velocity = (place.translation - previous).xz() / dt;
    let speed = velocity.length();
    let act = if speed > 2.5 {
        Move::JOG
    } else if speed > 0.2 {
        Move::WALK
    } else {
        Move::IDLE
    };
    let Some(unit_speed) = act.ground_speed_m_s() else { return (act, 1., Default::default()) };
    let (heading, signed_speed) = osage_humans::StrideHeading::from_velocity(place.rotation, velocity, previous_pace);
    (act, signed_speed / unit_speed, heading)
}

type WalkerCamera = (With<osage_render::OsageCamera>, Without<osage_humans::Human>);

/// The other walkers, as people walking where the server says.
fn others(
    mut commands: Commands,
    mut replica: ResMut<Replica>,
    mut places: Query<(
        &mut Transform,
        &mut osage_humans::Human,
        &mut osage_humans::StrideHeading,
        Has<osage_humans::PlannedHumanSteps>,
    )>,
    cameras: Query<(&Camera, &Projection, &Transform), WalkerCamera>,
    time: Res<Time<Real>>,
) {
    let Some(world) = replica.world.as_ref() else { return };
    let mine = world.controlled_by(&replica.me);
    let walkers: Vec<(u64, Transform, u64)> = world
        .entities()
        .filter(|&e| Some(e) != mine)
        .filter_map(|e| {
            let walker = world.get::<proto::Walker>(e, paris::WALKER)?;
            let pose = replica
                .remote
                .at(e, time.elapsed_secs_f64())
                .or_else(|| world.get(e, types::TRANSFORM).map(|t| to_bevy(Some(t))))?;
            Some((e, pose, walker.look))
        })
        .collect();
    let present: std::collections::HashSet<u64> = walkers.iter().map(|w| w.0).collect();
    let gone: Vec<u64> = replica.people.keys().filter(|e| !present.contains(e)).copied().collect();
    for e in gone {
        if let Some(entity) = replica.people.remove(&e) {
            commands.entity(entity).despawn();
        }
    }
    let view = cameras.single().ok().and_then(|(camera, projection, transform)| {
        let Projection::Perspective(p) = projection else { return None };
        let height = camera.physical_viewport_size()?.y;
        osage_objects::DetailView::new(
            transform.translation.as_dvec3(),
            transform.forward().as_dvec3(),
            p.fov.into(),
            height,
            p.near.into(),
        )
    });
    let dt = time.delta_secs();
    for (e, target, look) in walkers {
        match replica.people.get(&e) {
            Some(&entity) => {
                if let Ok((mut place, mut human, mut stride, planned)) = places.get_mut(entity) {
                    if dt > 0.0 {
                        let (act, pace, heading) = advance_walker(&mut place, target, dt, human.pace);
                        stride.set_if_neq(heading);
                        if human.act != act || human.pace != pace {
                            human.act = act;
                            human.pace = pace;
                        }
                    }
                    crate::foot_detail::update(&mut commands, entity, view, place.translation, planned);
                }
            }
            None => {
                let pick = |n: u64, k: u64| ((look.wrapping_mul(2_654_435_761).wrapping_add(k * 97)) >> 7) % n;
                let palette = [
                    Color::srgb(0.12, 0.16, 0.28),
                    Color::srgb(0.55, 0.12, 0.14),
                    Color::srgb(0.85, 0.82, 0.74),
                    Color::srgb(0.18, 0.32, 0.22),
                    Color::srgb(0.08, 0.08, 0.09),
                ];
                let human = osage_humans::Human {
                    body: if pick(2, 1) == 0 { osage_humans::Body::Man } else { osage_humans::Body::Woman },
                    tone: if pick(2, 2) == 0 { osage_humans::Tone::Light } else { osage_humans::Tone::Dark },
                    hair: Some(osage_humans::Hair::ALL[pick(5, 3) as usize]),
                    hair_colour: Color::srgb(0.12, 0.08, 0.05),
                    outfit: osage_humans::Outfit {
                        top: palette[pick(5, 4) as usize],
                        bottom: Color::srgb(0.15, 0.16, 0.2),
                        shoes: Color::srgb(0.06, 0.05, 0.05),
                    },
                    act: osage_humans::Move::IDLE,
                    pace: 1.0,
                    phase: pick(100, 5) as f32 / 100.0,
                };
                let place =
                    Transform { rotation: target.rotation * Quat::from_rotation_y(std::f32::consts::PI), ..target };
                let entity = commands.spawn((human, place, osage_humans::StrideHeading::default())).id();
                crate::foot_detail::update(&mut commands, entity, view, place.translation, false);
                replica.people.insert(e, entity);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_humans::Move;

    #[test]
    fn remote_steps_follow_the_distance_displayed_between_snapshots() {
        for hz in [30, 60, 120] {
            for packet_hz in [15, 30] {
                for (speed, expected) in [(1.4, Move::WALK), (-1.4, Move::WALK), (4., Move::JOG), (-4., Move::JOG)] {
                    let dt = 1.0 / hz as f32;
                    let mut place = Transform::IDENTITY;
                    let mut track = RemoteMotion::new(packet_hz);
                    for frame in 1..=3 * hz {
                        let packet = frame * packet_hz / hz;
                        let target = Transform::from_xyz(0., 0., speed * packet as f32 / packet_hz as f32)
                            .with_rotation(Quat::from_rotation_y(std::f32::consts::PI));
                        let stamp = packet as f64 / f64::from(packet_hz);
                        track.observe(packet.into(), (stamp * 1e6).round() as u64, f64::from(frame) / f64::from(hz));
                        track.push(17, packet.into(), stamp, target);
                        let target = track.at(17, f64::from(frame) / f64::from(hz)).unwrap();
                        let before = place.translation;
                        let (act, pace, _) = advance_walker(&mut place, target, dt, 1.);
                        if frame > hz {
                            assert_eq!(act, expected);
                            let stride = act.ground_speed_m_s().unwrap() * pace * dt;
                            assert!((stride - (place.translation.z - before.z)).abs() < 1e-6);
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn the_same_gait_can_back_up_hold_its_direction_sideways_and_go_forward_again() {
        for yaw in [0., 0.7, std::f32::consts::PI] {
            let rotation = Quat::from_rotation_y(yaw);
            let mut place = Transform::IDENTITY;
            let mut pace = 1.;
            for (local, sign) in
                [(Vec3::Z, -1.), (Vec3::new(1., 0., -0.05), -1.), (Vec3::NEG_Z, 1.), (Vec3::new(1., 0., 0.05), 1.)]
            {
                let target = Transform::from_translation(place.translation + rotation * local).with_rotation(rotation);
                let before = place.translation;
                let (gait, next, _) = advance_walker(&mut place, target, 0.05, pace);
                assert_eq!(gait, Move::JOG);
                let distance = before.distance(place.translation);
                assert!((next * gait.ground_speed_m_s().unwrap() * 0.05 - sign * distance).abs() < 1e-5);
                pace = next;
            }
        }
    }

    #[test]
    fn a_pure_height_or_heading_change_keeps_the_idle_clip_at_its_own_pace() {
        let target = Transform::from_xyz(0., 0.3, 0.).with_rotation(Quat::from_rotation_y(0.5));
        let mut place = Transform::IDENTITY;
        assert_eq!(advance_walker(&mut place, target, 1. / 60., -1.), (Move::IDLE, 1., Default::default()));
        assert!(place.translation.y > 0.);
        assert_ne!(place.rotation, Quat::IDENTITY);
    }
}

#[cfg(test)]
mod remote_replay;
