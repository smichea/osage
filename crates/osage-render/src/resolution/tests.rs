// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use bevy::{
    anti_alias::taa::TemporalAntiAliasing,
    asset::AssetEventSystems,
    camera::Viewport,
    render::{camera::camera_system, texture::ManualTextureViews},
    window::{WindowCreated, WindowResized, WindowScaleFactorChanged},
};

/// Real camera and asset updates, with a window entity but no window backend.
fn rig() -> App {
    let mut app = App::new();
    app.add_plugins((MinimalPlugins, AssetPlugin::default()))
        .init_asset::<Image>()
        .init_resource::<ManualTextureViews>()
        .add_message::<WindowCreated>()
        .add_message::<WindowResized>()
        .add_message::<WindowScaleFactorChanged>()
        .insert_resource(Tier::T1)
        .init_resource::<LeftOut>()
        .insert_resource(Pace { rung: 1, ..default() })
        .add_plugins(ResolutionPlugin)
        .add_systems(PostStartup, camera_system.in_set(CameraUpdateSystems))
        .add_systems(PostUpdate, camera_system.in_set(CameraUpdateSystems).before(AssetEventSystems));
    app.world_mut().spawn((Window { resolution: (2560, 1440).into(), ..default() }, PrimaryWindow));
    app
}

fn check_view(app: &App, id: Entity, size: UVec2) {
    let picture = app.world().resource::<Picture>();
    let camera = app.world().entity(id);
    assert_eq!(picture.size, size);
    assert_eq!(camera.get::<Camera>().unwrap().physical_target_size(), Some(size));
    assert!(matches!(camera.get::<RenderTarget>(), Some(RenderTarget::Image(i)) if i.handle == picture.image));
}

#[test]
fn area_plugin_leaves_a_renderer_free_app_on_the_standard_image() {
    let mut app = rig();
    app.add_plugins(AreaUpscalingPlugin);
    app.update();
    let image = app.world().resource::<Picture>().image.clone();
    let world = app.world_mut();
    let node = world.query_filtered::<&ImageNode, With<area::SceneImage>>().single(world).unwrap();
    assert_eq!(node.image, image);
}

fn check_aspect(app: &App, id: Entity, size: UVec2) {
    let Projection::Perspective(lens) = app.world().get::<Projection>(id).unwrap() else {
        panic!("expected a perspective camera");
    };
    assert!((lens.aspect_ratio - size.x as f32 / size.y as f32).abs() < 1e-6);
}

fn temporal_rig() -> App {
    let mut app = rig();
    app.insert_resource(Tier::T3)
        .insert_resource(Output(Some(UVec2::new(640, 360))))
        .init_resource::<crate::Look>()
        .add_plugins(crate::post::PostPlugin);
    app
}

/// Read and consume the request as Bevy's TAA extraction does for an active camera.
fn take_reset(app: &mut App, id: Entity) -> bool {
    std::mem::take(&mut app.world_mut().get_mut::<TemporalAntiAliasing>(id).unwrap().reset)
}

#[test]
fn temporal_history_follows_actual_extent_on_the_frame_that_changes() {
    let mut app = temporal_rig();
    let scene = app.world_mut().spawn((OsageCamera, Camera3d::default())).id();
    let other = app.world_mut().resource_mut::<Assets<Image>>().add(target(UVec2::new(320, 180)));
    let fixed = app.world_mut().spawn((OsageCamera, Camera3d::default(), RenderTarget::Image(other.into()))).id();
    for (frame, (rung, width, changed)) in [
        (1, 576, true),
        (1, 576, false),
        (2, 512, true),
        (1, 576, true),
        (1, 576, false),
        (2, 512, true),
        (3, 512, false), // Effects only. Bevy also receives the delayed resize event now.
        (3, 512, false),
    ]
    .into_iter()
    .enumerate()
    {
        app.world_mut().resource_mut::<Pace>().rung = rung;
        app.update();
        check_view(&app, scene, UVec2::new(width, width * 9 / 16));
        assert_eq!(take_reset(&mut app, scene), changed, "rung {rung}");
        assert_eq!(take_reset(&mut app, fixed), frame == 0);
    }
}

#[test]
fn temporal_history_distinguishes_images_and_in_place_resizes() {
    let mut app = temporal_rig();
    let size = UVec2::new(320, 180);
    let [a, b] = [(); 2].map(|_| app.world_mut().resource_mut::<Assets<Image>>().add(target(size)));
    let id = app.world_mut().spawn((OsageCamera, Camera3d::default(), RenderTarget::Image(a.into()))).id();
    app.update();
    assert!(take_reset(&mut app, id));
    for changed in [true, false] {
        app.world_mut().entity_mut(id).insert(RenderTarget::Image(b.clone().into()));
        app.update();
        assert_eq!(take_reset(&mut app, id), changed);
    }
    let new_size = UVec2::new(240, 160);
    *app.world_mut().resource_mut::<Assets<Image>>().get_mut(&b).unwrap() = target(new_size);
    app.update();
    assert_eq!(app.world().get::<Camera>(id).unwrap().physical_target_size(), Some(new_size));
    check_aspect(&app, id, new_size);
    assert!(take_reset(&mut app, id));
    app.update();
    assert!(!take_reset(&mut app, id));
}

#[test]
fn temporal_history_distinguishes_viewport_motion_from_camera_motion_and_preserves_cuts() {
    let mut app = temporal_rig();
    let id = app.world_mut().spawn((OsageCamera, Camera3d::default())).id();
    app.update();
    assert!(take_reset(&mut app, id));
    for (x, reset) in [(0, true), (15, true), (15, false)] {
        app.world_mut().get_mut::<Camera>(id).unwrap().viewport =
            Some(Viewport { physical_position: UVec2::new(x, 0), physical_size: UVec2::new(240, 180), ..default() });
        app.world_mut().get_mut::<Transform>(id).unwrap().translation.x += 0.1;
        app.update();
        assert_eq!(take_reset(&mut app, id), reset);
    }
    app.world_mut().get_mut::<TemporalAntiAliasing>(id).unwrap().reset = true;
    app.update();
    assert!(take_reset(&mut app, id), "a cut requested by the world");
    app.world_mut().get_mut::<Camera>(id).unwrap().is_active = false;
    app.update();
    app.world_mut().get_mut::<Camera>(id).unwrap().is_active = true;
    app.update();
    assert!(take_reset(&mut app, id), "first frame after a pause");
    app.update();
    assert!(!take_reset(&mut app, id));
}

#[test]
fn a_camera_spawned_in_update_uses_the_picture_immediately() {
    let mut app = rig();
    let early = app.world_mut().spawn((OsageCamera, Camera3d::default())).id();
    app.update();
    app.update();
    app.add_systems(
        Update,
        (|mut commands: Commands| {
            commands.spawn((OsageCamera, Camera3d::default()));
        })
        .run_if(run_once),
    );
    app.update();
    let size = UVec2::new(1152, 648);
    check_view(&app, early, size);
    let mut cameras = app.world_mut().query_filtered::<Entity, With<OsageCamera>>();
    let late = cameras.iter(app.world()).find(|id| *id != early).unwrap();
    check_view(&app, late, size);
    let mut ui = app.world_mut().query_filtered::<&Camera, With<IsDefaultUiCamera>>();
    assert_eq!(ui.single(app.world()).unwrap().physical_target_size(), Some(UVec2::new(2560, 1440)));
}

#[test]
fn marking_an_existing_window_camera_updates_its_projection() {
    let mut app = rig();
    let id = app.world_mut().spawn(Camera3d::default()).id();
    for _ in 0..3 {
        app.update();
    }
    assert_eq!(app.world().get::<Camera>(id).unwrap().physical_target_size(), Some(UVec2::new(2560, 1440)));
    app.world_mut().entity_mut(id).insert(OsageCamera);
    app.update();
    check_view(&app, id, UVec2::new(1152, 648));
}

#[test]
fn each_resize_takes_effect_on_the_same_update_and_keeps_the_image() {
    let mut app = rig();
    let id = app.world_mut().spawn((OsageCamera, Camera3d::default())).id();
    for _ in 0..3 {
        app.update();
    }
    let handle = app.world().resource::<Picture>().image.clone();
    for (rung, size) in [(2, UVec2::new(1024, 576)), (1, UVec2::new(1152, 648))] {
        app.world_mut().resource_mut::<Pace>().rung = rung;
        app.update();
        check_view(&app, id, size);
        assert_eq!(app.world().resource::<Picture>().image, handle);
    }
}

#[test]
fn a_change_of_aspect_updates_the_lens_then_leaves_it_alone() {
    let mut app = rig();
    let id = app.world_mut().spawn((OsageCamera, Camera3d::default())).id();
    for _ in 0..3 {
        app.update();
    }
    app.world_mut().resource_mut::<Output>().0 = Some(UVec2::new(1000, 700));
    app.update();
    let size = UVec2::new(900, 630);
    check_view(&app, id, size);
    check_aspect(&app, id, size);
    // Let Bevy process the image event before measuring a quiet frame.
    app.update();
    let changed = |app: &App| app.world().entity(id).get_ref::<Projection>().unwrap().last_changed();
    let tick = changed(&app);
    app.update();
    assert_eq!(changed(&app), tick);
}

#[test]
fn a_split_keeps_both_viewports_and_uses_their_aspect() {
    let mut app = rig();
    let ids = [0, 1].map(|_| app.world_mut().spawn((OsageCamera, Camera3d::default())).id());
    app.update();
    app.update();
    for (rung, size) in [(2, UVec2::new(1024, 576)), (1, UVec2::new(1152, 648))] {
        app.world_mut().resource_mut::<Pace>().rung = rung;
        let half = UVec2::new(size.x, size.y / 2);
        for (i, id) in ids.into_iter().enumerate() {
            app.world_mut().get_mut::<Camera>(id).unwrap().viewport = Some(Viewport {
                physical_position: UVec2::new(0, i as u32 * half.y),
                physical_size: half,
                ..default()
            });
        }
        app.update();
        for (i, id) in ids.into_iter().enumerate() {
            check_view(&app, id, size);
            check_aspect(&app, id, half);
            let camera = app.world().get::<Camera>(id).unwrap();
            assert_eq!(camera.physical_viewport_size(), Some(half));
            assert_eq!(camera.viewport.as_ref().unwrap().physical_position, UVec2::new(0, i as u32 * half.y));
        }
    }
}

#[test]
fn an_application_can_choose_another_image_at_spawn_or_later() {
    let mut app = rig();
    let other = app.world_mut().resource_mut::<Assets<Image>>().add(target(UVec2::new(600, 400)));
    let own = || RenderTarget::Image(other.clone().into());
    let explicit = app.world_mut().spawn((OsageCamera, Camera3d::default(), own())).id();
    let later = app.world_mut().spawn((OsageCamera, Camera3d::default())).id();
    app.update();
    check_view(&app, later, UVec2::new(1152, 648));
    app.update();
    app.update();
    app.world_mut().entity_mut(later).insert(own());
    app.world_mut().resource_mut::<Pace>().rung = 2;
    app.update();
    for id in [explicit, later] {
        assert!(matches!(app.world().get::<RenderTarget>(id), Some(RenderTarget::Image(i)) if i.handle == other));
        assert_eq!(app.world().get::<Camera>(id).unwrap().physical_target_size(), Some(UVec2::new(600, 400)));
        check_aspect(&app, id, UVec2::new(600, 400));
    }
}

#[test]
fn a_marker_can_precede_the_camera() {
    let mut app = rig();
    app.update();
    let id = app.world_mut().spawn(OsageCamera).id();
    app.update();
    app.world_mut().entity_mut(id).insert(Camera3d::default());
    app.update();
    check_view(&app, id, UVec2::new(1152, 648));
}

#[test]
fn the_first_update_can_take_over_a_startup_camera() {
    let mut app = rig();
    let id = app.world_mut().spawn((OsageCamera, Camera3d::default())).id();
    app.add_systems(
        Update,
        (move |mut cameras: Query<(&Camera, &mut RenderTarget)>| {
            let (camera, mut target) = cameras.get_mut(id).unwrap();
            assert_eq!(camera.physical_target_size(), Some(UVec2::new(1152, 648)));
            *target = RenderTarget::Window(WindowRef::Primary);
        })
        .run_if(run_once),
    );
    app.update();
    assert_eq!(app.world().get::<Camera>(id).unwrap().physical_target_size(), Some(UVec2::new(2560, 1440)));
}
