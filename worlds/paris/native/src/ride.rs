// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Draw the vehicle only in the external observer view.
mod observation;
use bevy::prelude::*;
pub use observation::Ride;

#[derive(Component)]
struct Vehicle;

pub fn install(app: &mut App, ride: Ride, follow: bool) {
    app.insert_resource(ride);
    if follow {
        app.add_systems(Startup, body).add_systems(Update, display.after(crate::walker::Walking));
    }
}

fn body(mut commands: Commands, mut meshes: ResMut<Assets<Mesh>>, mut materials: ResMut<Assets<StandardMaterial>>) {
    let teal = materials.add(Color::srgb_u8(22, 126, 126));
    let dark = materials.add(Color::srgb_u8(31, 43, 51));
    let red = materials.add(Color::srgb_u8(255, 72, 69));
    let wheel = meshes.add(Cylinder::new(0.30, 0.27));
    let lamp = meshes.add(Cuboid::new(0.37, 0.13, 0.025));
    commands.spawn((Vehicle, Transform::default(), Visibility::Hidden)).with_children(|parts| {
        parts.spawn((Mesh3d(meshes.add(Cuboid::new(1.76, 0.64, 4.10))), MeshMaterial3d(teal)));
        parts.spawn((
            Mesh3d(meshes.add(Cuboid::new(1.48, 0.55, 2.24))),
            MeshMaterial3d(dark.clone()),
            Transform::from_xyz(0., 0.585, -0.17),
        ));
        for side in [-1., 1.] {
            parts.spawn((
                Mesh3d(lamp.clone()),
                MeshMaterial3d(red.clone()),
                Transform::from_xyz(side * 0.48, 0.12, -2.05),
            ));
            for z in [-1.28, 1.28] {
                parts.spawn((
                    Mesh3d(wheel.clone()),
                    MeshMaterial3d(dark.clone()),
                    Transform::from_xyz(side * 0.76, -0.358, z)
                        .with_rotation(Quat::from_rotation_z(std::f32::consts::FRAC_PI_2)),
                ));
            }
        }
    });
}

fn display(ride: Res<Ride>, mut bodies: Query<(&mut Transform, &mut Visibility), With<Vehicle>>) {
    for (mut transform, mut visibility) in &mut bodies {
        *visibility = Visibility::Hidden;
        if let Some(view) = &ride.view {
            let local = (view.orientation.inverse() * (view.eye - view.center)).abs();
            if local.x < 1.1 && local.z < 2.25 && local.y < 1.15 {
                continue;
            }
            transform.translation = view.center;
            transform.rotation = view.orientation;
            *visibility = Visibility::Inherited;
        }
    }
}
