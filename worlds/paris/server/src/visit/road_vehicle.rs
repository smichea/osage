// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Result, ensure};
use osage_world_paris::{
    road_vehicle::{RoadSurface, RoadVehicle},
    road_visit::Driver,
};
use serde::Deserialize;

#[derive(Deserialize)]
struct Course {
    version: u32,
    id: String,
    collider: String,
    spawn_xz: [f32; 2],
    forward_xz: [f32; 2],
    surface: RoadSurface,
}
#[derive(Deserialize)]
struct Contact {
    #[serde(default)]
    scene_sha256: String,
    shapes: Vec<Shape>,
}
#[derive(Deserialize)]
struct Shape {
    name: String,
    positions: Vec<f32>,
    indices: Vec<u32>,
}

pub(super) fn admit(course: &[u8], contact: &[u8]) -> Result<Driver> {
    let course: Course = serde_json::from_slice(course)?;
    ensure!(
        course.version == 1 && !course.id.is_empty() && course.collider == "collider/road",
        "invalid road vehicle course"
    );
    let (vertices, indices) = surface(contact, None)?;
    let car = RoadVehicle::new(vertices, indices, course.spawn_xz, course.forward_xz, course.surface)
        .map_err(anyhow::Error::msg)?;
    Ok(Driver::new(course.id, car))
}

pub(super) fn surface(contact: &[u8], scene: Option<&str>) -> Result<osage_world_paris::walk::TriangleMesh> {
    let contact: Contact = serde_json::from_slice(contact)?;
    if let Some(scene) = scene {
        ensure!(contact.scene_sha256 == scene, "road collider and visual scene differ");
    }
    let mut matches = contact.shapes.into_iter().filter(|s| s.name == "collider/road");
    let road = matches.next().ok_or_else(|| anyhow::anyhow!("missing road surface"))?;
    ensure!(matches.next().is_none(), "ambiguous road surface");
    let (vertices, trailing_positions) = road.positions.as_chunks::<3>();
    let (indices, trailing_indices) = road.indices.as_chunks::<3>();
    ensure!(trailing_positions.is_empty() && trailing_indices.is_empty(), "incomplete road triangle");
    Ok((vertices.to_vec(), indices.to_vec()))
}
