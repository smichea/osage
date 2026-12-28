// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Offscreen software control of the scene presentation filter (D-1278).
#![cfg(not(target_arch = "wasm32"))]

mod support;

use bevy::{
    camera::{CameraUpdateSystems, RenderTarget},
    prelude::*,
    render::render_resource::TextureFormat,
    ui::IsDefaultUiCamera,
};
use osage_render::{
    LeftOut, Technique, Tier,
    resolution::{AreaUpscalingPlugin, Output, Picture, ResolutionPlugin},
};
use support::{capture, draw};

const TARGET: UVec2 = UVec2::new(150, 100);
const HALF: UVec2 = UVec2::new(75, 50);

fn signal(x: u32, y: u32, w: u32, h: u32) -> [u8; 4] {
    let v = if x == w / 2 { 220 } else { 28 };
    [v, ((x * 5 + y * 3) % 256) as u8, (((x * 169) ^ (y * 89) ^ (h * 23)) % 256) as u8, 255]
}

fn fill(picture: Res<Picture>, mut images: ResMut<Assets<Image>>) {
    if !picture.is_changed() {
        return;
    }
    let size = picture.size;
    let mut image = images.get_mut(&picture.image).unwrap();
    let data = image.data.as_mut().unwrap();
    for (i, pixel) in data.as_chunks_mut::<4>().0.iter_mut().enumerate() {
        let x = i as u32 % size.x;
        let y = i as u32 / size.x;
        pixel.copy_from_slice(&signal(x, y, size.x, size.y));
    }
}

// Intersect each of the two shifted intervals with both source cells.
// Integrate the constant and linear terms separately in double precision.
struct Footprint {
    first: i32,
    weight: [f64; 2],
    moment: [f64; 2],
}

impl Footprint {
    fn new(index: u32, source: u32, output: u32) -> Self {
        let scale = f64::from(source) / f64::from(output);
        let start = f64::from(index) * scale;
        let end = start + scale;
        let first = ((start + end - 1.0) / 2.0).floor() as i32;
        let shift = 0.375 * scale.min(1.0 - scale);
        let cells = [first, first + 1].map(|i| {
            let mut weight = 0.0;
            let mut moment = 0.0;
            for offset in [-shift, shift] {
                let a = (start + offset).max(f64::from(i));
                let b = (end + offset).min(f64::from(i + 1));
                let mass = (b - a).max(0.0) / (2.0 * scale);
                weight += mass;
                moment += mass * ((a + b) / 2.0 - f64::from(i) - 0.5);
            }
            (weight, moment)
        });
        Self { first, weight: cells.map(|x| x.0), moment: cells.map(|x| x.1) }
    }

    fn mean(&self, x: f64, y: f64) -> f64 {
        self.weight[0] * x + self.weight[1] * y
    }

    fn correction(&self, across: &Self, read: impl Fn(i32, i32) -> f64) -> f64 {
        let line = |i| across.mean(read(i, 0), read(i, 1));
        let reach = 2.0 * across.moment[0].abs().max(across.moment[1].abs());
        let mut sum = 0.0;
        for i in [0, 1] {
            let a = line(i) - line(i - 1);
            let b = line(i + 1) - line(i);
            if a * b > 0.0 {
                let smaller = a.abs().min(b.abs());
                let reserve = reach * (read(i, 0) - read(i, 1)).abs();
                let limit = (2.0 * smaller - reserve).max(smaller);
                let slope = ((a + b).abs() / 2.0).min(limit).copysign(a);
                sum += self.moment[i as usize] * slope;
            }
        }
        sum
    }
}

fn reference(size: UVec2, x: u32, y: u32, read: impl Fn(u32, u32) -> f64) -> f64 {
    let col = Footprint::new(x, size.x, TARGET.x);
    let row = Footprint::new(y, size.y, TARGET.y);
    let at = |i: i32, j: i32| {
        let u = (col.first + i).clamp(0, size.x as i32 - 1);
        let v = (row.first + j).clamp(0, size.y as i32 - 1);
        read(u as u32, v as u32)
    };
    let centre = row.mean(col.mean(at(0, 0), at(1, 0)), col.mean(at(0, 1), at(1, 1)));
    let value = centre + col.correction(&row, at) + row.correction(&col, |i, j| at(j, i));
    let corners = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
    assert!(corners.iter().any(|a| value >= a - 1e-10) && corners.iter().any(|a| value <= a + 1e-10));
    value
}

#[test]
fn the_integrated_colour_is_independent_of_the_output_grid() {
    for size in [UVec2::ONE, UVec2::new(4, 3), UVec2::new(43, 27), HALF, UVec2::new(127, 84), TARGET] {
        let value = |x, y| f64::from(signal(x, y, size.x, size.y)[2]) / 255.;
        let average = |s: UVec2, pixel: &dyn Fn(u32, u32) -> f64| {
            (0..s.x * s.y).map(|i| pixel(i % s.x, i / s.x)).sum::<f64>() / f64::from(s.x * s.y)
        };
        let original = average(size, &value);
        let reconstructed = average(TARGET, &|x, y| reference(size, x, y, value));
        assert!((original - reconstructed).abs() < 1e-11, "{size:?}: {original} vs {reconstructed}");
    }
}

#[test]
fn an_interior_plane_survives_the_two_offsets() {
    let plane = |x: f64, y: f64| 48.0 + 1.5 * x - 0.25 * y;
    for size in [HALF, UVec2::new(97, 65), UVec2::new(127, 84), UVec2::new(149, 99)] {
        let centre = |x, w, n| (f64::from(x) + 0.5) * f64::from(w) / f64::from(n) - 0.5;
        for y in 4..TARGET.y - 4 {
            for x in 4..TARGET.x - 4 {
                let expected = plane(centre(x, size.x, TARGET.x), centre(y, size.y, TARGET.y));
                let actual = reference(size, x, y, |i, j| plane(f64::from(i), f64::from(j)));
                assert!((actual - expected).abs() < 1e-10);
            }
        }
    }
}

#[test]
#[ignore = "Vulkan CPU adapter only"]
fn changing_picture_sizes_rebind_the_texture_and_preserve_the_ui() {
    let mut app = support::software_view(|app| {
        app.insert_resource(Tier::T3)
            .init_resource::<LeftOut>()
            .add_plugins((ResolutionPlugin, AreaUpscalingPlugin))
            .add_systems(Update, fill);
    });
    let target = app.world_mut().resource_mut::<Assets<Image>>().add(Image::new_target_texture(
        TARGET.x,
        TARGET.y,
        TextureFormat::Rgba8Unorm,
        Some(TextureFormat::Rgba8UnormSrgb),
    ));
    let camera_target = target.clone();
    app.add_systems(
        PostStartup,
        (move |mut ui: Single<&mut RenderTarget, With<IsDefaultUiCamera>>| {
            **ui = RenderTarget::Image(camera_target.clone().into());
        })
        .before(CameraUpdateSystems),
    );
    app.world_mut().spawn((
        Node {
            position_type: PositionType::Absolute,
            left: px(2.),
            top: px(3.),
            width: px(1.),
            height: px(1.),
            ..default()
        },
        BackgroundColor(Color::srgb(1., 0., 1.)),
    ));
    let mut first = None;
    let linear = |x: u8| {
        let c = f64::from(x) / 255.;
        if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    };
    for size in [
        UVec2::new(96, 64),
        UVec2::new(127, 84),
        HALF,
        TARGET,
        UVec2::new(149, 99),
        UVec2::new(11, 8),
        UVec2::new(96, 64),
    ] {
        app.world_mut().resource_mut::<Output>().0 = Some(size);
        if first.is_none() {
            for _ in 0..6 {
                draw(&mut app);
            }
        }
        let rgb = capture(&mut app, &target);
        assert_eq!(app.world().resource::<Picture>().size, size);
        assert_eq!(rgb.len(), (TARGET.x * TARGET.y * 3) as usize);
        let mut max_error = 0;
        let mut differences = 0;
        for (i, pixel) in rgb.as_chunks::<3>().0.iter().enumerate() {
            let x = i as u32 % TARGET.x;
            let y = i as u32 / TARGET.x;
            if (x, y) == (2, 3) {
                assert_eq!(*pixel, [255, 0, 255], "one native UI pixel");
                continue;
            }
            for (channel, &actual) in pixel.iter().enumerate() {
                let v = reference(size, x, y, |a, b| linear(signal(a, b, size.x, size.y)[channel]));
                let code = if v <= 0.0031308 { 12.92 * v } else { 1.055 * v.powf(1. / 2.4) - 0.055 };
                let error = actual.abs_diff((255. * code).round() as u8);
                max_error = max_error.max(error);
                differences += usize::from(error != 0);
            }
        }
        eprintln!("{size:?} max_error={max_error} differences={differences}");
        assert!(max_error <= 2, "sRGB and sampler rounding at {size:?}");
        if size == TARGET {
            assert_eq!(max_error, 0, "native resolution is an identity");
        }
        if size == UVec2::new(96, 64) {
            assert_eq!(first.get_or_insert_with(|| rgb.clone()), &rgb);
        }
    }
    // At a fixed picture size, switch to the standard image and back.
    // This exercises material removal without a simultaneous resize.
    let first = first.unwrap();
    app.world_mut().resource_mut::<LeftOut>().0.push(Technique::Upscaling);
    draw(&mut app);
    let bilinear = capture(&mut app, &target);
    let changes = bilinear.iter().zip(&first).filter(|(a, b)| a != b).count();
    assert!(changes > 1000, "expected a distinct bilinear control");
    app.world_mut().resource_mut::<LeftOut>().0.clear();
    draw(&mut app);
    assert!(capture(&mut app, &target) == first, "return to area reconstruction");
}
