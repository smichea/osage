// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

fn camera_effects(camera: EntityRef) -> [bool; 4] {
    [
        camera.contains::<Bloom>(),
        camera.contains::<MotionBlur>(),
        camera.contains::<ScreenSpaceAmbientOcclusion>(),
        camera.contains::<ContactShadows>(),
    ]
}

#[test]
fn blur_observes_only_managed_additions_and_stays_quiet_at_constant_speed() {
    let mut app = App::new();
    app.insert_resource(crate::Tier::T3).init_resource::<crate::Look>().add_plugins(crate::post::PostPlugin);
    // The application can build a camera before installing its clock.
    let early = app.world_mut().spawn((OsageCamera, MotionBlur::default())).id();
    let mut time = Time::<()>::default();
    time.advance_by(std::time::Duration::from_secs_f32(1.0 / 30.0));
    app.insert_resource(time);
    let unmanaged = app.world_mut().spawn(MotionBlur { shutter_angle: 0.1, ..default() }).id();
    assert_eq!(app.world().get::<MotionBlur>(unmanaged).unwrap().shutter_angle, 0.1);
    app.update();
    let blur = app.world().entity(early).get_ref::<MotionBlur>().unwrap();
    assert!((blur.shutter_angle - 0.25).abs() < 1e-5);
    let tick = blur.last_changed();
    app.update();
    assert_eq!(app.world().entity(early).get_ref::<MotionBlur>().unwrap().last_changed(), tick);
    app.world_mut().entity_mut(early).insert(MotionBlur { samples: 8, ..default() });
    let replaced = app.world().get::<MotionBlur>(early).unwrap();
    assert!((replaced.shutter_angle - 0.25).abs() < 1e-5);
    assert_eq!(replaced.samples, 8);
}

#[test]
fn cameras_follow_the_governor_through_a_failed_trial_and_recovery() {
    use bevy::time::{TimePlugin, TimeUpdateStrategy};
    use std::time::Duration;

    fn spawn_late(mut commands: Commands, pace: Res<Pace>, mut spawned: Local<bool>) {
        if pace.rung == 3 && !*spawned {
            commands.spawn(OsageCamera);
            *spawned = true;
        }
    }

    let mut app = App::new();
    app.add_plugins(TimePlugin)
        .insert_resource(crate::Tier::T3)
        .init_resource::<crate::TracedLight>()
        .init_resource::<crate::Look>()
        .insert_resource(FrameTarget(Some(60.0)))
        .init_resource::<Assets<StandardMaterial>>()
        .add_message::<AssetEvent<StandardMaterial>>()
        .add_plugins((
            crate::post::PostPlugin,
            crate::ambient_occlusion::AmbientOcclusionPlugin,
            crate::shadows::ShadowsPlugin,
            PacePlugin,
        ))
        .add_systems(PostUpdate, spawn_late);
    app.world_mut().spawn(OsageCamera);
    app.update();

    let mut cameras = app.world_mut().query_filtered::<EntityRef, With<OsageCamera>>();
    let mut path = vec![0];
    for _ in 0..3_000 {
        // The first trial with effects still costs too much. After its
        // rollback the same scene has enough headroom at every rung.
        let before = *path.last().unwrap();
        let hz = if before < 3 && path.len() < 6 { 45.0 } else { 60.0 };
        let dt = Duration::from_secs_f32(1.0 / hz);
        app.insert_resource(TimeUpdateStrategy::ManualDuration(dt));
        app.update();
        let rung = app.world().resource::<Pace>().rung;
        if rung != before {
            path.push(rung);
        }
        for camera in cameras.iter(app.world()) {
            assert_eq!(camera_effects(camera), [rung < 3; 4], "{path:?}");
            if let Some(blur) = camera.get::<MotionBlur>() {
                assert_eq!(blur.samples, 4);
                assert!((blur.shutter_angle - hz / 120.0).abs() < 1e-5, "{path:?} at {hz} Hz: {}", blur.shutter_angle);
            }
        }
        if path.len() == 9 {
            break;
        }
    }
    assert_eq!(path, [0, 1, 2, 3, 2, 3, 2, 1, 0]);
    assert_eq!(cameras.iter(app.world()).count(), 2);
}

#[test]
fn late_cameras_follow_the_same_budget_as_existing_cameras() {
    use crate::{Look, Tier, TracedLight, ambient_occlusion, post};
    use bevy::anti_alias::{fxaa::Fxaa, taa::TemporalAntiAliasing};

    fn spawn(mut commands: Commands) {
        commands.spawn(OsageCamera);
    }

    let mut active = Vec::new();
    for (tier, traced, expected) in [
        (Tier::T1, false, [false; 4]),
        (Tier::T2, false, [true, false, false, false]),
        (Tier::T3, false, [true; 4]),
        (Tier::T4, false, [true; 4]),
        (Tier::T4, true, [true, true, false, false]),
    ] {
        let mut app = App::new();
        app.insert_resource(tier)
            .insert_resource(TracedLight(traced))
            .init_resource::<Look>()
            .init_resource::<Time>()
            .insert_resource(Pace { rung: 3, ..default() })
            .add_plugins((post::PostPlugin, ambient_occlusion::AmbientOcclusionPlugin, crate::shadows::ShadowsPlugin))
            .add_systems(PostUpdate, spawn.run_if(run_once))
            .add_systems(Last, effects);
        let early = app.world_mut().spawn(OsageCamera).id();
        app.update();
        // The post-update camera first gets its tier settings on this frame.
        app.update();
        let world = app.world_mut();
        let mut cameras = world.query_filtered::<EntityRef, With<OsageCamera>>();
        assert_eq!(cameras.iter(world).count(), 2);
        assert_eq!(camera_effects(world.entity(early)), [false; 4]);
        for camera in cameras.iter(world) {
            if camera.id() != early {
                active.push(camera_effects(camera));
            }
            assert_eq!(camera.contains::<Fxaa>(), tier <= Tier::T2);
            assert_eq!(camera.contains::<TemporalAntiAliasing>(), tier >= Tier::T3);
        }
        world.resource_mut::<Pace>().rung = 2;
        app.update();
        for camera in cameras.iter(app.world()) {
            assert_eq!(camera_effects(camera), expected);
            assert!(!camera.contains::<Stash>());
        }
    }
    assert_eq!(active, [[false; 4]; 5]);
}

#[test]
fn a_new_setting_wins_during_a_cut_and_during_recovery() {
    fn replace(mut commands: Commands, camera: Single<Entity, With<OsageCamera>>, value: Res<Pace>) {
        let intensity = if value.rung().effects { 0.75 } else { 0.5 };
        commands.entity(*camera).insert(Bloom { intensity, ..Bloom::NATURAL });
    }

    let mut app = App::new();
    app.insert_resource(Pace { rung: 3, ..default() }).add_systems(Last, (replace, effects).chain_ignore_deferred());
    let id = app.world_mut().spawn((OsageCamera, Bloom::NATURAL, MotionBlur { samples: 4, ..default() })).id();
    app.update();
    let camera = app.world().entity(id);
    assert_eq!(camera_effects(camera), [false; 4]);
    assert_eq!(camera.get::<Stash>().unwrap().bloom.as_ref().unwrap().intensity, 0.5);
    app.world_mut().resource_mut::<Pace>().rung = 2;
    app.update();
    let camera = app.world().entity(id);
    assert_eq!(camera.get::<Bloom>().unwrap().intensity, 0.75);
    assert_eq!(camera.get::<MotionBlur>().unwrap().samples, 4);
}

#[test]
fn late_changes_merge_per_camera_and_unmarking_returns_the_effects() {
    let mut app = App::new();
    app.insert_resource(Pace { rung: 3, ..default() }).add_systems(Last, effects);
    let one = app.world_mut().spawn((OsageCamera, Bloom::NATURAL, ContactShadows::default())).id();
    let two = app.world_mut().spawn((OsageCamera, Bloom::NATURAL)).id();
    let empty = app.world_mut().spawn(OsageCamera).id();
    app.update();
    let written = app.world().entity(two).get_ref::<Stash>().unwrap().last_changed();
    app.world_mut().entity_mut(one).insert(Bloom { intensity: 0.4, ..Bloom::NATURAL });
    app.update();
    assert_eq!(camera_effects(app.world().entity(one)), [false; 4]);
    app.world_mut().entity_mut(one).remove::<OsageCamera>();
    app.update();
    let camera = app.world().entity(one);
    assert_eq!(camera_effects(camera), [true, false, false, true]);
    assert_eq!(camera.get::<Bloom>().unwrap().intensity, 0.4);
    assert!(!camera.contains::<Stash>());
    assert!(!app.world().entity(empty).contains::<Stash>());
    assert_eq!(app.world().entity(two).get_ref::<Stash>().unwrap().last_changed(), written);
    app.world_mut().resource_mut::<Pace>().rung = 2;
    app.update();
    assert_eq!(app.world().entity(two).get::<Bloom>().unwrap().intensity, Bloom::NATURAL.intensity);
}
