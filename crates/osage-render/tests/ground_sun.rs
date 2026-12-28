// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Offscreen software control for the forward ground material (D-1247).
//! Use a Vulkan software ICD and run the ignored test in this binary.

#![cfg(not(target_arch = "wasm32"))]

use bevy::{
    app::PluginsState,
    camera::{Exposure, RenderTarget},
    core_pipeline::tonemapping::{DebandDither, Tonemapping},
    diagnostic::FrameCount,
    gilrs::GilrsPlugin,
    pbr::ContactShadows,
    prelude::*,
    render::{
        Render, RenderApp, RenderPlugin, RenderSystems,
        pipelined_rendering::PipelinedRenderingPlugin,
        render_resource::{PollType, TextureFormat},
        renderer::{RenderAdapterInfo, RenderDevice},
        settings::{Backends, RenderCreation, WgpuSettings},
        view::screenshot::{Screenshot, ScreenshotCaptured},
    },
    window::ExitCondition,
    winit::WinitPlugin,
};
use osage_render::{
    OsageCamera, Sun, Tier, TracedLight,
    ground::{Ground, GroundMaterial, GroundPlugin},
    shadows::ShadowsPlugin,
};

#[derive(Default, Resource)]
struct Readback(Option<Vec<u8>>);

fn software_view() -> App {
    // Both variables can override the fallback request before device creation.
    assert!(std::env::var_os("WGPU_ADAPTER_NAME").is_none(), "unset WGPU_ADAPTER_NAME");
    assert!(!matches!(std::env::var("WGPU_FORCE_FALLBACK_ADAPTER").as_deref(), Ok("" | "0" | "false")));
    let mut app = App::new();
    let settings = WgpuSettings { backends: Some(Backends::VULKAN), force_fallback_adapter: true, ..default() };
    app.add_plugins(
        DefaultPlugins
            .set(WindowPlugin { primary_window: None, exit_condition: ExitCondition::DontExit, ..default() })
            .set(RenderPlugin {
                render_creation: RenderCreation::Automatic(Box::new(settings)),
                synchronous_pipeline_compilation: true,
                ..default()
            })
            .disable::<WinitPlugin>()
            .disable::<GilrsPlugin>()
            .disable::<PipelinedRenderingPlugin>(),
    )
    .insert_resource(Tier::T3)
    .init_resource::<TracedLight>()
    .add_plugins((ShadowsPlugin, GroundPlugin))
    .insert_resource(GlobalAmbientLight { brightness: 2200., ..default() })
    .init_resource::<Readback>();
    while app.plugins_state() == PluginsState::Adding {
        bevy::tasks::tick_global_task_pools_on_main_thread();
    }
    app.finish();
    app.cleanup();
    let adapter = app.world().resource::<RenderAdapterInfo>();
    assert_eq!(format!("{:?}", adapter.device_type), "Cpu", "expected a software adapter");
    // Keep the depth samples at the same phase across material and view changes.
    app.sub_app_mut(RenderApp).init_resource::<FrameCount>().add_systems(
        Render,
        (|mut frame: ResMut<FrameCount>| frame.0 = 10)
            .after(RenderSystems::ExtractCommands)
            .before(RenderSystems::PrepareResources),
    );
    app
}

fn draw(app: &mut App) {
    app.update();
    app.world().resource::<RenderDevice>().poll(PollType::wait_indefinitely()).unwrap();
}

fn image(app: &mut App, target: &Handle<Image>, floor: Entity, material: &Handle<GroundMaterial>) -> Vec<u8> {
    app.world_mut().entity_mut(floor).insert(MeshMaterial3d(material.clone()));
    // Let the changed material and camera reach the render world before capture.
    draw(app);
    draw(app);
    app.world_mut().spawn(Screenshot::image(target.clone())).observe(
        |shot: On<ScreenshotCaptured>, mut result: ResMut<Readback>| {
            let rgb = shot.image.clone().try_into_dynamic().unwrap().into_rgb8();
            result.0 = Some(rgb.into_raw());
        },
    );
    for _ in 0..12 {
        draw(app);
        if let Some(rgb) = app.world_mut().resource_mut::<Readback>().0.take() {
            return rgb;
        }
    }
    panic!("software screenshot did not arrive");
}

#[test]
#[ignore = "requires a Vulkan CPU adapter"]
fn ground_needs_a_blocker_a_single_sun_and_camera_budget() {
    let mut app = software_view();
    let world = app.world_mut();
    let target = world.resource_mut::<Assets<Image>>().add(Image::new_target_texture(
        384,
        216,
        TextureFormat::Rgba8UnormSrgb,
        None,
    ));
    let eye = world
        .spawn((
            Camera3d::default(),
            OsageCamera,
            RenderTarget::Image(target.clone().into()),
            Transform::from_xyz(1.42, 1.08, 2.38).looking_at(Vec3::new(0., 0.19, 0.), Vec3::Y),
            Exposure::SUNLIGHT,
            Tonemapping::None,
            DebandDither::Disabled,
            Msaa::Off,
        ))
        .id();
    let sun = world
        .spawn((
            DirectionalLight { illuminance: 100_000., ..default() },
            Sun,
            Transform::from_xyz(-4., 1.4, 1.25).looking_at(Vec3::ZERO, Vec3::Y),
        ))
        .id();
    let plane = world.resource_mut::<Assets<Mesh>>().add(Plane3d::default().mesh().size(12., 12.));
    let base = StandardMaterial { base_color: Color::srgb(0.76, 0.72, 0.67), perceptual_roughness: 1., ..default() };
    let mut materials = world.resource_mut::<Assets<GroundMaterial>>();
    let bare = materials.add(GroundMaterial { base: base.clone(), extension: Ground::none() });
    let detailed = materials.add(GroundMaterial { base, extension: Ground::none().with_solar_contacts() });
    let floor = world.spawn((Mesh3d(plane), MeshMaterial3d(bare.clone()))).id();
    for _ in 0..5 {
        draw(&mut app);
    }
    let capture = |app: &mut App, material| image(app, &target, floor, material);
    let empty = capture(&mut app, &bare);
    assert!(capture(&mut app, &detailed) == empty, "the receiver shadowed itself");

    // Four standing boxes and one with a 25 mm gap, as in D-1242.
    let world = app.world_mut();
    let block = world.resource_mut::<Assets<StandardMaterial>>().add(StandardMaterial::default());
    let mut bounds = Vec::new();
    for (x, z, gap, width, height, depth) in [
        (-0.65, -0.16, 0., 0.42, 0.64, 0.33),
        (-0.10, 0.30, 0., 0.11, 0.18, 0.37),
        (0.22, -0.55, 0., 0.53, 0.35, 0.27),
        (0.65, 0.15, 0., 0.16, 0.55, 0.16),
        (0.39, 0.62, 0.025, 0.34, 0.09, 0.15),
    ] {
        let mesh = world.resource_mut::<Assets<Mesh>>().add(Cuboid::new(width, height, depth));
        let centre = Vec3::new(x, gap + height / 2., z);
        bounds.push((centre, Vec3::new(width, height, depth) * 0.5));
        world.spawn((Mesh3d(mesh), MeshMaterial3d(block.clone()), Transform::from_translation(centre)));
    }
    let off = capture(&mut app, &bare);
    let on = capture(&mut app, &detailed);
    let camera = app.world().get::<Camera>(eye).unwrap();
    let pose = app.world().get::<GlobalTransform>(eye).unwrap();
    let mut dark = 0;
    for (i, (a, b)) in off.as_chunks::<3>().0.iter().zip(on.as_chunks::<3>().0).enumerate() {
        if a == b {
            continue;
        }
        dark += 1;
        let pixel = Vec2::new((i % 384) as f32, (i / 384) as f32) + 0.5;
        let ray = camera.viewport_to_world(pose, pixel).unwrap();
        let point = ray.get_point(ray.intersect_plane(Vec3::ZERO, InfinitePlane3d::new(Vec3::Y)).unwrap());
        let reachable = bounds.iter().any(|&(centre, half)| {
            let distance = ((point - centre).abs() - half).max(Vec3::ZERO).length();
            distance <= ContactShadows::default().length + 0.01
        });
        assert!(reachable, "darkening beyond the reach of any box at {point}");
    }
    assert!(off.iter().zip(&on).all(|(a, b)| b <= a));
    assert!(dark > 0, "missing solar contacts");
    app.world_mut().entity_mut(eye).remove::<ContactShadows>();
    assert!(capture(&mut app, &detailed) == off, "contacts survived budget removal");
    app.world_mut().entity_mut(eye).insert(ContactShadows::default());
    assert!(capture(&mut app, &detailed) == on, "contacts did not recover");

    app.world_mut().get_mut::<DirectionalLight>(sun).unwrap().contact_shadows_enabled = true;
    let native = capture(&mut app, &bare);
    assert!(native != off && capture(&mut app, &detailed) == native, "native contacts must take precedence");
    app.world_mut().get_mut::<DirectionalLight>(sun).unwrap().contact_shadows_enabled = false;
    app.world_mut().spawn((
        DirectionalLight { illuminance: 5000., ..default() },
        Transform::from_xyz(0., 1., 1.).looking_at(Vec3::ZERO, Vec3::Y),
    ));
    let two = capture(&mut app, &bare);
    assert!(two != off && capture(&mut app, &detailed) == two, "a shared factor cannot select one of two lights");
}
