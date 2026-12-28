// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One visit cursor feeds both the walking HUD and optional audio output.
use bevy::prelude::*;
use osage_sdk::{World as Replica, WorldEvent, components, types};
use osage_world_paris::road_vehicle::impact::animation::replica::{FOOTFALL, Footfall, LIMBS, Limbs, StrikeCursor};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

pub(super) const MAX_AGE: Duration = Duration::from_millis(100);
const HOLD: Duration = Duration::from_millis(1800);

#[derive(Default)]
struct Stride {
    tick: u64,
    feet: Vec3,
    distance: f32,
}

impl Stride {
    fn advance(&mut self, tick: u64, feet: Vec3, tick_hz: u32) -> Option<f32> {
        if tick <= self.tick {
            return None;
        }
        let elapsed = tick - self.tick;
        let delta = feet - self.feet;
        let travel = delta.x.hypot(delta.z);
        self.tick = tick;
        self.feet = feet;
        if elapsed > 10 || travel > 3. {
            self.distance = 0.;
            return None;
        }
        self.distance += travel;
        if self.distance < 0.75 {
            return None;
        }
        self.distance %= 0.75;
        Some((tick_hz as f32 * travel / elapsed as f32).clamp(0.2, 5.))
    }
}

struct Caption {
    at: Instant,
    impact: bool,
    text: String,
}

#[derive(Resource, Default)]
pub(crate) struct Listener {
    pub(super) cursors: HashMap<u64, StrikeCursor>,
    latest: Option<(Instant, Vec3)>,
    tick_hz: u32,
    heels: HashMap<u64, u64>,
    strides: HashMap<u64, Stride>,
    step: Option<(Instant, Vec3)>,
    displayed: Option<Caption>,
    #[cfg(feature = "road-audio")]
    pub(super) playback: Option<super::audio::Playback>,
}

impl Listener {
    #[cfg(feature = "road-audio")]
    pub(super) fn with_playback(output: super::audio::Playback) -> Self {
        Self { playback: Some(output), ..default() }
    }

    pub(super) fn welcome(&mut self, tick_hz: u32) {
        self.reset();
        self.tick_hz = if tick_hz == 0 { 30 } else { tick_hz };
    }

    pub(super) fn reset(&mut self) {
        self.cursors.clear();
        self.latest = None;
        self.step = None;
        self.strides.clear();
        self.heels.clear();
        self.displayed = None;
        #[cfg(feature = "road-audio")]
        if let Some(output) = &mut self.playback {
            output.reset();
        }
    }

    pub(super) fn observe(&mut self, world: &Replica, event: &WorldEvent, received: Instant) {
        #[cfg(feature = "road-audio")]
        if let Some(output) = &mut self.playback {
            output.observe_scene(world, event, received);
        }
        let entity = match event {
            WorldEvent::Entered(id) => *id,
            WorldEvent::Changed { entity, type_name } if type_name == LIMBS => *entity,
            _ => return,
        };
        if let Some(packet) = world.get::<Limbs>(entity, LIMBS) {
            self.receive(&packet, received);
        }
    }

    pub(super) fn receive(&mut self, packet: &Limbs, received: Instant) {
        let cursor = self.cursors.entry(packet.walker).or_insert_with(|| StrikeCursor::new(packet.walker));
        let Some(events) = cursor.read(packet) else { return };
        // Consume late snapshots so a duplicate cannot start a stale cue.
        if received.elapsed() > MAX_AGE {
            return;
        }
        if let Some(last) = events.last() {
            self.latest = Some((received, Vec3::from_array(last.point_m)));
        }
        #[cfg(feature = "road-audio")]
        if let Some(output) = &mut self.playback {
            output.queue(events, received);
        }
    }

    pub(super) fn walk(
        &mut self,
        world: &Replica,
        event: &WorldEvent,
        identity: &str,
        tick: Option<u64>,
        eye: Vec3,
        received: Instant,
    ) {
        use osage_world_paris::{proto::Walker, types::WALKER};
        let regional = world.types().id(FOOTFALL).is_some();
        let id = match event {
            WorldEvent::Entered(id) => *id,
            WorldEvent::Changed { entity, type_name }
                if (regional && type_name == FOOTFALL)
                    || (!regional && matches!(type_name.as_str(), types::TRANSFORM | types::CONTROLLER | WALKER)) =>
            {
                *entity
            }
            WorldEvent::Left(id) => {
                self.heels.remove(id);
                self.strides.remove(id);
                return;
            }
            _ => return,
        };
        let remote = world
            .get::<components::Controller>(id, types::CONTROLLER)
            .is_some_and(|c| !c.per_world_id.is_empty() && c.per_world_id != identity)
            && world.get::<Walker>(id, WALKER).is_some_and(|w| !w.passer_by);
        let (feet, speed, number) = if regional {
            let Some(hit) = world.get::<Footfall>(id, FOOTFALL) else { return };
            let Ok(xyz) = <[f32; 3]>::try_from(hit.feet_m) else { return };
            let feet = Vec3::from_array(xyz);
            let last = self.heels.entry(id).or_default();
            if hit.tick <= *last
                || hit.tick > world.tick()
                || hit.sequence == 0
                || !feet.is_finite()
                || !(0.2..=5.).contains(&hit.speed_mps)
            {
                return;
            }
            *last = hit.tick;
            if !remote || matches!(event, WorldEvent::Entered(_)) || world.tick() - hit.tick >= 3 {
                return;
            }
            (feet, hit.speed_mps, Some((hit.sequence, hit.paving)))
        } else {
            let point = remote
                .then(|| world.get::<components::Transform>(id, types::TRANSFORM)?.translation)
                .flatten()
                .map(|p| Vec3::new(p.x, p.y, p.z))
                .filter(|p| p.is_finite());
            let Some(feet) = point else {
                self.strides.remove(&id);
                return;
            };
            // A reliable admission or ownership change can only establish a baseline.
            let Some(tick) = tick
                .filter(|_| matches!(event, WorldEvent::Changed { type_name, .. } if type_name == types::TRANSFORM))
            else {
                self.strides.insert(id, Stride { tick: tick.unwrap_or(world.tick()), feet, distance: 0. });
                return;
            };
            let stride = self.strides.entry(id).or_insert(Stride { tick, feet, distance: 0. });
            let Some(speed) = stride.advance(tick, feet, self.tick_hz) else { return };
            (feet, speed, None)
        };
        if !eye.is_finite() || feet.distance(eye) > 12. || received.elapsed() > MAX_AGE {
            return;
        }
        let source = feet + Vec3::Y * 0.08;
        self.step = Some((received, source));
        #[cfg(feature = "road-audio")]
        if let Some(output) = &mut self.playback {
            output.step(source, speed, received, number);
        }
        #[cfg(not(feature = "road-audio"))]
        let _ = (speed, number);
    }

    pub(crate) fn caption(&mut self, eye: Vec3, heading: f32, now: Instant) -> Option<&str> {
        let step = self.step.take();
        let held = self.displayed.as_ref().is_some_and(|c| {
            now.saturating_duration_since(c.at) < if c.impact { HOLD } else { Duration::from_millis(500) }
        });
        let impact = self.latest.is_some();
        if let Some((received, point)) = self.latest.take().or(step.filter(|_| !held))
            && now.saturating_duration_since(received) <= MAX_AGE
            && let Some(text) = describe(if impact { "Impact" } else { "Steps" }, point - eye, heading)
        {
            self.displayed = Some(Caption { at: now, impact, text });
        }
        self.displayed
            .as_ref()
            .filter(|c| now.saturating_duration_since(c.at) < if c.impact { HOLD } else { Duration::from_millis(1100) })
            .map(|c| c.text.as_str())
    }
}

fn describe(kind: &str, delta: Vec3, heading: f32) -> Option<String> {
    let range = delta.length();
    if !range.is_finite() || !heading.is_finite() {
        return None;
    }
    let directions = ["ahead", "ahead right", "right", "behind right", "behind", "behind left", "left", "ahead left"];
    let bearing = delta.x.atan2(-delta.z) + heading;
    let sector = (bearing / std::f32::consts::FRAC_PI_4 + 0.5).floor().rem_euclid(8.) as usize % 8;
    let direction = if delta.x.hypot(delta.z) < 0.5 { "here" } else { directions[sector] };
    let distance = if range < 1. { "under 1 m".to_owned() } else { format!("{} m", range.round()) };
    Some(format!("{kind} · {direction} · {distance}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_sdk::v0::{
        Component, ComponentType, EntityEnter, SchemaBundle, ServerMessage, Welcome, server_message::Message,
    };
    use osage_world_paris::road_vehicle::impact::animation::replica::Onset;
    use prost::Message as _;
    use std::f32::consts::FRAC_PI_2;

    #[test]
    fn strides_discard_discontinuities_and_coalesce_multi_step_packets() {
        assert_eq!(Stride::default().advance(10, Vec3::X, 20), Some(2.));
        let mut stride = Stride::default();
        for (tick, x) in [(1, 0.4), (1, 0.9), (2, 0.5), (13, 1.4), (14, 1.9), (15, 5.1)] {
            assert_eq!(stride.advance(tick, Vec3::X * x, 30), None);
        }
        assert_eq!(stride.advance(16, Vec3::X * 7.5, 30), Some(5.));
        assert_eq!(stride.advance(17, Vec3::X * 7.5, 30), None);
        assert!(stride.advance(18, Vec3::X * 8.15, 30).is_some());
    }

    #[test]
    fn player_only_steps_from_the_sdk() {
        use osage_sdk::v0::{EntityComponent, EntityLeave, StateDatagram};
        use osage_world_paris::{proto::Walker, types::WALKER};
        let names = [WALKER, types::CONTROLLER, types::TRANSFORM];
        let mut world = Replica::new(&Welcome {
            schemas: Some(SchemaBundle {
                types: names
                    .into_iter()
                    .enumerate()
                    .map(|(i, name)| ComponentType { id: i as u32 + 1, name: name.into(), ..default() })
                    .collect(),
                ..default()
            }),
            ..default()
        });
        let mut listener = Listener::default();
        let now = Instant::now();
        listener.welcome(30);
        let pose = |x| Component {
            r#type: 3,
            value: components::Transform { translation: Some(osage_sdk::math::Vec3 { x, ..default() }), ..default() }
                .encode_to_vec(),
        };
        let mut feed = |listener: &mut Listener, message: Message, tick, eye| {
            for event in world.apply(&ServerMessage { message: Some(message) }) {
                listener.walk(&world, &event, "me", Some(tick), eye, now);
            }
        };
        let enter = |entity, owner: &str, passer_by| {
            Message::EntityEnter(EntityEnter {
                entity,
                snapshot_tick: Some(1),
                components: vec![
                    Component { r#type: 1, value: Walker { passer_by, ..default() }.encode_to_vec() },
                    Component {
                        r#type: 2,
                        value: components::Controller { per_world_id: owner.into(), ..default() }.encode_to_vec(),
                    },
                    pose(2.),
                ],
            })
        };
        let state = |entity, tick, x| {
            Message::State(StateDatagram {
                tick,
                values: vec![EntityComponent { entity, component: Some(pose(x)) }],
                ..default()
            })
        };
        let eye = Vec3::Y * 1.6;
        for (id, owner, passer) in [(1, "me", false), (2, "", false), (3, "other", true)] {
            feed(&mut listener, enter(id, owner, passer), 1, eye);
            feed(&mut listener, state(id, 2, 3.), 2, eye);
            assert!(listener.caption(eye, 0., now).is_none());
        }
        feed(&mut listener, enter(4, "other", false), 1, eye);
        feed(&mut listener, state(4, 2, 2.4), 2, eye);
        assert!(listener.caption(eye, 0., now).is_none());
        feed(&mut listener, state(4, 3, 2.8), 3, eye);
        assert_eq!(listener.caption(eye, 0., now), Some("Steps · right · 3 m"));
        listener.latest = Some((now, eye - Vec3::Z));
        feed(&mut listener, state(4, 4, 3.6), 4, eye);
        assert_eq!(listener.caption(eye, 0., now), Some("Impact · ahead · 1 m"));
        feed(&mut listener, state(4, 5, 4.4), 5, eye);
        assert_eq!(listener.caption(eye, 0., now), Some("Impact · ahead · 1 m"));
        feed(&mut listener, state(4, 6, 5.2), 6, -Vec3::X * 10.);
        assert!(listener.step.is_none());
        feed(&mut listener, state(4, 7, 5.2), 7, eye);
        assert!(listener.step.is_none());
        feed(&mut listener, Message::EntityLeave(EntityLeave { entity: 4, ..default() }), 8, eye);
        assert!(listener.strides.is_empty());
        feed(&mut listener, enter(4, "other", false), 1, eye);
        assert!(listener.step.is_none());
        listener.reset();
        assert!(listener.strides.is_empty());
    }

    #[test]
    fn horizontal_camera_sectors_and_range() {
        for (x, z, label) in [
            (0., -1., "ahead"),
            (1., -1., "ahead right"),
            (1., 0., "right"),
            (1., 1., "behind right"),
            (0., 1., "behind"),
            (-1., 1., "behind left"),
            (-1., 0., "left"),
            (-1., -1., "ahead left"),
        ] {
            assert_eq!(describe("Impact", Vec3::new(x, 0., z), 0.).unwrap(), format!("Impact · {label} · 1 m"));
        }
        assert_eq!(describe("Impact", Vec3::new(-3., 4., 0.), FRAC_PI_2).unwrap(), "Impact · ahead · 5 m");
        assert_eq!(describe("Impact", Vec3::Y * 0.2, 0.).unwrap(), "Impact · here · under 1 m");
    }

    #[test]
    fn muted_visit_captions_only_fresh_valid_contacts() {
        let mut world = Replica::new(&Welcome {
            schemas: Some(SchemaBundle {
                types: vec![ComponentType { id: 7, name: LIMBS.into(), ..default() }],
                ..default()
            }),
            ..default()
        });
        let mut listener = Listener::default();
        let mut enter = |listener: &mut Listener, entity, point_m: Vec<f32>, at| {
            let packet = Limbs {
                tick: 170,
                walker: 2,
                onsets: vec![Onset { vehicle: 3, tick: 169, substep: 6, part: 5, point_m, work_j: 0.08769759 }],
                ..default()
            };
            let value = Component { r#type: 7, value: packet.encode_to_vec() };
            let message = Message::EntityEnter(EntityEnter { entity, components: vec![value], ..default() });
            for event in world.apply(&ServerMessage { message: Some(message) }) {
                listener.observe(&world, &event, at);
            }
        };
        let eye = Vec3::new(1., 1.6, 2.);
        let point = vec![4.43, 1.6, 2.];
        let now = Instant::now();
        enter(&mut listener, 8, vec![4.43, 1.6], now);
        assert!(listener.caption(eye, 0., now).is_none());
        enter(&mut listener, 9, point.clone(), now);
        let right = Some("Impact · right · 3 m");
        assert_eq!(listener.caption(eye, 0., now), right);
        enter(&mut listener, 10, point.clone(), now + Duration::from_millis(40));
        assert_eq!(listener.caption(eye, FRAC_PI_2, now + Duration::from_millis(50)), right);
        assert!(listener.caption(eye, 0., now + HOLD).is_none());
        listener.reset();
        enter(&mut listener, 11, point.clone(), now - Duration::from_secs(1));
        enter(&mut listener, 12, point.clone(), now);
        assert!(listener.caption(eye, 0., now).is_none());
        listener.reset();
        enter(&mut listener, 13, point, now);
        assert_eq!(listener.caption(eye, 0., now), right);
        listener.reset();
        assert!(listener.caption(eye, 0., now).is_none());
    }
}
