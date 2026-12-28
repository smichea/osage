// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A visit-scoped receiver and one stereo source for the native output.
use super::contacts::{Listener, MAX_AGE};
use bevy::prelude::*;
use crossbeam_channel::{Receiver, Sender, bounded};
use osage_sdk::{World as Replica, WorldEvent};
use osage_sound::{
    contacts::{Bank, Contact, MovingSource, MovingStep, MovingSteps, SpeakerPath},
    engine::{BLOCK, RATE},
    space::vec3,
};
use osage_sound_voices::{Drive, Params, Voice, ambient::FootstepSurface, contact::Matter, road::Car};
use osage_world_paris::road_vehicle::impact::sound::StrikeEvent;
use osage_world_paris::{
    proto::{DoorState, RoadSound, RoadVehicle},
    road_vehicle::RoadSurface,
    road_vehicle::impact::animation::{
        acoustics::PassageGraph,
        replica::{PASSAGE, Passage},
    },
    types::{DOOR, ROAD_SOUND, ROAD_VEHICLE},
};
use std::{
    num::NonZero,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};

pub(crate) fn install<C: Component>(app: &mut App) -> anyhow::Result<rodio::MixerDeviceSink> {
    let sink = rodio::DeviceSinkBuilder::open_default_sink()?;
    let (listener, output) = channel();
    sink.mixer().add(output);
    app.insert_resource(listener).add_systems(PostUpdate, submit::<C>);
    Ok(sink)
}

struct Scheduled<T = Contact> {
    visit: u64,
    observed: Instant,
    voice: T,
}

struct PendingStep {
    observed: Instant,
    point: Vec3,
    speed: f32,
    number: Option<(u32, bool)>,
}

#[derive(Clone, Copy)]
struct Motor {
    entity: u64,
    tick: u64,
    point: Vec3,
    speed: f32,
    accel: f32,
    power: f32,
    wall: f32,
    wet: bool,
    received: Instant,
}

// One latest value. The audio thread never waits for the scene thread.
type MotorSlot = Arc<Mutex<Option<Scheduled<(Motor, SpeakerPath)>>>>;

struct Engine {
    slot: MotorSlot,
    params: [Params; 2],
    source: MovingSource,
    active: Option<(Motor, SpeakerPath)>,
    car: Option<Car>,
}

impl Engine {
    fn clear(&mut self) {
        self.car = None;
        self.active = None;
        self.source.clear();
    }

    fn mix(&mut self, visit: u64, out: &mut [[f32; 2]; BLOCK]) {
        let previous = self.active;
        if let Ok(slot) = self.slot.try_lock() {
            self.active = slot.as_ref().filter(|item| item.visit == visit).map(|item| item.voice);
        }
        let Some((motor, path)) = self.active.filter(|(m, _)| m.received.elapsed() <= MAX_AGE) else {
            self.clear();
            return;
        };
        if previous.is_some_and(|(m, _)| {
            m.entity != motor.entity
                || m.wet != motor.wet
                || m.tick > motor.tick
                || motor.received.saturating_duration_since(m.received) > MAX_AGE
        }) {
            self.car = None;
            self.source.clear();
        }
        let car = self.car.get_or_insert_with(|| Car::new(motor.entity as u32, &self.params[motor.wet as usize]));
        car.set_lateral_power_w(motor.power);
        car.set_wall_power_w(motor.wall);
        let mut samples = [0.; BLOCK];
        car.render(&Drive { speed: motor.speed, accel: motor.accel, ..default() }, &mut samples);
        self.source.mix(&samples, path, out);
    }
}

pub(super) struct Playback {
    visit: Arc<AtomicU64>,
    motor: Option<Motor>,
    slot: MotorSlot,
    passages: PassageGraph,
    pending: Vec<(Instant, StrikeEvent)>,
    sender: Sender<Scheduled>,
    steps: Vec<PendingStep>,
    sequence: u32,
    rendered: Arc<AtomicU64>,
    tracked: Vec<(u64, u32, Vec3)>,
    paths: Sender<Scheduled<(u32, SpeakerPath)>>,
    step_sender: Sender<Scheduled<MovingStep>>,
}

impl Playback {
    pub(super) fn reset(&mut self) {
        self.motor = None;
        *self.slot.lock().unwrap() = None;
        self.passages = PassageGraph::default();
        self.pending.clear();
        self.steps.clear();
        self.sequence = 0;
        self.tracked.clear();
        self.visit.fetch_add(1, Ordering::Release);
    }

    pub(super) fn observe_scene(&mut self, world: &Replica, event: &WorldEvent, received: Instant) {
        match event {
            WorldEvent::Entered(id) => self.observe_motor(world, *id, received),
            WorldEvent::Changed { entity, type_name } if type_name == ROAD_SOUND => {
                self.observe_motor(world, *entity, received);
                return;
            }
            WorldEvent::Left(id) if self.motor.is_some_and(|m| m.entity == *id) => {
                self.motor = None;
                *self.slot.lock().unwrap() = None;
            }
            _ => {}
        }
        let entity = match event {
            WorldEvent::Entered(id) => *id,
            WorldEvent::Changed { entity, type_name } if matches!(type_name.as_str(), PASSAGE | DOOR) => *entity,
            WorldEvent::Left(id) => {
                self.passages.remove(*id);
                return;
            }
            _ => return,
        };
        if let Some(p) = world.get::<Passage>(entity, PASSAGE)
            && let Some(state) = world.get::<DoorState>(entity, DOOR)
            && p.door_id == state.id
        {
            self.passages.replace(entity, &p, state.open);
        } else {
            self.passages.remove(entity);
        }
    }

    fn observe_motor(&mut self, world: &Replica, entity: u64, received: Instant) {
        let Some(sound) = world.get::<RoadSound>(entity, ROAD_SOUND) else { return };
        let previous = self.motor.filter(|m| m.entity == entity);
        if previous.is_some_and(|m| m.tick >= sound.tick)
            || !(0. ..=150.).contains(&sound.speed_m_s)
            || !sound.wall_power_w.is_finite()
            || sound.wall_power_w < 0.
            || !sound.lateral_power_w.is_finite()
            || sound.lateral_power_w < 0.
            || world.get::<RoadVehicle>(entity, ROAD_VEHICLE).is_none()
        {
            return;
        }
        let Some(p) = world
            .get::<osage_sdk::components::Transform>(entity, osage_sdk::types::TRANSFORM)
            .and_then(|t| t.translation)
        else {
            return;
        };
        let point = Vec3::new(p.x, p.y, p.z);
        if !point.is_finite() {
            return;
        }
        let accel = previous.map_or(0., |m| (sound.speed_m_s - m.speed) * 60. / (sound.tick - m.tick) as f32);
        self.motor = Some(Motor {
            entity,
            tick: sound.tick,
            point,
            speed: sound.speed_m_s,
            accel,
            power: sound.lateral_power_w,
            wall: sound.wall_power_w,
            wet: sound.wet,
            received,
        });
    }

    pub(super) fn queue(&mut self, events: Vec<StrikeEvent>, received: Instant) {
        self.pending.retain(|(at, _)| at.elapsed() <= MAX_AGE);
        let available = Bank::LIMIT - self.pending.len();
        self.pending.extend(events.into_iter().take(available).map(|event| (received, event)));
    }

    pub(super) fn step(&mut self, point: Vec3, speed: f32, observed: Instant, number: Option<(u32, bool)>) {
        self.steps.retain(|step| step.observed.elapsed() <= MAX_AGE);
        if self.steps.len() < MovingSteps::LIMIT {
            self.steps.push(PendingStep { observed, point, speed, number });
        }
    }

    fn send(&mut self, camera: &Transform) {
        let now = Instant::now();
        let frame = self.rendered.load(Ordering::Relaxed);
        self.tracked.retain(|(until, _, _)| *until > frame);
        if self.motor.is_none() && self.steps.is_empty() && self.pending.is_empty() && self.tracked.is_empty() {
            return;
        }
        let visit = self.visit.load(Ordering::Acquire);
        let path_to = |point: Vec3| {
            let path = self.passages.route(point.as_dvec3(), camera.translation.as_dvec3());
            let delta = camera.rotation.inverse() * path.relative.as_vec3();
            SpeakerPath::new(path.energy, vec3(delta.x.into(), delta.y.into(), delta.z.into()))
        };
        if let Some(motor) = self.motor {
            let item =
                path_to(motor.point).map(|path| Scheduled { visit, observed: motor.received, voice: (motor, path) });
            *self.slot.lock().unwrap() = item;
        }
        for &(_, id, point) in &self.tracked {
            if let Some(path) = path_to(point) {
                let _ = self.paths.try_send(Scheduled { visit, observed: now, voice: (id, path) });
            }
        }
        for PendingStep { observed, point, speed, number } in self.steps.drain(..) {
            if self.tracked.len() >= MovingSteps::LIMIT || observed.elapsed() > MAX_AGE {
                continue;
            }
            let Some(path) = path_to(point) else { continue };
            self.sequence = self.sequence.wrapping_add(1);
            let (sequence, paving) = number.unwrap_or((self.sequence, true));
            let surface = if paving { FootstepSurface::LimestonePaving } else { FootstepSurface::Asphalt };
            if let Some(voice) = MovingStep::numbered(self.sequence, sequence, speed, surface, path)
                && self.step_sender.try_send(Scheduled { visit, observed, voice }).is_ok()
            {
                let lifetime = u64::from(RATE) + path.delay as u64;
                self.tracked.push((frame + lifetime, self.sequence, point));
            }
        }
        let Some(first) = self.pending.iter().map(|(_, hit)| hit.tick).min() else { return };
        let plate = Matter { tone: 190., ring: 0.7, shape: 1., hardness: 0.9, scuff: 0.08, grain: 0. };
        let sole = Matter { tone: 0., ring: 0., shape: 0., hardness: 0.3, scuff: 0., grain: 0. };
        let params = plate.touched_by(&sole);
        for (observed, hit) in self.pending.drain(..) {
            let Some(path) = path_to(Vec3::from_array(hit.point_m)) else { continue };
            let offset = ((hit.tick - first).min(5) as u32) * (RATE / 60) + hit.offset_frames();
            if let Some(voice) = Contact::new(hit.seed(), &params, hit.strength(), offset, path) {
                let _ = self.sender.try_send(Scheduled { visit, observed, voice });
            }
        }
    }
}

fn submit<C: Component>(mut listener: ResMut<Listener>, camera: Query<&Transform, With<C>>) {
    let Some(listener) = listener.playback.as_mut() else { return };
    if let Ok(pose) = camera.single() {
        listener.send(pose);
    } else {
        *listener.slot.lock().unwrap() = None;
        listener.pending.clear();
        listener.steps.clear();
    }
}

fn channel() -> (Listener, Output) {
    let slot = MotorSlot::default();
    let (sender, receiver) = bounded(Bank::LIMIT);
    let rendered = Arc::new(AtomicU64::new(0));
    let (paths, updates) = bounded(2 * MovingSteps::LIMIT);
    let (step_sender, step_receiver) = bounded(MovingSteps::LIMIT);
    let visit = Arc::new(AtomicU64::new(0));
    (
        Listener::with_playback(Playback {
            motor: None,
            slot: slot.clone(),
            visit: visit.clone(),
            passages: PassageGraph::default(),
            sender,
            rendered: rendered.clone(),
            paths,
            tracked: Vec::with_capacity(MovingSteps::LIMIT),
            step_sender,
            steps: Vec::with_capacity(MovingSteps::LIMIT),
            sequence: 0,
            pending: Vec::with_capacity(Bank::LIMIT),
        }),
        Output {
            visit,
            receiver,
            rendered,
            updates,
            step_receiver,
            steps: MovingSteps::default(),
            engine: Engine {
                slot,
                params: [RoadSurface::DryAsphalt, RoadSurface::WetAsphalt]
                    .map(|s| Params::default().with("rolling_db", s.rolling_db())),
                source: MovingSource::default(),
                active: None,
                car: None,
            },
            playing: 0,
            bank: Bank::default(),
            block: [[0.; 2]; BLOCK],
            index: 2 * BLOCK,
        },
    )
}

struct Output {
    rendered: Arc<AtomicU64>,
    visit: Arc<AtomicU64>,
    engine: Engine,
    playing: u64,
    receiver: Receiver<Scheduled>,
    bank: Bank,
    updates: Receiver<Scheduled<(u32, SpeakerPath)>>,
    step_receiver: Receiver<Scheduled<MovingStep>>,
    steps: MovingSteps,
    block: [[f32; 2]; BLOCK],
    index: usize,
}

impl Iterator for Output {
    type Item = f32;

    fn next(&mut self) -> Option<f32> {
        if self.index == 2 * BLOCK {
            let visit = self.visit.load(Ordering::Acquire);
            if self.playing != visit {
                self.playing = visit;
                self.engine.clear();
                self.bank.clear();
                self.steps.clear();
            }
            for item in self.receiver.try_iter().take(Bank::LIMIT) {
                if item.visit == visit && item.observed.elapsed() <= MAX_AGE {
                    self.bank.start(item.voice);
                }
            }
            for item in self.step_receiver.try_iter().take(MovingSteps::LIMIT) {
                if item.visit == visit && item.observed.elapsed() <= MAX_AGE {
                    self.steps.start(item.voice);
                }
            }
            for item in self.updates.try_iter().take(2 * MovingSteps::LIMIT) {
                if item.visit == visit && item.observed.elapsed() <= MAX_AGE {
                    self.steps.update(item.voice.0, item.voice.1);
                }
            }
            self.block.fill([0.; 2]);
            self.engine.mix(visit, &mut self.block);
            self.steps.mix(&mut self.block);
            self.bank.mix(&mut self.block);
            self.rendered.fetch_add(BLOCK as u64, Ordering::Relaxed);
            self.index = 0;
        }
        let sample = self.block[self.index / 2][self.index % 2];
        self.index += 1;
        Some(sample)
    }
}

impl rodio::Source for Output {
    fn current_span_len(&self) -> Option<usize> {
        None
    }
    fn channels(&self) -> rodio::ChannelCount {
        NonZero::new(2).unwrap()
    }
    fn sample_rate(&self) -> rodio::SampleRate {
        NonZero::new(RATE).unwrap()
    }
    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_world_paris::road_vehicle::impact::animation::replica::{LIMBS, Limbs, Onset};

    #[test]
    fn continuous_car_follows_sdk_camera_and_visit() {
        use osage_sdk::v0::{
            Component, ComponentType, EntityEnter, SchemaBundle, ServerMessage, Welcome, server_message::Message,
        };
        use prost::Message as _;
        let trial = |wet, power, wall_power_w| {
            let (mut listener, mut output) = channel();
            let mut world = Replica::new(&Welcome {
                schemas: Some(SchemaBundle {
                    types: [ROAD_VEHICLE, ROAD_SOUND, osage_sdk::types::TRANSFORM]
                        .into_iter()
                        .enumerate()
                        .map(|(i, name)| ComponentType { id: i as u32 + 1, name: name.into(), ..default() })
                        .collect(),
                    ..default()
                }),
                ..default()
            });
            let pose = osage_sdk::components::Transform {
                translation: Some(osage_sdk::math::Vec3 { x: 3.43, ..default() }),
                ..default()
            };
            let sound =
                RoadSound { tick: 30, speed_m_s: 15., lateral_power_w: power, wall_power_w, wet, braking: None };
            let message = Message::EntityEnter(EntityEnter {
                entity: 4,
                components: vec![
                    Component { r#type: 1, value: RoadVehicle { id: "car".into() }.encode_to_vec() },
                    Component { r#type: 2, value: sound.encode_to_vec() },
                    Component { r#type: 3, value: pose.encode_to_vec() },
                ],
                ..default()
            });
            let received = Instant::now();
            for event in world.apply(&ServerMessage { message: Some(message) }) {
                listener.observe(&world, &event, received);
            }
            let playback = listener.playback.as_mut().unwrap();
            playback.send(&Transform::IDENTITY);
            let frames = |output: &mut Output| {
                (0..16 * BLOCK).map(|_| [output.next().unwrap(), output.next().unwrap()]).collect::<Vec<_>>()
            };
            let right = frames(&mut output);
            assert_eq!(right.iter().position(|p| *p != [0.; 2]), Some(480));
            let energy = |pcm: &[[f32; 2]], ch: usize| pcm.iter().map(|p| p[ch] * p[ch]).sum::<f32>();
            assert!(energy(&right, 1) > energy(&right, 0));
            playback.send(&Transform::from_rotation(Quat::from_rotation_y(std::f32::consts::PI)));
            let left = frames(&mut output);
            assert!(energy(&left, 0) > energy(&left, 1));
            // A lost control must not inflate acceleration. The replica has
            // both new values when the first event reaches the listener.
            use osage_sdk::v0::{EntityComponent, StateDatagram};
            let moved = osage_sdk::components::Transform {
                translation: Some(osage_sdk::math::Vec3 { x: -3.43, ..default() }),
                ..default()
            };
            let next = RoadSound { tick: 36, speed_m_s: 15.5, ..sound };
            let message = Message::State(StateDatagram {
                tick: 18,
                values: [(2, next.encode_to_vec()), (3, moved.encode_to_vec())]
                    .into_iter()
                    .map(|(ty, value)| EntityComponent { entity: 4, component: Some(Component { r#type: ty, value }) })
                    .collect(),
                ..default()
            });
            for event in world.apply(&ServerMessage { message: Some(message) }) {
                listener.observe(&world, &event, Instant::now());
            }
            let playback = listener.playback.as_mut().unwrap();
            assert_eq!(playback.motor.unwrap().accel, 5.);
            playback.send(&Transform::IDENTITY);
            let across = frames(&mut output);
            assert!(energy(&across, 0) > energy(&across, 1));
            assert!(energy(&across[..BLOCK], 0) > 0., "new control restarted propagation");
            let stale = received - MAX_AGE;
            playback.motor.as_mut().unwrap().received = stale;
            playback.observe_scene(
                &world,
                &WorldEvent::Changed { entity: 4, type_name: ROAD_SOUND.into() },
                Instant::now(),
            );
            assert_eq!(playback.motor.unwrap().received, stale);
            playback.send(&Transform::IDENTITY);
            assert!(frames(&mut output).iter().all(|p| *p == [0.; 2]));
            for reset in [false, true] {
                playback.motor = None;
                playback.observe_scene(&world, &WorldEvent::Entered(4), Instant::now());
                playback.send(&Transform::IDENTITY);
                assert!(energy(&frames(&mut output), 0) > 0.);
                if reset {
                    playback.reset();
                } else {
                    playback.observe_scene(&world, &WorldEvent::Left(4), Instant::now());
                }
                assert!(frames(&mut output).iter().all(|p| *p == [0.; 2]));
            }
            right
        };
        let dry = trial(false, 0., 0.);
        assert_eq!(dry, trial(false, 0., 0.));
        let wet = trial(true, 0., 0.);
        let scrub = trial(false, 8000., 0.);
        let scrape = trial(false, 0., 8000.);
        assert_ne!(scrape, dry);
        assert_ne!(scrape, scrub);
        assert_ne!(dry, wet);
        assert_ne!(dry, scrub);
        if let Some(path) = std::env::var_os("OSAGE_TEST_CAR_PCM") {
            let pcm: Vec<_> =
                [dry, wet, scrub, scrape].into_iter().flatten().flatten().flat_map(f32::to_le_bytes).collect();
            std::fs::write(path, pcm).unwrap();
        }
    }

    fn packet() -> Limbs {
        Limbs {
            tick: 170,
            walker: 2,
            onsets: vec![Onset {
                vehicle: 3,
                tick: 169,
                substep: 6,
                part: 5,
                point_m: vec![3.43, 0., 0.],
                work_j: 0.08769759,
            }],
            ..default()
        }
    }

    #[derive(Component)]
    struct CameraMarker;

    #[test]
    fn camera_and_audio_clock_match_the_web_trial() {
        use osage_sdk::v0::{
            Component, ComponentType, EntityComponent, EntityEnter, SchemaBundle, ServerMessage, StateDatagram,
            Welcome, server_message::Message,
        };
        use prost::Message as _;
        let (mut listener, mut output) = channel();
        let mut world = Replica::new(&Welcome {
            schemas: Some(SchemaBundle {
                types: vec![ComponentType { id: 7, name: LIMBS.into(), ..default() }],
                ..default()
            }),
            ..default()
        });
        let value = Component { r#type: 7, value: packet().encode_to_vec() };
        let mut observed = 0;
        for message in [
            Message::EntityEnter(EntityEnter { entity: 8, components: vec![value.clone()], ..default() }),
            Message::State(StateDatagram {
                tick: 86,
                values: vec![EntityComponent { entity: 8, component: Some(value) }],
                ..default()
            }),
        ] {
            for event in world.apply(&ServerMessage { message: Some(message) }) {
                observed += 1;
                listener.observe(&world, &event, Instant::now());
            }
        }
        assert_eq!(observed, 2);
        assert_eq!(listener.playback.as_mut().unwrap().pending.len(), 1);
        assert_eq!(listener.caption(Vec3::ZERO, 0., Instant::now()), Some("Impact · right · 3 m"));
        let mut app = App::new();
        app.insert_resource(listener).add_systems(PostUpdate, submit::<CameraMarker>);
        let camera = app.world_mut().spawn((CameraMarker, Transform::IDENTITY)).id();
        app.update();
        let pcm: Vec<_> = output.by_ref().take(4800 * 2).collect();
        let first = pcm.as_chunks::<2>().0.iter().position(|p| p[1].abs() > 1e-8).unwrap();
        let energy =
            |samples: &[f32], ear| samples.iter().skip(ear).step_by(2).map(|&v| f64::from(v).powi(2)).sum::<f64>();
        println!("native frame {first}, energies {} {}", energy(&pcm, 0), energy(&pcm, 1));
        assert_eq!(first, 1081);
        assert!(energy(&pcm, 0) < 1e-30 && (energy(&pcm, 1) - 0.00784205).abs() < 1e-5);
        if let Some(path) = std::env::var_os("OSAGE_TEST_ROAD_PCM") {
            std::fs::write(path, pcm.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>()).unwrap();
        }

        app.world_mut().resource_mut::<Listener>().reset();
        // Drain the remainder of an already delivered stereo block.
        output.by_ref().take((BLOCK - 4800 % BLOCK) * 2).for_each(drop);
        assert!(output.by_ref().take(2 * BLOCK).all(|s| s == 0.));
        app.world_mut()
            .entity_mut(camera)
            .insert(Transform::from_rotation(Quat::from_rotation_y(std::f32::consts::PI)));
        app.world_mut().resource_mut::<Listener>().receive(&packet(), Instant::now());
        app.update();
        let reversed: Vec<_> = output.take(4800 * 2).collect();
        assert!(energy(&reversed, 0) > 0.007 && energy(&reversed, 1) < 1e-10);
    }

    #[test]
    fn step_pressure_does_not_displace_impacts() {
        let (mut listener, mut output) = channel();
        let now = Instant::now();
        let playback = listener.playback.as_mut().unwrap();
        for _ in 0..MovingSteps::LIMIT + 2 {
            playback.step(-Vec3::X * 3.43, 2.5, now, None);
        }
        assert_eq!(playback.steps.len(), MovingSteps::LIMIT);
        listener.receive(&packet(), now);
        listener.playback.as_mut().unwrap().send(&Transform::IDENTITY);
        let pcm: Vec<_> = output.by_ref().take(4800 * 2).collect();
        assert!(output.steps.full());
        assert!(pcm.iter().step_by(2).any(|s| s.abs() > 1e-5));
        assert!(pcm.iter().skip(1).step_by(2).any(|s| s.abs() > 1e-5));
        assert!(pcm.iter().all(|s| s.is_finite() && s.abs() <= 1.));
    }

    #[test]
    fn regional_step_replay() {
        use osage_sdk::{
            components, types,
            v0::{
                Component, ComponentType, EntityComponent, EntityEnter, SchemaBundle, ServerMessage, StateDatagram,
                Welcome, server_message::Message,
            },
        };
        use osage_world_paris::{
            proto::Walker,
            road_vehicle::impact::animation::replica::{FOOTFALL, Footfall},
            types::WALKER,
        };
        use prost::Message as _;
        let mut world = Replica::new(&Welcome {
            schemas: Some(SchemaBundle {
                types: [WALKER, types::CONTROLLER, FOOTFALL]
                    .into_iter()
                    .enumerate()
                    .map(|(i, name)| ComponentType { id: i as u32 + 1, name: name.into(), ..default() })
                    .collect(),
                ..default()
            }),
            ..default()
        });
        world.apply(&ServerMessage {
            message: Some(Message::EntityEnter(EntityEnter {
                entity: 2,
                components: vec![
                    Component { r#type: 1, value: Walker::default().encode_to_vec() },
                    Component {
                        r#type: 2,
                        value: components::Controller { per_world_id: "alice".into(), ..default() }.encode_to_vec(),
                    },
                ],
                ..default()
            })),
        });
        let packets: Vec<Vec<u8>> = if let Some(path) = std::env::var_os("OSAGE_TEST_HEEL_REPLAY") {
            serde_json::from_slice::<serde_json::Value>(&std::fs::read(path).unwrap()).unwrap()["packets"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| serde_json::from_value(v.clone()).unwrap())
                .collect()
        } else {
            [false, true]
                .into_iter()
                .enumerate()
                .map(|(i, paving)| {
                    Footfall {
                        tick: 10 + i as u64 * 10,
                        sequence: 7 + i as u32,
                        feet_m: vec![1., 0., 1.],
                        speed_mps: 1.4,
                        paving,
                    }
                    .encode_to_vec()
                })
                .collect()
        };
        let mut pcm = Vec::new();
        for value in packets {
            let hit = Footfall::decode(value.as_slice()).unwrap();
            let (mut listener, mut output) = channel();
            for tick in hit.tick + 1..=hit.tick + 2 {
                let message = Message::State(StateDatagram {
                    tick,
                    values: vec![EntityComponent {
                        entity: 2,
                        component: Some(Component { r#type: 3, value: value.clone() }),
                    }],
                    ..default()
                });
                for event in world.apply(&ServerMessage { message: Some(message) }) {
                    listener.walk(&world, &event, "bob", Some(tick), Vec3::ZERO, Instant::now());
                }
            }
            let playback = listener.playback.as_mut().unwrap();
            assert_eq!(playback.steps.len(), 1);
            assert_eq!(playback.steps[0].number, Some((hit.sequence, hit.paving)));
            playback.send(&Transform::IDENTITY);
            let samples: Vec<_> = output.by_ref().take(128 * 2 * 160).collect();
            assert!(samples.iter().any(|x| x.abs() > 1e-6));
            pcm.extend(samples.into_iter().flat_map(f32::to_le_bytes));
        }
        if let Some(path) = std::env::var_os("OSAGE_TEST_HEEL_PCM") {
            std::fs::write(path, pcm).unwrap();
        }
    }

    #[test]
    fn step_timing_and_reset() {
        let (mut listener, mut output) = channel();
        let playback = listener.playback.as_mut().unwrap();
        playback.step(Vec3::X * 3.43, 2.5, Instant::now(), None);
        playback.send(&Transform::IDENTITY);
        let pcm: Vec<_> = output.by_ref().take(128 * 2 * 160).collect();
        let first = pcm.as_chunks::<2>().0.iter().position(|p| p[1].abs() > 1e-8).unwrap();
        println!("native step first {first}");
        assert!((480..500).contains(&first));
        assert!(pcm.iter().step_by(2).all(|x| x.abs() < 1e-7));
        if let Some(path) = std::env::var_os("OSAGE_TEST_ROAD_PCM") {
            std::fs::write(
                std::path::Path::new(&path).with_extension("step.f32"),
                pcm.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>(),
            )
            .unwrap();
        }
        playback.step(Vec3::X * 3.43, 2.5, Instant::now(), None);
        playback.send(&Transform::IDENTITY);
        listener.reset();
        assert!(output.take(128 * 2 * 160).all(|v| v == 0.));
    }

    #[test]
    fn step_turn_and_translation_without_another_strike() {
        let (mut listener, mut output) = channel();
        let playback = listener.playback.as_mut().unwrap();
        playback.step(Vec3::X * 3.43, 2.5, Instant::now(), None);
        let mut pcm = Vec::new();
        for draw in 0..32 {
            let mut eye = Transform::from_xyz(draw as f32 * 0.02, 0., 0.);
            if draw >= 4 {
                eye.rotation = Quat::from_xyzw(0., 1., 0., 0.);
            }
            playback.send(&eye);
            pcm.extend(output.by_ref().take(2 * BLOCK * 5));
        }
        let frames = pcm.as_chunks::<2>().0;
        let energy = |rows: &[[f32; 2]], ch: usize| rows.iter().map(|p| f64::from(p[ch]).powi(2)).sum::<f64>();
        let before = &frames[..20 * BLOCK];
        let after = &frames[21 * BLOCK..];
        assert!(energy(before, 1) > 1e-10 && energy(before, 0) < 1e-12);
        assert!(energy(after, 0) > 1e-10 && energy(after, 1) < 1e-12);
        println!("moving step before right {}, after left {}", energy(before, 1), energy(after, 0));
        if let Some(path) = std::env::var_os("OSAGE_TEST_MOVING_PCM") {
            std::fs::write(path, pcm.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>()).unwrap();
        }
    }

    #[test]
    fn stale_and_disconnected_contacts_do_not_start() {
        let (mut listener, mut output) = channel();
        listener.receive(&packet(), Instant::now() - Duration::from_secs(1));
        listener.receive(&packet(), Instant::now());
        assert!(listener.playback.as_mut().unwrap().pending.is_empty());
        listener.reset();
        listener.receive(&packet(), Instant::now());
        listener.playback.as_mut().unwrap().send(&Transform::IDENTITY);
        listener.reset();
        listener.receive(&packet(), Instant::now());
        listener.playback.as_mut().unwrap().pending[0].0 -= Duration::from_secs(1);
        listener.playback.as_mut().unwrap().send(&Transform::IDENTITY);
        assert!(output.by_ref().take(4800 * 2).all(|s| s == 0.));
    }

    #[test]
    #[ignore = "uses OSAGE_TEST_PASSAGE_REPLAY from the regional arrival trial"]
    fn mapped_arrival_replays_the_regional_leaf() {
        use osage_sdk::v0::{
            Component, ComponentChanged, ComponentType, EntityEnter, SchemaBundle, ServerMessage, Welcome,
            server_message::Message,
        };
        let path = std::env::var_os("OSAGE_TEST_PASSAGE_REPLAY").unwrap();
        let data: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let entity = data["entity"].as_str().unwrap().parse().unwrap();
        let source: [f32; 3] = serde_json::from_value(data["source"].clone()).unwrap();
        let eye: [f32; 3] = serde_json::from_value(data["arrival"].clone()).unwrap();
        let states: [Vec<u8>; 3] = serde_json::from_value(data["states"].clone()).unwrap();
        let mut world = Replica::new(&Welcome {
            schemas: Some(SchemaBundle {
                types: vec![
                    ComponentType { id: 7, name: DOOR.into(), ..default() },
                    ComponentType { id: 8, name: PASSAGE.into(), ..default() },
                ],
                ..default()
            }),
            ..default()
        });
        let (mut listener, mut output) = channel();
        let mut runs = Vec::new();
        let (mut walking, mut stream) = channel();
        let mut walk = Vec::new();
        for (revision, value) in states.into_iter().enumerate() {
            let door = Component { r#type: 7, value };
            let message = if revision == 0 {
                let value = serde_json::from_value(data["passage"].clone()).unwrap();
                Message::EntityEnter(EntityEnter {
                    entity,
                    components: vec![door, Component { r#type: 8, value }],
                    ..default()
                })
            } else {
                Message::ComponentChanged(ComponentChanged { entity, component: Some(door), ..default() })
            };
            for event in world.apply(&ServerMessage { message: Some(message) }) {
                listener.observe(&world, &event, Instant::now());
                walking.observe(&world, &event, Instant::now());
            }
            // Six audio quanta per pose, moving from the threshold approach to the arrival.
            let playback = walking.playback.as_mut().unwrap();
            for draw in [0..20, 20..165, 165..640][revision].clone() {
                let t = f64::from(draw + 12) / 651.;
                let at = std::array::from_fn::<_, 3, _>(|i| {
                    let x = f64::from(source[i]);
                    (x + (f64::from(eye[i]) - x) * t) as f32
                });
                if draw % 32 == 0 {
                    playback.step(source.into(), 1.4, Instant::now(), None);
                }
                playback.send(&Transform::from_translation(at.into()));
                walk.extend(stream.by_ref().take(2 * BLOCK * 6));
            }
            let mut hit = packet();
            hit.onsets[0].point_m = source.to_vec();
            listener.cursors.clear();
            listener.receive(&hit, Instant::now());
            listener.playback.as_mut().unwrap().send(&Transform::from_translation(eye.into()));
            runs.push(output.by_ref().take(2 * BLOCK * 400).collect::<Vec<_>>());
        }
        let energy = |samples: &[f32]| samples.iter().map(|&x| f64::from(x).powi(2)).sum::<f64>();
        let db = 10. * (energy(&runs[0]) / energy(&runs[1])).log10();
        println!("arrival closed/open {db:.6} dB");
        assert!((db + 6.0346).abs() < 0.1);
        assert!(runs[0] == runs[2]);
        assert_eq!(walking.playback.as_ref().unwrap().sequence, 20);
        for strike in walk.as_chunks::<{ 32 * 2 * BLOCK * 6 }>().0 {
            assert!(energy(strike) > 1e-10);
        }
        if let Some(path) = std::env::var_os("OSAGE_TEST_COURT_WALK_PCM") {
            std::fs::write(path, walk.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>()).unwrap();
        }
        if let Some(path) = std::env::var_os("OSAGE_TEST_ARRIVAL_PCM") {
            std::fs::write(path, runs.iter().flatten().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>()).unwrap();
        }
    }

    #[test]
    fn door_filters_only_crossing_strikes() {
        use osage_sdk::v0::{
            Component, ComponentChanged, ComponentType, EntityEnter, EntityLeave, SchemaBundle, ServerMessage, Welcome,
            server_message::Message,
        };
        use prost::Message as _;
        let rect = [[-0.95, 0., 0.], [0.95, 0., 0.], [0.95, 2.7, 0.], [-0.95, 2.7, 0.]];
        let rooms = [("street", -1.5, 0.), ("court", 0., 1.5)].map(|(id, z0, z1)| {
            serde_json::json!({
                "id":id,"origin_m":[0,0,0],"yaw_deg":0,"bounds_m":[[-1,0,z0],[1,2.75,z1]]
            })
        });
        let opened = rect.map(|[x, y, _]| [-0.95, y, x + 0.95]);
        let fixture = serde_json::json!({
            "version":1,"door_id":"grenelle-door","rooms":rooms,
            "portal":{"rooms":["street","court"],"corners_m":rect},
            "panel_corners_m":{"closed":rect,"open":opened},
            "material":{"bands_hz":[250,1000,4000],"transmission":[0.25,0.04,0.0025]}
        });
        let passage = Passage::from_recipe(&serde_json::to_vec(&fixture).unwrap()).unwrap();
        use osage_world_paris::road_vehicle::impact::animation::acoustics::DoorPath;
        let geometry = DoorPath::new(&passage).unwrap();
        let wet = [0.25, 0.04, 0.0025];
        let source = [0., 1.5, -1.05];
        let eye = [0., 1.5, 1.05];
        assert_eq!(geometry.energy(eye, source, false), wet);
        assert_eq!(geometry.energy(source, [0., 1.5, -0.5], false), [1.; 3]);
        assert_eq!(geometry.energy(source, [0.999, 1.5, 0.001], false), [1.; 3]);
        assert_eq!(geometry.energy(source, [-0.98, 1.5, 1.], true), wet);
        let mut bad = passage.clone();
        bad.open_m.pop();
        assert!(DoorPath::new(&bad).is_none());
        let mut world = Replica::new(&Welcome {
            schemas: Some(SchemaBundle {
                types: vec![
                    ComponentType { id: 7, name: DOOR.into(), ..default() },
                    ComponentType { id: 8, name: PASSAGE.into(), ..default() },
                ],
                ..default()
            }),
            ..default()
        });
        let (mut listener, mut output) = channel();
        let door = |open| Component {
            r#type: 7,
            value: DoorState { id: passage.door_id.clone(), open, revision: u64::from(open), ..default() }
                .encode_to_vec(),
        };
        let mut pcm = Vec::new();
        for (i, message) in [
            Message::EntityEnter(EntityEnter {
                entity: 9,
                components: vec![door(false), Component { r#type: 8, value: passage.encode_to_vec() }],
                ..default()
            }),
            Message::ComponentChanged(ComponentChanged { entity: 9, component: Some(door(true)), ..default() }),
            Message::EntityLeave(EntityLeave { entity: 9, ..default() }),
        ]
        .into_iter()
        .enumerate()
        {
            for event in world.apply(&ServerMessage { message: Some(message) }) {
                listener.observe(&world, &event, Instant::now());
            }
            assert_eq!(!listener.playback.as_ref().unwrap().passages.is_empty(), i != 2);
            let mut hit = packet();
            hit.onsets[0].point_m = source.map(|x| x as f32).to_vec();
            listener.cursors.clear();
            listener.receive(&hit, Instant::now());
            listener.playback.as_mut().unwrap().send(&Transform::from_xyz(0., 1.5, 1.05));
            pcm.push(output.by_ref().take(2 * BLOCK * 400).collect::<Vec<_>>());
        }
        let energy = |samples: &[f32]| samples.iter().map(|&x| f64::from(x).powi(2)).sum::<f64>();
        let db = 10. * (energy(&pcm[0]) / energy(&pcm[1])).log10();
        println!("door closed/open {db:.4} dB");
        assert!(db < -5. && db > -30.);
        assert!(pcm[1] == pcm[2]);
        // A second copy shares the exact middle cell. Reopen either
        // door independently and listen to the same event at the far end.
        let mut next = passage.clone();
        next.door_id = "second".into();
        for room in &mut next.cells {
            room.bounds_m[2] += 1.5;
            room.bounds_m[5] += 1.5;
        }
        for face in [&mut next.aperture_m, &mut next.closed_m, &mut next.open_m] {
            for p in face.as_chunks_mut::<3>().0 {
                p[2] += 1.5;
            }
        }
        let state = |p: &Passage, open| Component {
            r#type: 7,
            value: DoorState { id: p.door_id.clone(), open, ..default() }.encode_to_vec(),
        };
        let enter = |entity, p: &Passage| {
            Message::EntityEnter(EntityEnter {
                entity,
                components: vec![state(p, false), Component { r#type: 8, value: p.encode_to_vec() }],
                ..default()
            })
        };
        let change = |entity, p: &Passage, open| {
            Message::ComponentChanged(ComponentChanged { entity, component: Some(state(p, open)), ..default() })
        };
        let mut runs = Vec::new();
        for messages in [
            vec![enter(9, &passage), enter(10, &next)],
            vec![change(9, &passage, true)],
            vec![change(9, &passage, false), change(10, &next, true)],
            vec![change(9, &passage, true)],
            vec![Message::EntityLeave(EntityLeave { entity: 9, ..default() })],
        ] {
            for message in messages {
                for event in world.apply(&ServerMessage { message: Some(message) }) {
                    listener.observe(&world, &event, Instant::now());
                }
            }
            let mut hit = packet();
            hit.onsets[0].point_m = source.map(|x| x as f32).to_vec();
            listener.cursors.clear();
            listener.receive(&hit, Instant::now());
            listener.playback.as_mut().unwrap().send(&Transform::from_xyz(0., 1.5, 2.55));
            runs.push(output.by_ref().take(2 * BLOCK * 400).collect::<Vec<_>>());
        }
        let levels: Vec<_> = runs.iter().map(|run| energy(run)).collect();
        println!("series door stereo energy {levels:?}");
        assert!(levels[0] > 0. && levels[0] < levels[1] && levels[1] < levels[3]);
        assert!(runs[1] == runs[2] && runs[3] == runs[4]);
        assert!(!listener.playback.as_ref().unwrap().passages.is_empty());
        listener.reset();
        assert!(listener.playback.as_ref().unwrap().passages.is_empty());
        if let Some(path) = std::env::var_os("OSAGE_TEST_ROAD_PCM") {
            std::fs::write(
                std::path::Path::new(&path).with_extension("door.f32"),
                pcm[..2].iter().flatten().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>(),
            )
            .unwrap();
        }
    }
}
