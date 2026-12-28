// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

#[path = "../../support/animated_app.rs"]
mod animated_app;

use crate::{scene::Sector, view};
use anyhow::{Result, ensure};
use bevy::{prelude::*, time::TimeUpdateStrategy, transform::TransformSystems};
use osage_humans::{Body, FootGround, Human, HumansPlugin, Move, Outfit, PlannedHumanSteps, Skeleton, Tone};
use osage_render::{OsageCamera, OsageRenderPlugin, Sun, Technique, Tier};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

const SPEED: f32 = 1.4;
const RADIUS: f32 = 2.;

// Only the named road top is traversable on this route. The railway crosses above it.
#[derive(Clone, Resource)]
struct Deck {
    faces: Arc<[[Vec3; 3]]>,
    y: f32,
}

impl Deck {
    fn read(scene: &Sector) -> Result<Self> {
        let y =
            scene.supports.iter().find(|s| s.id == "road").ok_or_else(|| anyhow::anyhow!("missing road support"))?.y;
        let mesh =
            scene.colliders.iter().find(|c| c.id == "road").ok_or_else(|| anyhow::anyhow!("missing road mesh"))?;
        let faces: Vec<_> = mesh
            .triangles
            .iter()
            .map(|t| t.map(|i| Vec3::from(mesh.vertices[i as usize])))
            .filter(|face| face.iter().all(|v| v.y == y))
            .collect();
        ensure!(!faces.is_empty(), "road support has no top faces");
        Ok(Self { faces: faces.into(), y })
    }

    fn height(&self, point: Vec3) -> Option<f32> {
        osage_objects::first_hit(
            [point.x, self.y + 1., point.z],
            [point.x, self.y - 1., point.z],
            self.faces.iter().map(|f| f.map(|p| p.to_array())),
        )
        .map(|d| self.y + 1. - d as f32)
    }

    fn ground(&self) -> FootGround {
        let (points, soles) = (self.clone(), self.clone());
        FootGround::new(0.2, move |p| points.height(p)).with_surface_lift(move |sole, range| {
            if !range.contains(&soles.y) {
                return None;
            }
            soles.faces.iter().filter_map(|&face| osage_humans::triangle_support_lift(sole, face)).reduce(f32::max)
        })
    }

    fn pose(&self, angle: f32) -> Transform {
        let (s, c) = angle.sin_cos();
        Transform::from_xyz(RADIUS * s, self.y, 8.5 + RADIUS * c)
            .with_rotation(Quat::from_rotation_y(angle + std::f32::consts::FRAC_PI_2))
    }
}

#[derive(Component, Default)]
struct Walker {
    angle: f32,
}

fn advance(time: Res<Time>, deck: Res<Deck>, mut walkers: Query<(&mut Walker, &mut Transform), With<Skeleton>>) {
    for (mut walker, mut transform) in &mut walkers {
        walker.angle = (walker.angle + time.delta_secs() * SPEED / RADIUS).rem_euclid(std::f32::consts::TAU);
        *transform = deck.pose(walker.angle);
    }
}

fn camera(root: Vec3) -> Transform {
    Transform::from_translation(root + Vec3::new(2.3, 1.65, 2.8)).looking_at(root + Vec3::Y, Vec3::Y)
}

fn frame(
    walker: Single<&Transform, With<Walker>>,
    mut cam: Single<&mut Transform, (With<OsageCamera>, Without<Walker>)>,
) {
    **cam = camera(walker.translation);
}

fn viewer(assets: &Path, scene: Sector, start: Transform, shot: Option<PathBuf>) -> Result<App> {
    let assets = AssetPlugin { file_path: assets.canonicalize()?.to_string_lossy().into_owned(), ..default() };
    let window = Window { title: "Osage · Bir-Hakeim · Promenade".into(), ..default() };
    let mut app = view::render_app(assets, window, shot.is_some());
    if let Some(path) = shot {
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            std::fs::create_dir_all(parent)?;
        }
        app.insert_resource(osage_render::resolution::Output(Some(UVec2::new(640, 360))))
            .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs_f64(1. / 60.)))
            .add_systems(
                Update,
                move |mut cmd: Commands,
                      picture: Option<Res<osage_render::resolution::Picture>>,
                      ready: Query<&osage_humans::FootCyclePhase, With<Walker>>,
                      mut frames: Local<u32>| {
                    if let Some(picture) = picture
                        && !ready.is_empty()
                    {
                        *frames += 1;
                        if *frames == 30 {
                            view::save_picture(&mut cmd, &picture, path.clone());
                        }
                    }
                },
            );
    }
    app.add_plugins((
        HumansPlugin,
        OsageRenderPlugin { tier: Tier::T2, without: vec![Technique::Upscaling] },
        crate::compressed_texture::CompressionPlugin,
    ))
    .init_resource::<view::InstanceMaterials>()
    .insert_resource(view::SectorDetail { full: true })
    .insert_resource(scene)
    .add_systems(Startup, view::draw_sector)
    .add_systems(
        PostUpdate,
        view::preserve_affines
            .after(TransformSystems::Propagate)
            .before(bevy::camera::visibility::VisibilitySystems::CheckVisibility),
    )
    .add_systems(Update, frame.after(advance));
    app.world_mut().spawn((OsageCamera, Camera3d::default(), camera(start.translation)));
    app.world_mut().spawn((
        Sun,
        DirectionalLight { shadow_maps_enabled: true, ..default() },
        Transform::from_xyz(-480., 730., 350.).looking_at(Vec3::ZERO, Vec3::Y),
    ));
    Ok(app)
}

pub fn cli(mut args: impl Iterator<Item = String>) -> Result<()> {
    let mode = args.next();
    let shot = if mode.as_deref() == Some("--shot") {
        Some(PathBuf::from(args.next().ok_or_else(|| anyhow::anyhow!("--shot needs a PNG path"))?))
    } else {
        None
    };
    ensure!(
        matches!(mode.as_deref(), None | Some("--trace" | "--trace-clip" | "--shot")) && args.next().is_none(),
        "usage: ville-paris --walk-bridge [--trace | --trace-clip | --shot FILE.png]"
    );
    let trace = matches!(mode.as_deref(), Some("--trace" | "--trace-clip"));
    let assets = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets");
    ensure!(osage_humans::installed(&assets), "install the Quaternius humanoid assets listed in assets/manifest.toml");
    let scene = Sector::read(crate::scene::DEFAULT)?;
    let deck = Deck::read(&scene)?;
    let start = deck.pose(0.);
    let mut app =
        if trace { animated_app::animated_app(HumansPlugin, &assets)? } else { viewer(&assets, scene, start, shot)? };
    app.insert_resource(deck.ground()).insert_resource(deck).add_systems(Update, advance);
    let actor = app
        .world_mut()
        .spawn((
            Walker::default(),
            start,
            Human {
                body: Body::Woman,
                tone: Tone::Light,
                hair: None,
                hair_colour: Color::BLACK,
                outfit: Outfit {
                    top: Color::srgb(0.7, 0.16, 0.05),
                    bottom: Color::srgb(0.12, 0.19, 0.27),
                    shoes: Color::BLACK,
                },
                act: Move::WALK,
                pace: SPEED / Move::WALK.ground_speed_m_s().unwrap(),
                phase: 0.13,
            },
        ))
        .id();
    if mode.as_deref() != Some("--trace-clip") {
        app.world_mut().entity_mut(actor).insert(PlannedHumanSteps::default());
    }
    if !trace {
        ensure!(app.run().is_success(), "pedestrian viewer failed");
        return Ok(());
    }
    trace_steps(app, actor, mode.as_deref() == Some("--trace"))
}

fn trace_steps(mut app: App, actor: Entity, planned: bool) -> Result<()> {
    let waiting = Instant::now();
    while app.world().get::<Skeleton>(actor).is_none() {
        ensure!(waiting.elapsed() < Duration::from_secs(60), "pedestrian skeleton did not load");
        app.update();
        std::thread::sleep(Duration::from_millis(2));
    }
    let bones = &app.world().get::<Skeleton>(actor).unwrap().bones;
    let feet = ["ball_l", "ball_r"].map(|name| bones[name]);
    app.insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs_f64(1. / 60.)));
    println!("tick,root_x,root_y,root_z,left_x,left_y,left_z,right_x,right_y,right_z,deck_y,planned_phase");
    for tick in 1..=600 {
        app.update();
        let world = app.world();
        let root = world.get::<Transform>(actor).unwrap().translation;
        let [left, right] = feet.map(|foot| world.get::<GlobalTransform>(foot).unwrap().translation());
        let deck = world.resource::<Deck>();
        ensure!(
            [root, left, right].iter().all(|&point| point.is_finite() && deck.height(point).is_some()),
            "the walker left the bridge deck at tick {tick}"
        );
        let phase = world.get::<osage_humans::FootCyclePhase>(actor);
        ensure!(tick < 10 || phase.is_some() == planned, "unexpected contact plan at tick {tick}");
        println!(
            "{tick},{},{},{},{},{},{},{},{},{},{},{}",
            root.x,
            root.y,
            root.z,
            left.x,
            left.y,
            left.z,
            right.x,
            right.y,
            right.z,
            deck.y,
            phase.map(|phase| phase.0.to_string()).unwrap_or_default()
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_walk_uses_the_lower_deck_and_stops_at_its_edge() {
        let scene = Sector::read(crate::scene::DEFAULT).unwrap();
        let deck = Deck::read(&scene).unwrap();
        let road = scene.supports.iter().find(|s| s.id == "road").unwrap();
        let rail = scene.supports.iter().find(|s| s.id == "rail").unwrap();
        assert!(rail.y > road.y);
        assert_eq!(deck.height(Vec3::Y * rail.y), Some(road.y));
        assert_eq!(deck.height(Vec3::new(road.high.x + 0.1, road.y, 0.)), None);
        for degree in 0..360 {
            let root = deck.pose((degree as f32).to_radians());
            assert_eq!(deck.height(root.translation), Some(root.translation.y));
        }
    }
}
