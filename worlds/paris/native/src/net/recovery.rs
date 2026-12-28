// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A player can opt into one nearby recovery without taking over the walker.
use bevy::prelude::*;
use osage_sdk::World as Replica;
use osage_world_paris::{
    road_vehicle::impact::animation::{
        HumanMotion,
        replica::{DETAIL_METRES, LIMBS, Limbs, ROOT, Root, root::Mode},
    },
    walk::camera::{Hit, RecoveryRig},
};

/// Keep the last successfully decoded pair while its companion is still visible.
/// Only the skeleton uses this history. The camera reads the current root.
#[derive(Default)]
pub struct RecoveryPose {
    complete: Option<(u64, Root, Vec<u8>)>,
}

pub type Details = std::collections::HashMap<(u64, u64), (u64, Limbs)>;

pub fn details(world: &Replica) -> Details {
    world
        .entities()
        .filter_map(|id| {
            let d = world.get::<Limbs>(id, LIMBS)?;
            Some(((d.walker, d.tick), (id, d)))
        })
        .collect()
}

impl RecoveryPose {
    pub fn display(
        &mut self,
        motion: &HumanMotion,
        parent: Transform,
        animated: &[Transform],
        root: Root,
        packets: &Details,
    ) -> Result<Vec<Transform>, String> {
        let previous = self.complete.take();
        if let Some((id, packet)) = packets.get(&(root.walker, root.tick)) {
            let pose = motion.display_pose(parent, animated, &root, Some(packet))?;
            self.complete = Some((*id, root, packet.bodies.clone()));
            return Ok(pose);
        }
        if let Some((id, old, bytes)) = previous
            && (root.recovery_focus().is_some() || stationary_free(&old, &root))
            && root.walker == old.walker
            && root.tick.checked_sub(old.tick) == Some(2)
            && let Some((now, packet)) = packets.get(&(old.walker, old.tick))
            && *now == id
            && packet.bodies == bytes
        {
            // The visual parent can move between draws, so recompute its inverse.
            let pose = motion.display_pose(parent, animated, &old, Some(packet))?;
            self.complete = Some((id, old, bytes));
            return Ok(pose);
        }
        motion.display_pose(parent, animated, &root, None)
    }

    pub fn has_pair(&self) -> bool {
        self.complete.is_some()
    }
}

// Do not freeze a moving ragdoll. Allow only sub-millimetre solver
// drift from a previously decoded free pose, including its rotation.
fn stationary_free(old: &Root, root: &Root) -> bool {
    old.mode == Mode::Free as i32
        && root.mode == old.mode
        && (0.0..=1.).contains(&root.phase)
        && root.pelvis.len() == 7
        && Quat::from_slice(&root.pelvis[3..]).is_normalized()
        && root.pelvis.iter().zip(&old.pelvis).all(|(a, b)| (a - b).abs() <= 0.0001)
}

pub enum Request {
    Keep,
    Toggle,
    Cancel,
}

#[derive(Resource, Default)]
pub struct Recovery {
    armed: bool,
    subject: Option<(u64, Vec3)>,
    rig: RecoveryRig,
    pub heading: Option<f32>,
}

impl Recovery {
    pub fn status(&self) -> Option<&'static str> {
        if self.subject.is_some() {
            Some("Watching a recovery · R to return")
        } else if self.armed {
            Some("Waiting for a nearby recovery · R to cancel")
        } else {
            None
        }
    }

    fn select(&mut self, feet: Vec3, candidates: impl Iterator<Item = (u64, Vec3)>) {
        let pinned = self.subject.map(|(id, _)| id);
        self.subject = candidates
            .filter(|(id, p)| pinned.is_none_or(|old| old == *id) && p.distance_squared(feet) <= DETAIL_METRES.powi(2))
            .min_by(|(a, p), (b, q)| p.distance_squared(feet).total_cmp(&q.distance_squared(feet)).then(a.cmp(b)));
        if pinned.is_some() && self.subject.is_none() {
            *self = Self::default();
        }
    }

    pub fn sample(&mut self, yaw: f32, dt: f32, cast: impl FnMut(Vec3, Vec3) -> Option<Hit>) -> Option<(Vec3, Quat)> {
        let (_, focus) = self.subject?;
        let eye = self.rig.sample(focus, yaw, dt, cast);
        let direction = (focus - eye).try_normalize().unwrap_or(Quat::from_rotation_y(yaw) * Vec3::NEG_Z);
        self.heading = Some((-direction.x).atan2(-direction.z));
        Some((eye, Transform::default().looking_to(direction, Vec3::Y).rotation))
    }

    pub fn update(&mut self, request: Request, world: Option<&Replica>, actors: impl Iterator<Item = u64>, feet: Vec3) {
        let Some(world) = world.filter(|w| w.types().id(ROOT).is_some()) else {
            *self = Recovery::default();
            return;
        };
        match request {
            Request::Cancel => *self = Self::default(),
            Request::Toggle => *self = Self { armed: !self.armed, ..default() },
            Request::Keep => {}
        }
        if !self.armed {
            return;
        }
        self.select(
            feet,
            actors.filter_map(|id| {
                let root = world.get::<Root>(id, ROOT)?;
                if root.walker != id {
                    return None;
                }
                Some((id, root.recovery_focus()?))
            }),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn free_hold_requires_a_stationary_pelvis() {
        let root = Root { mode: Mode::Free as i32, pelvis: vec![0., 0., 0., 0., 0., 0., 1.], ..default() };
        let mut next = root.clone();
        next.pelvis[0] = 0.00005;
        assert!(stationary_free(&root, &next));
        next.pelvis[3] = 0.001;
        assert!(!stationary_free(&root, &next));
        next = root.clone();
        next.pelvis[0] = 0.001;
        assert!(!stationary_free(&root, &next));
        next = root.clone();
        next.phase = f32::NAN;
        assert!(!stationary_free(&root, &next));
        next = root.clone();
        next.mode = Mode::Driven as i32;
        assert!(!stationary_free(&root, &next));
    }
    #[test]
    #[ignore = "requires OSAGE_WALL_VIEW from impact_replica and installed Quaternius assets"]
    fn solid_wall_display_pairs() {
        use osage_sdk::v0::{
            Component, ComponentType, EntityEnter, EntityLeave, SchemaBundle, ServerMessage, Welcome,
            server_message::Message,
        };
        use prost::Message as _;
        use std::{fs, path::Path};
        let trace: serde_json::Value =
            serde_json::from_slice(&fs::read(std::env::var_os("OSAGE_WALL_VIEW").unwrap()).unwrap()).unwrap();
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/quaternius");
        let library = fs::read(dir.join("moves/UAL1_Standard.glb")).unwrap();
        for body in ["Male", "Female"] {
            let bytes = fs::read(dir.join(format!("humans/Superhero_{body}_FullBody.gltf"))).unwrap();
            let motion =
                HumanMotion::load(&bytes, &library, "Walk_Loop", &osage_world_paris::human_profile::human()).unwrap();
            let animated = vec![Transform::IDENTITY; motion.names().count()];
            let mut world = Replica::new(&Welcome {
                schemas: Some(SchemaBundle {
                    types: vec![
                        ComponentType { id: 1, name: ROOT.into(), ..default() },
                        ComponentType { id: 2, name: LIMBS.into(), ..default() },
                    ],
                    ..default()
                }),
                ..default()
            });
            let enter = |entity, r#type, value| ServerMessage {
                message: Some(Message::EntityEnter(EntityEnter {
                    entity,
                    components: vec![Component { r#type, value }],
                    ..default()
                })),
            };
            let mut state = RecoveryPose::default();
            let mut last = None;
            let mut held = Vec::new();
            let mut fresh = 0;
            let mut settled = 0;
            let mut gap = 0_f32;
            for sample in trace["poses"].as_array().unwrap() {
                let bytes = |key: &str| serde_json::from_value::<Vec<u8>>(sample[key].clone()).unwrap();
                let raw = bytes("root");
                let walker = Root::decode(raw.as_slice()).unwrap().walker;
                world.apply(&enter(walker, 1, raw));
                if sample["detail"].is_null() {
                    world.apply(&ServerMessage {
                        message: Some(Message::EntityLeave(EntityLeave { entity: 99, ..default() })),
                    });
                } else {
                    world.apply(&enter(99, 2, bytes("detail")));
                }
                let root = world.get::<Root>(walker, ROOT).unwrap();
                let packets = details(&world);
                let parent =
                    Transform::from_xyz(root.tick as f32 * 0.01, 0., -2.).with_rotation(Quat::from_rotation_y(0.7));
                let pose = state.display(&motion, parent, &animated, root.clone(), &packets).unwrap();
                if let Some((_, d)) = packets.get(&(root.walker, root.tick)) {
                    assert_eq!(pose, motion.display_pose(parent, &animated, &root, Some(d)).unwrap());
                    fresh += usize::from(root.recovery_focus().is_some());
                    last = Some((root, d.clone()));
                    continue;
                }
                let coarse = motion.display_pose(parent, &animated, &root, None).unwrap();
                let free = root.recovery_focus().is_none();
                if free && !state.has_pair() {
                    assert_eq!(pose, coarse);
                    continue;
                }
                let (old, d) = last.as_ref().unwrap();
                assert_eq!(root.tick - old.tick, 2);
                if free {
                    assert_eq!(root.mode(), Mode::Free);
                    assert_eq!(old.mode(), Mode::Free);
                    assert!(Vec3::from_slice(&root.pelvis).distance(Vec3::from_slice(&old.pelvis)) < 0.00018);
                    settled += 1;
                } else {
                    held.push(fresh + held.len());
                }
                gap = gap.max(Vec3::from_slice(&root.pelvis).distance(Vec3::from_slice(&old.pelvis)));
                assert_ne!(pose, coarse);
                assert_eq!(pose, motion.display_pose(parent, &animated, old, Some(d)).unwrap());
                // Multiple render draws must not advance or extend the hold.
                assert_eq!(pose, state.display(&motion, parent, &animated, root.clone(), &packets).unwrap());
                for fault in 0..6 {
                    let mut trial = RecoveryPose::default();
                    trial.display(&motion, parent, &animated, old.clone(), &packets).unwrap();
                    let mut next = root.clone();
                    let mut input = packets.clone();
                    match fault {
                        0 => input.clear(),
                        1 => input.values_mut().next().unwrap().0 += 1,
                        2 => input.values_mut().next().unwrap().1.bodies[0] ^= 1,
                        3 => next.tick += 2,
                        4 => next.walker += 1,
                        _ if free => next.pelvis[0] += 0.001,
                        _ => next.mode = Mode::Driven as i32,
                    }
                    assert_eq!(
                        trial.display(&motion, parent, &animated, next.clone(), &input).unwrap(),
                        motion.display_pose(parent, &animated, &next, None).unwrap()
                    );
                    assert!(!trial.has_pair());
                }
            }
            println!("{body} fresh {fresh}, held {held:?}, max pelvis gap {gap} m");
            println!("stationary free pairs {settled}");
            assert!(settled >= 5);
            assert_eq!(fresh, 72);
            assert_eq!(held, [0, 15, 45]);
            assert!(gap < 0.05);
        }
    }

    #[test]
    fn one_subject_through_cooldown_without_retargeting() {
        let mut camera = Recovery { armed: true, ..default() };
        let draw = |camera: &mut Recovery| camera.sample(0., 1. / 60., |_, _| None);
        camera.select(Vec3::ZERO, [(7, Vec3::Z * 13.)].into_iter());
        assert!(draw(&mut camera).is_none());
        camera.select(Vec3::ZERO, [(7, Vec3::Z), (5, Vec3::X)].into_iter());
        assert_eq!(camera.subject.unwrap().0, 5);
        assert!(draw(&mut camera).is_some());
        camera.select(Vec3::ZERO, [(7, Vec3::ZERO), (5, Vec3::X * 2.)].into_iter());
        assert_eq!(camera.subject.unwrap().0, 5);
        camera.select(Vec3::ZERO, [(7, Vec3::ZERO)].into_iter());
        assert!(draw(&mut camera).is_none() && camera.heading.is_none() && !camera.armed);
    }

    #[test]
    fn only_a_valid_rise_can_take_the_view_and_arrows_cancel() {
        use osage_sdk::v0::{
            Component, ComponentType, EntityEnter, SchemaBundle, ServerMessage, Welcome, server_message::Message,
        };
        use prost::Message as _;
        let mut world = Replica::new(&Welcome {
            schemas: Some(SchemaBundle {
                types: vec![ComponentType { id: 1, name: ROOT.into(), ..default() }],
                ..default()
            }),
            ..default()
        });
        let mut camera = Recovery::default();
        use Request::{Cancel, Keep, Toggle};
        let mut update = |camera: &mut Recovery, request: Request, mode: Mode, id, x| {
            let root =
                Root { walker: id, tick: 20, mode: mode as i32, phase: 0.5, pelvis: vec![x, 0.3, 1., 0., 0., 0., 1.] };
            world.apply(&ServerMessage {
                message: Some(Message::EntityEnter(EntityEnter {
                    entity: 2,
                    components: vec![Component { r#type: 1, value: root.encode_to_vec() }],
                    ..default()
                })),
            });
            camera.update(request, Some(&world), [2].into_iter(), Vec3::ZERO);
            camera.sample(0., 1. / 60., |_, _| None)
        };
        assert!(update(&mut camera, Keep, Mode::RiseUp, 2, 0.).is_none());
        assert!(update(&mut camera, Toggle, Mode::Free, 2, 0.).is_none());

        assert!(update(&mut camera, Keep, Mode::RiseUp, 3, 0.).is_none());
        assert!(update(&mut camera, Keep, Mode::RiseUp, 2, f32::NAN).is_none());
        let (eye, look) = update(&mut camera, Keep, Mode::RiseDown, 2, 0.).unwrap();
        assert!((look * Vec3::NEG_Z).dot((Vec3::new(0., 0.58, 1.) - eye).normalize()) > 0.999);
        assert!(update(&mut camera, Keep, Mode::Cooldown, 2, 0.).is_some());
        assert!(update(&mut camera, Cancel, Mode::Cooldown, 2, 0.).is_none());
        assert!(camera.status().is_none());
    }
}
