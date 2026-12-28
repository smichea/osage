// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! D-1250. Set VK_DRIVER_FILES to the SwiftShader Vulkan ICD and run
//! `cargo test -p osage-props --test leaf_light -- --ignored --nocapture`.

#![cfg(not(target_arch = "wasm32"))]

use bevy::{
    app::PluginsState,
    asset::RenderAssetUsages,
    camera::{CameraPlugin, Exposure, Hdr, RenderTarget},
    core_pipeline::{
        CorePipelinePlugin,
        prepass::{DepthPrepass, NormalPrepass},
        tonemapping::{DebandDither, Tonemapping},
    },
    image::ImagePlugin,
    light::{
        CascadeShadowConfigBuilder, DirectionalLightShadowMap, LightPlugin, PointLightShadowMap,
        TransmittedShadowReceiver,
    },
    mesh::MeshPlugin,
    pbr::PbrPlugin,
    prelude::*,
    render::{
        RenderPlugin,
        render_resource::{Extent3d, PollType, TextureDimension, TextureFormat, TextureUsages},
        renderer::{RenderAdapterInfo, RenderDevice},
        settings::{Backends, RenderCreation, WgpuSettings},
        view::screenshot::{Screenshot, ScreenshotCaptured},
    },
    window::ExitCondition,
};
use osage_props::{Leaf, LeafMaterial, LeafPlugin};

fn software_view() -> App {
    // Restrict the Vulkan loader before creating an instance. A name match
    // alone allows Bevy to fall back to another adapter when no name matches.
    let icd = std::env::var_os("VK_DRIVER_FILES")
        .or_else(|| std::env::var_os("VK_ICD_FILENAMES"))
        .expect("select SwiftShader with VK_DRIVER_FILES");
    let mut paths = std::env::split_paths(&icd);
    let file = paths.next().unwrap();
    assert!(paths.next().is_none() && file.ends_with("vk_swiftshader_icd.json") && file.is_file());
    assert!(std::env::var("WGPU_ADAPTER_NAME").ok().is_none_or(|name| name.eq_ignore_ascii_case("swiftshader")));
    assert!(!matches!(std::env::var("WGPU_FORCE_FALLBACK_ADAPTER").as_deref(), Ok("" | "0" | "false")));
    let settings = WgpuSettings {
        backends: Some(Backends::VULKAN),
        adapter_name: Some("swiftshader".into()),
        force_fallback_adapter: true,
        ..default()
    };
    // An explicit plugin list also keeps audio, gamepads and windowing out
    // when other packages enable their features in a workspace test run.
    let mut app = App::new();
    app.add_plugins(MinimalPlugins)
        .add_plugins((
            TransformPlugin,
            WindowPlugin { primary_window: None, exit_condition: ExitCondition::DontExit, ..default() },
            AssetPlugin::default(),
            RenderPlugin {
                render_creation: RenderCreation::Automatic(Box::new(settings)),
                synchronous_pipeline_compilation: true,
                ..default()
            },
            ImagePlugin::default(),
            MeshPlugin,
            CameraPlugin,
            LightPlugin,
            bevy::gizmos::GizmoPlugin,
            CorePipelinePlugin,
            PbrPlugin { gltf_enable_standard_materials: false, ..default() },
            LeafPlugin,
        ))
        .init_resource::<Readback>()
        .insert_resource(GlobalAmbientLight::NONE)
        .insert_resource(PointLightShadowMap { size: 512 })
        .insert_resource(DirectionalLightShadowMap { size: 1024 });
    while app.plugins_state() == PluginsState::Adding {
        bevy::tasks::tick_global_task_pools_on_main_thread();
    }
    app.finish();
    app.cleanup();
    let adapter = app.world().resource::<RenderAdapterInfo>();
    assert!(adapter.name.to_lowercase().contains("swiftshader"));
    assert_eq!(format!("{:?}", adapter.device_type), "Cpu");
    app
}

// Each pair shows the same sheet facing the eye, then turned round.
// Rows are opaque, native transmission, broad leaf, needle and blocked broad leaf.
const CELL: u32 = 32;
const VARIANTS: [&str; 4] = ["tangents only", "flat normal map", "no tangents", "bright mask"];
const COLUMNS: usize = VARIANTS.len() * 2;
type Grid = [[f32; COLUMNS]; 5];

#[derive(Resource, Default)]
struct Readback(Option<Grid>);

fn sheets(world: &mut World) -> Entity {
    // Sampled diffuse value .8 leaves room for .2 of transmission.
    let bright = world.resource_mut::<Assets<Image>>().add(Image::new(
        Extent3d { width: 8, height: 1, depth_or_array_layers: 1 },
        TextureDimension::D2,
        [0, 0, 255, 255, 255, 255, 0, 0].into_iter().flat_map(|a| [204, 204, 204, a]).collect(),
        TextureFormat::Rgba8Unorm,
        RenderAssetUsages::RENDER_WORLD,
    ));
    let flat = world.resource_mut::<Assets<Image>>().add(Image::new_fill(
        Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
        TextureDimension::D2,
        &[128, 128, 255, 255],
        TextureFormat::Rgba8Unorm,
        RenderAssetUsages::RENDER_WORLD,
    ));
    let square = Rectangle::new(0.8, 0.8).mesh().build();
    let mut meshes = world.resource_mut::<Assets<Mesh>>();
    let tangents = meshes.add(square.clone().with_generated_tangents().unwrap());
    let plain = meshes.add(square);
    let blocker = meshes.add(Cuboid::new(COLUMNS as f32 + 1., 0.8, 0.08));
    for (pair, (mesh, normal_map_texture)) in
        [(&tangents, None), (&tangents, Some(flat)), (&plain, None), (&tangents, None)].into_iter().enumerate()
    {
        let masked = pair == 3;
        let rgb = if masked { Vec3::ONE } else { Vec3::new(0.10, 0.16, 0.05) };
        let base = StandardMaterial {
            base_color: Color::linear_rgb(rgb.x, rgb.y, rgb.z),
            base_color_texture: masked.then(|| bright.clone()),
            alpha_mode: if masked { AlphaMode::Mask(0.5) } else { AlphaMode::Opaque },
            normal_map_texture,
            perceptual_roughness: 1.,
            reflectance: 0.,
            double_sided: true,
            cull_mode: None,
            ..default()
        };
        let mut materials = world.resource_mut::<Assets<StandardMaterial>>();
        let opaque = materials.add(base.clone());
        // Bevy partitions the supplied colour between reflection and transmission.
        // Keep the original reflected RGB and add 75% of it to the opposite lobe.
        let native = materials.add(StandardMaterial {
            base_color: Color::linear_rgb(rgb.x * 1.75, rgb.y * 1.75, rgb.z * 1.75),
            diffuse_transmission: 0.75 / 1.75,
            ..base.clone()
        });
        let mut leaves = world.resource_mut::<Assets<LeafMaterial>>();
        let broad = leaves.add(Leaf::BROAD.material(base.clone()));
        let needle = leaves.add(Leaf::NEEDLE.material(base));
        for side in 0..2 {
            let x = (pair * 2 + side) as f32 - (COLUMNS - 1) as f32 * 0.5;
            let turn = Quat::from_rotation_y(side as f32 * std::f32::consts::PI);
            let sheet = |y| (Mesh3d(mesh.clone()), Transform::from_xyz(x, y, 0.).with_rotation(turn));
            world.spawn((sheet(2.), MeshMaterial3d(opaque.clone())));
            world.spawn((sheet(1.), MeshMaterial3d(native.clone()), TransmittedShadowReceiver));
            for (y, material) in [(0., &broad), (-1., &needle), (-2., &broad)] {
                world.spawn((sheet(y), MeshMaterial3d(material.clone()), TransmittedShadowReceiver));
            }
        }
    }
    // One metre behind the last row, centred along the ray to the back light.
    let solid = world.resource_mut::<Assets<StandardMaterial>>().add(StandardMaterial::default());
    world.spawn((Mesh3d(blocker), MeshMaterial3d(solid), Transform::from_xyz(0.2, -1.7, -1.))).id()
}

fn draw(app: &mut App) {
    app.update();
    app.world().resource::<RenderDevice>().poll(PollType::wait_indefinitely()).unwrap();
}

fn capture(app: &mut App, target: &Handle<Image>, light: Entity, position: Vec3) -> Grid {
    *app.world_mut().get_mut::<Transform>(light).unwrap() =
        Transform::from_translation(position).looking_at(Vec3::ZERO, Vec3::Y);
    draw(app);
    draw(app);
    app.world_mut().spawn(Screenshot::image(target.clone())).observe(
        |shot: On<ScreenshotCaptured>, mut result: ResMut<Readback>| {
            // Inside the rectangle but outside the opaque part of its mask.
            // The blocker behind the last row would also show through it.
            for col in COLUMNS as u32 - 2..COLUMNS as u32 {
                for row in 0..4 {
                    for x in [6, 25] {
                        let hole = shot.image.get_color_at(col * CELL + x, row * CELL + CELL / 2).unwrap().to_linear();
                        assert_eq!([hole.red, hole.green, hole.blue], [0.; 3], "mask filled at ({col}, {row})");
                    }
                }
            }
            // Linear, scene-referred samples from the central 8 × 8 pixels of each sheet.
            result.0 = Some(std::array::from_fn(|row| {
                std::array::from_fn(|col| {
                    let mut sum = 0.;
                    for y in 12..20 {
                        for x in 12..20 {
                            let c = shot.image.get_color_at(col as u32 * CELL + x, row as u32 * CELL + y).unwrap();
                            let c = c.to_linear();
                            sum += 0.2126 * c.red + 0.7152 * c.green + 0.0722 * c.blue;
                        }
                    }
                    sum / 64.
                })
            }));
        },
    );
    for _ in 0..12 {
        draw(app);
        if let Some(grid) = app.world_mut().resource_mut::<Readback>().0.take() {
            return grid;
        }
    }
    panic!("software screenshot did not arrive");
}

fn check(front: Grid, back: Grid, metres: f32, prepass: bool) {
    for (pair, variant) in VARIANTS.iter().enumerate() {
        let i = pair * 2;
        let case = format!("{metres} m, normal prepass {prepass}, {variant}");
        for (row, label) in ["opaque", "Bevy", "broad", "needle", "blocked"].iter().enumerate() {
            println!("{case}, {label}: front {:.5?}, back {:.5?}", &front[row][i..i + 2], &back[row][i..i + 2]);
        }
        let reference = front[0][i];
        assert!(reference > 0.05 && back[0][i] < reference * 0.02, "{case}: missing opaque control");
        assert!((front[1][i] / reference - 1.).abs() < 0.02, "{case}: native reflection");
        assert!((back[1][i] / reference - 0.75).abs() < 0.03, "{case}: native transmission");
        for (row, ratio) in [(2, 0.75), (3, 0.5)] {
            let ratio = if pair == 3 { 0.25 } else { ratio };
            for light in [&front, &back] {
                assert!((light[row][i + 1] / light[row][i] - 1.).abs() < 0.02, "{case}: winding, row {row}");
            }
            for col in i..i + 2 {
                assert!((front[row][col] / reference - 1.).abs() < 0.02, "{case}: reflection, row {row}");
                assert!((back[row][col] / front[row][col] - ratio).abs() < 0.03, "{case}: ratio, row {row}");
            }
        }
        for col in i..i + 2 {
            assert!((front[4][col] / reference - 1.).abs() < 0.02, "{case}: blocked sheet missing");
            assert!(back[4][col] < back[2][col] * 0.02, "{case}: light leaked through blocker");
        }
    }
}

#[test]
#[ignore = "requires the SwiftShader Vulkan CPU ICD"]
fn foliage_keeps_both_faces_lit_and_receives_transmitted_shadows() {
    let mut app = software_view();
    let world = app.world_mut();
    let blocker = sheets(world);
    let mut image = Image::new_target_texture(COLUMNS as u32 * CELL, 5 * CELL, TextureFormat::Rgba16Float, None);
    image.texture_descriptor.usage |= TextureUsages::COPY_SRC;
    let target = world.resource_mut::<Assets<Image>>().add(image);
    let eye = world
        .spawn((
            Camera3d::default(),
            Camera { clear_color: ClearColorConfig::Custom(Color::BLACK), ..default() },
            Hdr,
            Exposure::SUNLIGHT,
            Tonemapping::None,
            DebandDither::Disabled,
            Msaa::Off,
            RenderTarget::Image(target.clone().into()),
        ))
        .id();
    let sun = world
        .spawn((
            DirectionalLight { illuminance: 100_000., shadow_maps_enabled: true, ..default() },
            CascadeShadowConfigBuilder {
                num_cascades: 2,
                first_cascade_far_bound: 12.,
                maximum_distance: 80.,
                ..default()
            }
            .build(),
        ))
        .id();
    for prepass in [false, true] {
        if prepass {
            app.world_mut().entity_mut(eye).insert((NormalPrepass, DepthPrepass));
        }
        for metres in [6.0_f32, 40.] {
            app.world_mut().entity_mut(eye).insert((
                Transform::from_xyz(0., 0., metres),
                Projection::Perspective(PerspectiveProjection { fov: 2. * (2.5 / metres).atan(), ..default() }),
            ));
            let front = capture(&mut app, &target, sun, Vec3::new(0.2, 0.3, 1.));
            let back = capture(&mut app, &target, sun, Vec3::new(0.2, 0.3, -1.));
            check(front, back, metres, prepass);
        }
    }
    // A lamp alone behind the sheets. Compare the same pixels with the
    // blocker present and removed, so a black sheet cannot pass by accident.
    app.world_mut().despawn(sun);
    let lamp = app
        .world_mut()
        .spawn(PointLight { intensity: 25_000_000., range: 20., shadow_maps_enabled: true, ..default() })
        .id();
    let position = Vec3::new(0., -1., -4.);
    let blocked = capture(&mut app, &target, lamp, position);
    app.world_mut().despawn(blocker);
    let clear = capture(&mut app, &target, lamp, position);
    println!("Lamp, blocked {:.5?}, clear {:.5?}", blocked[4], clear[4]);
    for column in 0..COLUMNS {
        assert!(clear[4][column] > 0.005, "no transmitted lamp light at column {column}");
        assert!(blocked[4][column] < clear[4][column] * 0.02, "unshadowed lamp at column {column}");
    }
}
