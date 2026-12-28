// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Offline snapshot of the native parked kart in local metres, +Y up, +Z forwards.

use bevy::{mesh::VertexAttributeValues::*, prelude::*, render::render_resource::PrimitiveTopology};
use osage_kart_model::{AXLES, Finish, Livery, NECK, Part, build, steering_column};
use std::{f32::consts::PI, fs};

fn emit(data: &mut Vec<u8>, name: &str, part: &Part, pose: Transform) -> (Vec3, Vec3) {
    let mut low = Vec3::splat(f32::INFINITY);
    let mut high = Vec3::splat(f32::NEG_INFINITY);
    let start = data.len();
    assert_eq!(pose.scale, Vec3::ONE);
    for (finish, mesh) in part {
        if *finish == Finish::Decal {
            continue;
        }
        assert_eq!(mesh.primitive_topology(), PrimitiveTopology::TriangleList);
        let (Some(Float32x3(p)), Some(Float32x3(n)), Some(Float32x4(colors))) = (
            mesh.attribute(Mesh::ATTRIBUTE_POSITION),
            mesh.attribute(Mesh::ATTRIBUTE_NORMAL),
            mesh.attribute(Mesh::ATTRIBUTE_COLOR),
        ) else {
            panic!("unexpected {name} attributes");
        };
        let indices = mesh.indices().expect("indexed kart part");
        assert_eq!(indices.len() % 3, 0);
        for i in indices.iter() {
            let point = pose.transform_point(Vec3::from_array(p[i]));
            let normal = pose.rotation * Vec3::from_array(n[i]);
            assert!(point.is_finite() && normal.is_normalized(), "{name} vertex {i}");
            low = low.min(point);
            high = high.max(point);
            let [r, g, b, a] = colors[i];
            assert_eq!(a, 1.0);
            let rgb = Color::linear_rgb(r, g, b).to_srgba();
            let srgb = Vec3::new(rgb.red, rgb.green, rgb.blue).clamp(Vec3::ZERO, Vec3::ONE);
            assert!(srgb.is_finite());
            for value in point.to_array().into_iter().chain(normal.to_array()).chain(srgb.to_array()) {
                data.extend_from_slice(&value.to_le_bytes());
            }
        }
    }
    assert!(data.len() > start);
    println!("{name} triangles {} bounds {low} to {high}", (data.len() - start) / 108);
    (low, high)
}

fn main() -> std::io::Result<()> {
    let red = Livery {
        main: Vec3::new(0.86, 0.035, 0.085),
        second: Vec3::new(0.98, 0.96, 0.90),
        frame: Vec3::new(0.78, 0.79, 0.82),
        suit: Vec3::new(0.105, 0.135, 0.21),
        number: 7,
    };
    let kart = build(red);
    let helmet = build(Livery { main: Vec3::new(1.0, 0.86, 0.04), ..red }).helmet;
    let mut data = Vec::new();
    // Same transforms as worlds/kart/native/src/karts.rs::assemble.
    // At rest every driver joint cancels its inverse bind transform.
    let mut bounds = vec![
        emit(&mut data, "body", &kart.body, Transform::IDENTITY),
        emit(&mut data, "driver", &kart.driver, Transform::IDENTITY),
        emit(&mut data, "steering", &kart.steering, steering_column()),
        emit(&mut data, "helmet", &helmet, Transform::from_translation(NECK)),
    ];
    for (i, axle) in AXLES.into_iter().enumerate() {
        let facing = if axle.x < 0.0 { Quat::from_rotation_y(PI) } else { Quat::IDENTITY };
        let pose = Transform::from_translation(axle).with_rotation(facing);
        let wheel = emit(&mut data, "wheel", &kart.wheels[i / 2], pose);
        assert!(wheel.0.y.abs() < 0.002, "tyre contact");
        bounds.push(wheel);
    }
    let (low, high) = bounds.into_iter().reduce(|(a, b), (c, d)| (a.min(c), b.max(d))).unwrap();
    assert!(low.y.abs() < 0.002 && (0.95..1.15).contains(&high.y));
    assert_eq!(data.len() % 108, 0);
    println!("kart triangles {} bytes {} bounds {low} to {high}", data.len() / 108, data.len());
    fs::write(std::env::args_os().nth(1).expect("output path"), data)
}
