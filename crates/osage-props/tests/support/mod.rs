// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Pictures drawn by the processor, without a window, and read back: for
//! tests that run with VK_DRIVER_FILES set to the SwiftShader Vulkan ICD.

use bevy::{
    app::{PluginGroup, Plugins, PluginsState},
    camera::{CameraPlugin, Exposure, Hdr, RenderTarget},
    core_pipeline::{
        CorePipelinePlugin,
        tonemapping::{DebandDither, Tonemapping},
    },
    diagnostic::FrameCount,
    image::ImagePlugin,
    light::{DirectionalLightShadowMap, LightPlugin, PointLightShadowMap},
    log::LogPlugin,
    mesh::MeshPlugin,
    pbr::PbrPlugin,
    post_process::motion_blur::MotionBlurPlugin,
    prelude::*,
    render::{
        RenderApp, RenderPlugin,
        render_resource::{CachedPipelineState, PipelineCache, PollType, TextureFormat, TextureUsages},
        renderer::{RenderAdapterInfo, RenderDevice},
        settings::{Backends, RenderCreation, WgpuFeatures, WgpuSettings},
        view::screenshot::{Screenshot, ScreenshotCaptured},
    },
    window::ExitCondition,
};

#[derive(Resource, Default)]
struct Readback(Option<Image>);

/// `app` with all it takes to draw, and with what is tested.
pub fn software_view<M>(mut app: App, tested: impl Plugins<M>) -> App {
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
        // Bevy's materials in arrays take two of the ten storage buffers that
        // SwiftShader has for a stage, and what a skeleton moves needs nine.
        disabled_features: Some(WgpuFeatures::TEXTURE_BINDING_ARRAY),
        ..default()
    };
    // An explicit plugin list also keeps audio, gamepads and windowing out
    // when other packages enable their features in a workspace test run.
    app.add_plugins(MinimalPlugins.build().add(LogPlugin::default()))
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
            MotionBlurPlugin,
        ))
        .add_plugins(tested)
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

/// A picture to draw into, and the camera that does: `far` from the middle of
/// what stands at the origin, on +Z, of which it sees `half` a metre each way.
pub fn eye(world: &mut World, size: UVec2, far: f32, half: f32) -> (Handle<Image>, Entity) {
    let mut image = Image::new_target_texture(size.x, size.y, TextureFormat::Rgba16Float, None);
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
            Transform::from_xyz(0., 0., far),
            sees(far, half),
        ))
        .id();
    (target, eye)
}

/// A view that sees `half` a metre up and down `far` off.
pub fn sees(far: f32, half: f32) -> Projection {
    Projection::Perspective(PerspectiveProjection { fov: 2. * (half / far).atan(), ..default() })
}

pub fn draw(app: &mut App) {
    app.update();
    app.world().resource::<RenderDevice>().poll(PollType::wait_indefinitely()).unwrap();
}

/// Every pixel, linear and scene-referred.
pub fn shoot(app: &mut App, target: &Handle<Image>) -> Image {
    shoot_moving(app, target, |_, _| ())
}

/// The same of what `step` moves: it is told how many frames there are to come
/// before the one that is kept.
pub fn shoot_moving(app: &mut App, target: &Handle<Image>, mut step: impl FnMut(&mut World, u32)) -> Image {
    // Even synchronous compilation can be waiting for shader assets. Hold
    // the first pose until this scene's pipelines are ready. A black frame
    // is a valid result, so never let the picture decide when to shoot.
    app.insert_resource(FrameCount(0));
    step(app.world_mut(), 2);
    for attempt in 1..=12 {
        draw(app);
        let cache = app.sub_app(RenderApp).world().resource::<PipelineCache>();
        let pending = cache.pipelines().find(|p| !matches!(p.state, CachedPipelineState::Ok(_)));
        if pending.is_none() && cache.pipelines().next().is_some() {
            break;
        }
        assert!(attempt < 12, "software pipelines not ready after 12 frames: {:?}", pending.map(|p| &p.state));
    }
    // Noise follows the frame number. Keep the same previous pose and
    // capture frame even when shader loading took several updates.
    app.insert_resource(FrameCount(1));
    step(app.world_mut(), 1);
    draw(app);
    step(app.world_mut(), 0);
    app.world_mut()
        .spawn(Screenshot::image(target.clone()))
        .observe(|shot: On<ScreenshotCaptured>, mut result: ResMut<Readback>| result.0 = Some(shot.image.clone()));
    for _ in 0..12 {
        draw(app);
        if let Some(image) = app.world_mut().resource_mut::<Readback>().0.take() {
            return image;
        }
    }
    panic!("software screenshot did not arrive");
}

pub fn at(image: &Image, x: u32, y: u32) -> Vec3 {
    image.get_color_at(x, y).unwrap().to_linear().to_vec3()
}
