// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Render identical views on a Vulkan CPU adapter, including the first
//! readback on each change. Exercise both a culling-capable software
//! device and a preprocessing-only device when available.
#![cfg(not(target_arch = "wasm32"))]

mod support;

use bevy::{
    camera::{
        Exposure, RenderTarget,
        visibility::{NoCpuCulling, RenderLayers, VisibilityRange},
    },
    core_pipeline::tonemapping::{DebandDither, Tonemapping},
    light::{CascadeShadowConfigBuilder, DirectionalLightShadowMap},
    pbr::RenderMeshInstances,
    prelude::*,
    render::{RenderApp, batching::gpu_preprocessing::GpuPreprocessingSupport, render_resource::TextureFormat},
};
use osage_render::{
    OsageCamera,
    ranges::{DeviceRange, DeviceRangeBudget, DeviceRangePlugin},
};
use support::{capture, draw};

const BUDGET: DeviceRangeBudget = DeviceRangeBudget { target: 4, changes: 4 };

fn camera(target: &Handle<Image>, distance: f32) -> impl Bundle {
    (
        Camera3d::default(),
        OsageCamera,
        RenderTarget::Image(target.clone().into()),
        Exposure::SUNLIGHT,
        Tonemapping::None,
        DebandDither::Disabled,
        Msaa::Off,
        pose(distance),
    )
}

fn pose(distance: f32) -> Transform {
    Transform::from_xyz(0., 2., (distance * distance - 4.).sqrt()).looking_at(Vec3::ZERO, Vec3::Y)
}

fn colour_counts(rgb: &[u8]) -> [usize; 3] {
    let mut counts = [0; 3];
    for &[r, g, b] in rgb.as_chunks::<3>().0 {
        counts[0] += usize::from(r > g.saturating_add(35) && r > b.saturating_add(35));
        counts[1] += usize::from(g > r.saturating_add(35) && g > b.saturating_add(35));
        counts[2] += usize::from(r > g.saturating_add(35) && b > g.saturating_add(35));
    }
    counts
}

#[test]
#[ignore = "requires a Vulkan CPU adapter"]
fn device_ranges_preserve_camera_shadows_overlap_and_layers() {
    let mut app = support::software_view(|a| {
        a.add_plugins(DeviceRangePlugin)
            .insert_resource(DirectionalLightShadowMap { size: 512 })
            .insert_resource(GlobalAmbientLight { brightness: 1200., ..default() });
    });
    let render = app.sub_app(RenderApp).world();
    let capable = render.resource::<GpuPreprocessingSupport>().is_culling_supported()
        && matches!(render.resource::<RenderMeshInstances>(), RenderMeshInstances::GpuBuilding(_));
    eprintln!("indirect culling available {capable}");
    let w = app.world_mut();
    let target =
        w.resource_mut::<Assets<Image>>().add(Image::new_target_texture(256, 144, TextureFormat::Rgba8UnormSrgb, None));
    let eye = w.spawn(camera(&target, 4.5)).id();
    // An interface's, which Bevy would measure shadows from.
    w.spawn(Camera2d);
    let sun = w
        .spawn((
            DirectionalLight { illuminance: 60000., shadow_maps_enabled: true, ..default() },
            CascadeShadowConfigBuilder { num_cascades: 1, maximum_distance: 40., ..default() }.build(),
            Transform::from_xyz(-4., 5., 1.).looking_at(Vec3::ZERO, Vec3::Y),
        ))
        .id();
    let parent = w.spawn((Transform::default(), Visibility::Inherited)).id();
    let mut levels = Vec::new();
    for (i, (size, pos, col, range)) in [
        (Vec3::new(1.7, 1.9, 1.4), Vec3::ZERO, [0.95, 0.12, 0.08], Some((0.0..0.0, 5.0..6.0))),
        (Vec3::new(2.3, 1.8, 1.1), Vec3::ZERO, [0.05, 0.8, 0.19], Some((5.0..6.0, 9.0..10.0))),
        (Vec3::new(0.7, 2.4, 0.7), Vec3::new(-1.85, 0.2, 0.), [0.2, 0.22, 0.9], Some((0.0..0.0, 6.0..7.0))),
        (Vec3::new(0.7, 2.4, 0.7), Vec3::new(1.85, 0.2, 0.), [0.88, 0.1, 0.9], Some((0.0..0.0, 14.0..15.0))),
        (Vec3::new(40.0, 0.1, 40.), Vec3::new(0., -1.05, 0.), [0.69, 0.69, 0.69], None),
    ]
    .into_iter()
    .enumerate()
    {
        let mesh = w.resource_mut::<Assets<Mesh>>().add(Cuboid::new(size.x, size.y, size.z));
        let material = w.resource_mut::<Assets<StandardMaterial>>().add(StandardMaterial {
            base_color: Color::srgb_from_array(col),
            alpha_mode: if i == 2 { AlphaMode::Mask(0.5) } else { AlphaMode::Opaque },
            perceptual_roughness: 1.,
            ..default()
        });
        let mut e = w.spawn((Mesh3d(mesh), Transform::from_translation(pos), MeshMaterial3d(material)));
        if let Some((start_margin, end_margin)) = range {
            e.insert((DeviceRange, VisibilityRange { start_margin, end_margin, use_aabb: i == 2 }, ChildOf(parent)));
            if i == 3 {
                e.insert(RenderLayers::layer(1));
            }
            levels.push(e.id());
        }
    }

    for _ in 0..10 {
        draw(&mut app);
    }
    // Render a CPU reference sequence including a hidden parent and a
    // change to the camera's layer mask. Repeat without resetting the app.
    let mut reference = Vec::new();
    for enabled in [false, true] {
        if enabled {
            app.insert_resource(BUDGET);
        }
        for (frame, distance) in [4.5, 5., 5.5, 6., 8.5, 9.5, 10., 4.5, 4.5, 4.5, 4.5, 4.5].into_iter().enumerate() {
            let w = app.world_mut();
            *w.get_mut::<Transform>(eye).unwrap() = pose(distance);
            match frame {
                0 => w.get_mut::<DirectionalLight>(sun).unwrap().shadow_maps_enabled = true,
                7 => *w.get_mut::<Visibility>(parent).unwrap() = Visibility::Hidden,
                8 => *w.get_mut::<Visibility>(parent).unwrap() = Visibility::Inherited,
                9 => {
                    w.entity_mut(eye).insert(RenderLayers::from_layers(&[0, 1]));
                }
                10 => {
                    w.entity_mut(eye).remove::<RenderLayers>();
                }
                11 => w.get_mut::<DirectionalLight>(sun).unwrap().shadow_maps_enabled = false,
                _ => {}
            }
            let rgb = capture(&mut app, &target);
            for &entity in &levels {
                assert_eq!(
                    app.world().get::<NoCpuCulling>(entity).is_some(),
                    enabled && capable && frame != 9,
                    "frame {frame}"
                );
            }
            if enabled {
                assert!(reference[frame] == rgb, "image mismatch on first read of frame {frame}");
                assert!(capture(&mut app, &target) == rgb, "image changed on repeat at {frame}");
            } else {
                let [red, green, purple] = colour_counts(&rgb);
                assert_eq!(red > 0, matches!(frame,0..=2|8..=11), "near {frame}");
                assert_eq!(green > 0, matches!(frame, 2..=5), "far {frame}");
                assert_eq!(purple > 0, frame == 9, "layer {frame}");
                reference.push(rgb);
            }
        }
    }
    assert!(reference[0] != reference[11], "the shadow control must change pixels");
}
