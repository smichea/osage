// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::network::Update;
use anyhow::{Result, ensure};
use bevy::prelude::*;
use crossbeam_channel::Receiver;
use serde::Deserialize;
use std::path::Path;

#[derive(Deserialize)]
pub(super) struct Waypoint {
    xz: [f32; 2],
    y: f32,
    distance_m: f32,
}

impl Waypoint {
    fn position(&self) -> Vec3 {
        Vec3::new(self.xz[0], self.y, self.xz[1])
    }
}

/// The camera follows the ground profile recorded in the verified route.
pub(super) struct Route(Vec<Waypoint>);

impl Route {
    pub(super) fn new(points: Vec<Waypoint>) -> Result<Self> {
        ensure!(points.len() >= 2 && points[0].distance_m == 0., "visit route needs a start at zero and an end");
        for p in &points {
            ensure!(p.position().is_finite() && p.distance_m.is_finite(), "non-finite visit waypoint");
        }
        for pair in points.windows(2) {
            ensure!(pair[1].distance_m > pair[0].distance_m && pair[1].xz != pair[0].xz, "degenerate visit segment");
        }
        Ok(Self(points))
    }

    fn length(&self) -> f32 {
        self.0.last().unwrap().distance_m
    }

    fn camera(&self, distance: f32, reverse: bool) -> Transform {
        // At a turn, face the segment we're about to enter in the direction of travel.
        let end = self
            .0
            .partition_point(|p| if reverse { p.distance_m < distance } else { p.distance_m <= distance })
            .clamp(1, self.0.len() - 1);
        let (a, b) = (&self.0[end - 1], &self.0[end]);
        let fraction = ((distance - a.distance_m) / (b.distance_m - a.distance_m)).clamp(0., 1.);
        let ground = a.position().lerp(b.position(), fraction);
        let mut heading = b.position() - a.position();
        heading.y = 0.;
        if reverse {
            heading = -heading;
        }
        Transform::from_translation(ground + Vec3::Y * 1.65).looking_to(heading, Vec3::Y)
    }
}

struct WalkView {
    route: Route,
    distance: f32,
    reverse: bool,
    door_view: bool,
    door_camera: Transform,
    visual: String,
}

#[derive(Resource)]
struct VisitWindow {
    inbox: Receiver<Update>,
    district: Option<Entity>,
    frame: Option<Entity>,
    leaf: Option<Entity>,
    angle: f32,
    walk: Option<WalkView>,
    status: String,
}

pub(super) fn run(dir: &Path, inbox: Receiver<Update>) -> Result<()> {
    let mut app = App::new();
    app.add_plugins(DefaultPlugins.set(AssetPlugin { file_path: dir.to_string_lossy().into_owned(), ..default() }))
        // Match the daylight background of the browser's Grenelle ground route.
        .insert_resource(ClearColor(Color::srgb_u8(0xaf, 0xc4, 0xd3)))
        .insert_resource(VisitWindow {
            inbox,
            district: None,
            frame: None,
            leaf: None,
            angle: 0.,
            walk: None,
            status: "connexion".into(),
        })
        .add_systems(Startup, |mut commands: Commands| {
            commands.spawn((Camera3d::default(), Transform::default()));
            commands.spawn((
                DirectionalLight { illuminance: 13000., ..default() },
                Transform::from_xyz(-8., 12., 7.).looking_at(Vec3::ZERO, Vec3::Y),
            ));
        })
        .add_systems(Update, (receive, navigate).chain());
    ensure!(app.run().is_success(), "native visit window failed");
    Ok(())
}

fn receive(
    mut commands: Commands,
    mut view: ResMut<VisitWindow>,
    assets: Res<AssetServer>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    while let Ok(update) = view.inbox.try_recv() {
        match update {
            Update::Scene { visual, door, route } => {
                if view.walk.as_ref().is_some_and(|walk| walk.visual == visual) {
                    continue;
                }
                if let Some(old) = view.district.take() {
                    commands.entity(old).despawn();
                }
                if let Some(old) = view.frame.take() {
                    commands.entity(old).despawn();
                }
                view.district = Some(commands.spawn(WorldAssetRoot(assets.load(format!("{visual}#Scene0")))).id());
                view.walk = Some(WalkView {
                    route,
                    distance: 0.,
                    reverse: false,
                    door_view: false,
                    visual,
                    door_camera: Transform::from_translation(door.eye.into())
                        .looking_at(Vec3::from(door.target), Vec3::Y),
                });
                let frame =
                    commands.spawn((Transform::from_translation(door.hinge.into()), Visibility::Inherited)).id();
                let leaf = commands.spawn((ChildOf(frame), Transform::IDENTITY, Visibility::Hidden)).id();
                let cube = meshes.add(Cuboid::new(1., 1., 1.));
                for part in door.parts {
                    let [r, g, b] = part.rgb;
                    commands.spawn((
                        ChildOf(if part.leaf { leaf } else { frame }),
                        Mesh3d(cube.clone()),
                        MeshMaterial3d(
                            materials.add(StandardMaterial { base_color: Color::srgb_u8(r, g, b), ..default() }),
                        ),
                        Transform::from_translation(part.center.into()).with_scale(part.size.into()),
                    ));
                }
                view.frame = Some(frame);
                view.leaf = Some(leaf);
                view.angle = door.angle_deg;
                view.status = "en attente de la porte".into();
            }
            Update::State(state) => {
                let open = state["open"] == true;
                if let Some(leaf) = view.leaf {
                    commands.entity(leaf).insert((
                        Visibility::Inherited,
                        Transform::from_rotation(Quat::from_rotation_y(if open {
                            view.angle.to_radians()
                        } else {
                            0.
                        })),
                    ));
                }
                view.status = format!(
                    "porte {} · révision {}",
                    if open { "ouverte" } else { "fermée" },
                    state["revision"].as_str().unwrap_or("?")
                );
            }
            Update::Offline(reason) => {
                if let Some(leaf) = view.leaf {
                    commands.entity(leaf).insert(Visibility::Hidden);
                }
                view.status = reason;
            }
        }
    }
}

fn navigate(
    mut view: ResMut<VisitWindow>,
    keys: Res<ButtonInput<KeyCode>>,
    time: Res<Time>,
    mut camera: Single<&mut Transform, With<Camera3d>>,
    mut window: Single<&mut Window>,
) {
    let forward = keys.any_pressed([KeyCode::ArrowUp, KeyCode::KeyW, KeyCode::KeyZ]);
    let back = keys.any_pressed([KeyCode::ArrowDown, KeyCode::KeyS]);
    let direction = i8::from(forward) - i8::from(back);
    let focus = keys.just_pressed(KeyCode::KeyF);
    if !view.is_changed() && direction == 0 && !focus {
        return;
    }
    let VisitWindow { walk, status, .. } = &mut *view;
    let Some(walk) = walk else {
        window.title = format!("Grenelle · {status}");
        return;
    };
    let length = walk.route.length();
    if focus {
        walk.door_view = true;
        walk.distance = length;
    } else if direction != 0 {
        walk.door_view = false;
        walk.reverse = direction < 0;
        walk.distance = (walk.distance + f32::from(direction) * 1.65 * time.delta_secs().min(0.1)).clamp(0., length);
    }
    **camera = if walk.door_view { walk.door_camera } else { walk.route.camera(walk.distance, walk.reverse) };
    let distance = walk.distance;
    let mode = if walk.door_view { "vue porte" } else { "parcours" };
    window.title = format!("Grenelle · {mode} {distance:.2} / {length:.2} m · {status} · ↑ quai · ↓ pont · F porte");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn camera_follows_the_recorded_ground_and_faces_the_next_segment_in_either_direction() {
        let route = Route::new(vec![
            Waypoint { xz: [0., 0.], y: 2., distance_m: 0. },
            Waypoint { xz: [3., 0.], y: 3., distance_m: 3. },
            Waypoint { xz: [3., -4.], y: 4., distance_m: 7. },
        ])
        .unwrap();
        let halfway = route.camera(1.5, false);
        assert!(halfway.translation.distance(Vec3::new(1.5, 4.15, 0.)) < 1e-5);
        let corner = route.camera(3., false);
        assert!(corner.forward().dot(Vec3::NEG_Z) > 0.9999);
        assert!(route.camera(3., true).forward().dot(Vec3::NEG_X) > 0.9999);
        assert!(route.camera(8., false).translation.distance(Vec3::new(3., 5.65, -4.)) < 1e-5);
        assert!(route.camera(-1., true).translation.distance(Vec3::new(0., 3.65, 0.)) < 1e-5);
    }

    #[test]
    #[ignore = "set OSAGE_VISIT_ROUTE to the verified route-path.json"]
    fn camera_visits_every_registered_route_point_from_either_direction() -> Result<()> {
        let path = std::env::var("OSAGE_VISIT_ROUTE")?;
        #[derive(Deserialize)]
        struct Fixture {
            route: Vec<Waypoint>,
        }
        let fixture: Fixture = serde_json::from_slice(&std::fs::read(path)?)?;
        let route = Route::new(fixture.route)?;
        ensure!((route.length() - 93.46).abs() < 0.01);
        for p in &route.0 {
            for reverse in [false, true] {
                let camera = route.camera(p.distance_m, reverse);
                ensure!(camera.translation.distance(p.position() + Vec3::Y * 1.65) < 0.0001);
            }
        }
        println!("{} waypoints in both directions, {:.3} m", route.0.len(), route.length());
        Ok(())
    }
}
