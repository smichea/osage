// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A read-only visit tied to the local street, the replicated manifest and one authored car.
use bevy::prelude::*;
use osage_sdk::{World as Replica, WorldEvent, components, types};
use osage_world_paris::{
    proto, types as paris,
    walk::camera::{Hit, RideRig, RideView},
};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

#[derive(Resource)]
pub struct Ride {
    digest: [u8; 32],
    key: String,
    section: Option<u64>,
    actor: Option<u64>,
    target: Option<(Vec3, Quat)>,
    rig: RideRig,
    pub view: Option<RideView>,
}

impl Ride {
    pub fn load(manifest: &Path, visual_path: &Path) -> anyhow::Result<Self> {
        let bytes = fs::read(manifest)?;
        let visit: serde_json::Value = serde_json::from_slice(&bytes)?;
        anyhow::ensure!(visit["version"] == 1 && visit["scene"] == "grenelle-ground", "expected a Grenelle visit");
        let files = &visit["files"];
        let hex = |bytes: &[u8]| Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect::<String>();
        let visual = fs::read(visual_path)?;
        anyhow::ensure!(files["visual"]["sha256"] == hex(&visual), "street differs from visit");
        let role = &files["roadVehicle"];
        let hash = role["sha256"].as_str().ok_or_else(|| anyhow::anyhow!("missing roadVehicle"))?;
        anyhow::ensure!(hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()), "invalid roadVehicle digest");
        let path = format!("objects/{hash}.json");
        anyhow::ensure!(role["path"] == path, "invalid roadVehicle path");
        let root =
            manifest.parent().and_then(Path::parent).ok_or_else(|| anyhow::anyhow!("expected store/manifests/FILE"))?;
        let data = fs::read(root.join(path))?;
        anyhow::ensure!(hex(&data) == hash, "roadVehicle differs from visit");
        let spec: serde_json::Value = serde_json::from_slice(&data)?;
        let key = spec["id"].as_str().unwrap_or_default();
        anyhow::ensure!(
            spec["version"] == 1 && spec["collider"] == "collider/road" && !key.is_empty(),
            "invalid vehicle role"
        );
        Ok(Self::new(Sha256::digest(bytes).into(), key.into()))
    }

    fn new(digest: [u8; 32], key: String) -> Self {
        Self { digest, key, section: None, actor: None, target: None, rig: RideRig::default(), view: None }
    }

    pub fn clear(&mut self) {
        self.section = None;
        self.actor = None;
        self.target = None;
        self.reset_view();
    }

    fn reset_view(&mut self) {
        self.rig = RideRig::default();
        self.view = None;
    }

    pub fn observe(&mut self, world: &Replica, event: &WorldEvent) {
        let id = match event {
            WorldEvent::Entered(id) | WorldEvent::Left(id) => *id,
            WorldEvent::Changed { entity, type_name }
                if matches!(type_name.as_str(), paris::WORLD | paris::ROAD_VEHICLE | types::TRANSFORM) =>
            {
                *entity
            }
            _ => return,
        };
        if let Some(section) = world.get::<proto::World>(id, paris::WORLD) {
            if section.manifest_sha256.as_slice() == self.digest {
                self.section = Some(id);
            } else {
                self.section = None;
                self.reset_view();
            }
        } else if self.section == Some(id) {
            self.section = None;
            self.reset_view();
        }
        if self.actor.is_some_and(|actor| actor != id) {
            return;
        }
        if world.get::<proto::RoadVehicle>(id, paris::ROAD_VEHICLE).is_none_or(|marker| marker.id != self.key) {
            if self.actor == Some(id) {
                self.actor = None;
                self.target = None;
                self.reset_view();
            }
            return;
        }
        self.actor = Some(id);
        self.target = world.get::<components::Transform>(id, types::TRANSFORM).and_then(|t| {
            let p = t.translation?;
            let q = t.rotation?;
            Some((Vec3::new(p.x, p.y, p.z), Quat::from_xyzw(q.x, q.y, q.z, q.w)))
        });
        if self.target.is_none() {
            self.reset_view();
        }
    }

    pub fn sample(&mut self, follow: bool, dt: f32, cast: impl FnMut(Vec3, Vec3) -> Option<Hit>) -> Option<&RideView> {
        self.section?;
        let id = self.actor?;
        let (p, q) = self.target?;
        self.view = self.rig.sample(id, p, q, follow, dt, cast);
        self.view.as_ref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_sdk::v0::{
        Component, ComponentType, EntityEnter, EntityLeave, SchemaBundle, ServerMessage, Welcome,
        server_message::Message,
    };
    use prost::Message as _;

    fn replica() -> Replica {
        Replica::new(&Welcome {
            schemas: Some(SchemaBundle {
                types: [paris::WORLD, paris::ROAD_VEHICLE, types::TRANSFORM]
                    .into_iter()
                    .enumerate()
                    .map(|(i, name)| ComponentType { id: i as u32 + 1, name: name.into(), ..default() })
                    .collect(),
                ..default()
            }),
            ..default()
        })
    }

    fn feed(ride: &mut Ride, world: &mut Replica, message: Message) {
        for event in world.apply(&ServerMessage { message: Some(message) }) {
            ride.observe(world, &event);
        }
    }

    fn enter(entity: u64, components: Vec<Component>) -> Message {
        Message::EntityEnter(EntityEnter { entity, components, ..default() })
    }

    fn section(hash: [u8; 32]) -> Message {
        enter(
            1,
            vec![Component {
                r#type: 1,
                value: proto::World { manifest_sha256: hash.to_vec(), ..default() }.encode_to_vec(),
            }],
        )
    }

    fn pose([x, y, z]: [f32; 3], q: [f32; 4]) -> Component {
        Component {
            r#type: 3,
            value: components::Transform {
                translation: Some(osage_sdk::math::Vec3 { x, y, z }),
                rotation: Some(osage_sdk::math::Quat { x: q[0], y: q[1], z: q[2], w: q[3] }),
                ..default()
            }
            .encode_to_vec(),
        }
    }

    fn car(entity: u64, key: &str, position: Component) -> Message {
        enter(
            entity,
            vec![Component { r#type: 2, value: proto::RoadVehicle { id: key.into() }.encode_to_vec() }, position],
        )
    }

    #[test]
    fn only_a_matching_visit_and_actor_can_move_the_eye() {
        let mut ride = Ride::new([3; 32], "car".into());
        let mut world = replica();
        let vehicle = |id, key: &str| car(id, key, pose([id as f32, 0., 0.], [0., 0., 0., 1.]));
        let eye = |ride: &mut Ride| ride.sample(false, 0., |_, _| None).map(|v| v.eye.x);
        let leave = |entity| Message::EntityLeave(EntityLeave { entity, ..default() });
        feed(&mut ride, &mut world, vehicle(2, "wrong"));
        feed(&mut ride, &mut world, vehicle(3, "car"));
        feed(&mut ride, &mut world, section([4; 32]));
        assert_eq!(eye(&mut ride), None);
        feed(&mut ride, &mut world, leave(1));
        feed(&mut ride, &mut world, section([3; 32]));
        feed(&mut ride, &mut world, vehicle(4, "car"));
        assert_eq!(eye(&mut ride), Some(3.));
        feed(&mut ride, &mut world, leave(3));
        assert_eq!(eye(&mut ride), None);
        feed(&mut ride, &mut world, vehicle(5, "car"));
        assert_eq!(eye(&mut ride), Some(5.));
        feed(&mut ride, &mut world, leave(1));
        assert_eq!(eye(&mut ride), None);
        ride.clear();
        assert_eq!(eye(&mut ride), None);
    }

    #[test]
    #[ignore = "requires the two deck crossings exported by check-road-view.mjs"]
    fn compare_browser_crossings() {
        use osage_sdk::v0::{EntityComponent, StateDatagram};
        use osage_world_paris::walk::camera::Surface;
        let dir = std::path::PathBuf::from(std::env::var_os("OSAGE_RIDE_REPLAY").unwrap());
        for surface in ["dry", "wet"] {
            let data: serde_json::Value =
                serde_json::from_slice(&fs::read(dir.join(format!("{surface}.json"))).unwrap()).unwrap();
            let vertices: Vec<[f32; 3]> = serde_json::from_value(data["vertices"].clone()).unwrap();
            let indices = (0..vertices.len() as u32).step_by(3).map(|i| [i, i + 1, i + 2]).collect();
            let scene = Surface::new(vertices.into_iter().map(Vec3::from_array).collect(), indices).unwrap();
            let runs = data["runs"].as_array().unwrap();
            assert_eq!(runs.len(), 6);
            for run in runs {
                let mut ride = Ride::load(
                    Path::new(data["manifest"].as_str().unwrap()),
                    Path::new(data["visual"].as_str().unwrap()),
                )
                .unwrap();
                let mut world = replica();
                let hash = ride.digest;
                feed(&mut ride, &mut world, section(hash));
                let follow = run["mode"] == "chase";
                let dt = 1. / run["hz"].as_f64().unwrap() as f32;
                let rows = run["rows"].as_array().unwrap();
                assert!(rows.len() > 500);
                let mut max_error = 0_f32;
                for (i, row) in rows.iter().enumerate() {
                    let component = pose(
                        serde_json::from_value(row[0].clone()).unwrap(),
                        serde_json::from_value(row[1].clone()).unwrap(),
                    );
                    let event = if i == 0 {
                        car(3, "grenelle-bridge-car", component)
                    } else {
                        Message::State(StateDatagram {
                            tick: i as u64,
                            values: vec![EntityComponent { entity: 3, component: Some(component) }],
                            ..default()
                        })
                    };
                    feed(&mut ride, &mut world, event);
                    let view = ride.sample(follow, dt, |p, q| scene.cast(p, q)).unwrap();
                    let expected = |i: usize| Vec3::from_array(serde_json::from_value(row[i].clone()).unwrap());
                    max_error = max_error.max(view.eye.distance(expected(2)));
                    assert!(view.direction.distance(expected(3)) < 0.0001);
                }
                println!(
                    "{surface} {} {} {} frames, maximum eye error {max_error} m",
                    run["source"],
                    run["mode"],
                    rows.len()
                );
                assert!(max_error < 0.001);
            }
        }
    }
}
