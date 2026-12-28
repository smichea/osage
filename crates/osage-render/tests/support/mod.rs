// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Windowless CPU renderer and synchronous image readback for integration tests.

use bevy::{
    app::PluginsState,
    gilrs::GilrsPlugin,
    prelude::*,
    render::{
        RenderPlugin,
        pipelined_rendering::PipelinedRenderingPlugin,
        render_resource::PollType,
        renderer::{RenderAdapterInfo, RenderDevice},
        settings::{Backends, RenderCreation, WgpuSettings},
        view::screenshot::{Screenshot, ScreenshotCaptured},
    },
    window::ExitCondition,
    winit::WinitPlugin,
};

#[derive(Default, Resource)]
struct Readback(Option<Vec<u8>>);

pub fn software_view(configure: impl FnOnce(&mut App)) -> App {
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
    .init_resource::<Readback>();
    configure(&mut app);
    while app.plugins_state() == PluginsState::Adding {
        bevy::tasks::tick_global_task_pools_on_main_thread();
    }
    app.finish();
    app.cleanup();
    let adapter = app.world().resource::<RenderAdapterInfo>();
    assert_eq!(format!("{:?}", adapter.device_type), "Cpu", "expected a software adapter");
    app
}

pub fn draw(app: &mut App) {
    app.update();
    app.world().resource::<RenderDevice>().poll(PollType::wait_indefinitely()).unwrap();
}

pub fn capture(app: &mut App, target: &Handle<Image>) -> Vec<u8> {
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
